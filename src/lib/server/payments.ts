import type { InvoiceView, Launch, OrderView } from '../types';
import type { Attempt, Notice, Reading } from './gateways/gateway';
import type { GatewayRegistry } from './gateways/registry';
import { InputError, type OrderInput } from './input';
import type { LinkRow, OrderRow, OrderState, PaymentLedger } from './ledger';
import type { LinkSigner } from './signing';
import type { TurnstileVerifier } from './turnstile';

export type { OrderView };

export type StartedOrder = { orderId: string; launch: Launch; amountPaise: number };

export type LinkDescription = { amountPaise: number; note: string | null; existing: OrderView | null };

export type PaymentDeps = {
	gateways: GatewayRegistry;
	ledger: PaymentLedger;
	links: LinkSigner;
	turnstile: TurnstileVerifier;
	maxPaise: number;
	origin: string;
};

export class Rejected extends Error {
	constructor() {
		super('request rejected');
	}
}

export class PaymentService {
	static readonly orderIdPattern = /^o_[a-z2-7]{24}$/;
	static readonly openOrderLifetimeMs = 1_800_000;
	static readonly minimumOrderLifetimeMs = 1_200_000;
	static readonly maximumOrderLifetimeMs = 2_592_000_000;
	static readonly staleAfterMs = 120_000;
	static readonly staleBatch = 20;
	static readonly throttleMs = 3000;
	private static readonly base32 = 'abcdefghijklmnopqrstuvwxyz234567';
	private static readonly encoder = new TextEncoder();

	constructor(private readonly deps: PaymentDeps) {}

	async start(input: OrderInput, ip: string | null, nowMs: number): Promise<StartedOrder> {
		const { ledger, gateways, turnstile, origin } = this.deps;
		const gateway = gateways.active;
		const repeated = await ledger.findByIdempotencyKey(input.idempotencyKey);
		if (repeated) return PaymentService.started(repeated);
		if (gateway.needsEmail && !input.email) throw new InputError('email');
		if (input.amountPaise !== null && input.amountPaise < gateway.minimumPaise) throw new InputError('amount');
		if (!(await turnstile.verify(input.turnstileToken, ip))) throw new Rejected();

		const [orderId, customerId] = await Promise.all([
			PaymentService.digest(`order:${input.idempotencyKey}`).then((bytes) => `o_${PaymentService.toBase32(bytes.subarray(0, 15))}`),
			PaymentService.digest(`customer:${input.phone}`).then((bytes) => `c${PaymentService.toHex(bytes.subarray(0, 12))}`)
		]);

		const link = input.linkToken === null ? null : await this.usableLink(input.linkToken, nowMs);
		if (input.linkToken !== null && link === null) throw new Rejected();
		const amountPaise = link ? link.amountPaise : input.amountPaise;
		if (amountPaise === null || amountPaise > this.deps.maxPaise) throw new Rejected();

		if (link?.singleUse && !(await ledger.claimLink(link.id, orderId, nowMs))) {
			const claimed = await this.claimedOrder(link.id, nowMs);
			if (claimed) return claimed;
			if (!(await ledger.claimLink(link.id, orderId, nowMs))) throw new Rejected();
		}

		const expiresAt = link
			? Math.min(Math.max(link.expiresAt, nowMs + PaymentService.minimumOrderLifetimeMs), nowMs + PaymentService.maximumOrderLifetimeMs)
			: nowMs + PaymentService.openOrderLifetimeMs;
		const note = link ? link.note : input.note;

		try {
			const opened = await gateway.open({
				orderId,
				amountPaise,
				customerId,
				phone: input.phone,
				name: input.name,
				email: input.email,
				note,
				createdAt: nowMs,
				expiresAt,
				returnUrl: `${origin}/api/return/${orderId}`,
				notifyUrl: `${origin}/api/webhook/${gateway.id}`,
				idempotencyKey: input.idempotencyKey
			});
			const row: OrderRow = {
				orderId,
				idempotencyKey: input.idempotencyKey,
				amountPaise,
				payerName: input.name,
				payerPhone: input.phone,
				payerEmail: input.email,
				note,
				linkId: link?.id ?? null,
				gateway: gateway.id,
				reference: opened.reference,
				launch: opened.launch,
				state: 'PENDING',
				expiresAt: opened.expiresAt,
				createdAt: nowMs,
				updatedAt: nowMs
			};
			await ledger.insertOrder(row);
			return PaymentService.started(row);
		} catch (failure) {
			const stored = await ledger.findByIdempotencyKey(input.idempotencyKey).catch(() => null);
			if (stored) return PaymentService.started(stored);
			if (link?.singleUse) await ledger.releaseLink(link.id, orderId);
			throw failure;
		}
	}

	async refresh(orderId: string, nowMs: number, throttle = false): Promise<OrderView | null> {
		if (!PaymentService.orderIdPattern.test(orderId)) return null;
		const row = await this.deps.ledger.getOrder(orderId);
		if (!row) return null;
		const settled = row.state === 'PAID' || (throttle && (row.state === 'EXPIRED' || row.state === 'MISMATCH'));
		const held = !settled && throttle && !(await this.deps.ledger.claimRefresh(orderId, nowMs, PaymentService.throttleMs));
		if (settled || held) return PaymentService.view(row, row.state, await this.deps.ledger.getPayments(orderId));

		return this.check(row, nowMs);
	}

	private async check(row: OrderRow, nowMs: number): Promise<OrderView> {
		const reading = await this.deps.gateways.get(row.gateway).read(row, nowMs);
		const state = PaymentService.derive(row.amountPaise, reading);
		await this.deps.ledger.saveSnapshot(row.orderId, state, reading.attempts, nowMs);
		return PaymentService.view(row, state, reading.attempts);
	}

	async returnPath(orderId: string, nowMs: number): Promise<string> {
		if (!PaymentService.orderIdPattern.test(orderId)) return '/';
		const row = await this.deps.ledger.getOrder(orderId);
		const link = row?.linkId ? await this.deps.ledger.getLink(row.linkId) : null;
		if (!link || link.revoked || link.expiresAt < nowMs) return `/?order=${orderId}`;
		const { id, amountPaise, note, expiresAt } = link;
		return `/l/${await this.deps.links.issue({ id, amountPaise, note, expiresAt })}?order=${orderId}`;
	}

	async invoice(orderId: string): Promise<InvoiceView | null> {
		if (!PaymentService.orderIdPattern.test(orderId)) return null;
		const row = await this.deps.ledger.getOrder(orderId);
		if (row?.state !== 'PAID') return null;
		const paid = (await this.deps.ledger.getPayments(orderId)).find((payment) => payment.status === 'SUCCESS');
		return {
			processor: this.deps.gateways.find(row.gateway)?.label ?? row.gateway,
			orderId,
			amountPaise: row.amountPaise,
			payerName: row.payerName,
			note: row.note,
			method: paid?.method ?? null,
			reference: paid?.bankReference ?? paid?.paymentId ?? null,
			paidAt: paid?.paidAt ?? null
		};
	}

	async refreshStale(nowMs: number): Promise<void> {
		try {
			const orderIds = await this.deps.ledger.stalePending(nowMs - PaymentService.staleAfterMs, nowMs, PaymentService.staleBatch);
			await Promise.allSettled(orderIds.map((orderId) => this.refresh(orderId, nowMs)));
		} catch {
			return;
		}
	}

	async handleWebhook(gatewayId: string, rawBody: string, headers: Headers, hintedOrder: string | null, nowMs: number): Promise<boolean> {
		try {
			const gateway = this.deps.gateways.find(gatewayId);
			const notice: Notice | null = gateway && ((await gateway.notice(rawBody, headers, nowMs)) ?? (hintedOrder ? { orderId: hintedOrder, signed: false } : null));
			if (!notice || !PaymentService.orderIdPattern.test(notice.orderId)) return true;
			const row = await this.deps.ledger.getOrder(notice.orderId);
			if (!row || row.gateway !== gatewayId || row.state === 'PAID') return true;
			if (!notice.signed && !(await this.deps.ledger.claimRefresh(row.orderId, nowMs, PaymentService.throttleMs))) return false;
			await this.check(row, nowMs);
			return true;
		} catch {
			return false;
		}
	}

	async terminateLinkOrders(linkId: string, nowMs: number): Promise<number> {
		const orderIds = await this.deps.ledger.openOrdersForLink(linkId);
		const outcomes = await Promise.allSettled(
			orderIds.map(async (orderId) => {
				const row = await this.deps.ledger.getOrder(orderId);
				if (!row) return;
				await this.deps.gateways.get(row.gateway).cancel(row);
				await this.check(row, nowMs);
			})
		);
		return outcomes.filter((outcome) => outcome.status === 'rejected').length;
	}

	async describeLink(token: string, nowMs: number): Promise<LinkDescription | null> {
		const link = await this.usableLink(token, nowMs);
		if (!link) return null;
		const existing = link.usedOrderId ? await this.refresh(link.usedOrderId, nowMs, true).catch(() => null) : null;
		return { amountPaise: link.amountPaise, note: link.note, existing };
	}

	private async usableLink(token: string, nowMs: number): Promise<LinkRow | null> {
		const claims = await this.deps.links.read(token, nowMs);
		if (!claims) return null;
		const link = await this.deps.ledger.getLink(claims.id);
		if (!link || link.revoked || link.expiresAt < nowMs) return null;
		if (link.amountPaise !== claims.amountPaise || link.note !== claims.note || link.expiresAt !== claims.expiresAt) return null;
		return link;
	}

	private async claimedOrder(linkId: string, nowMs: number): Promise<StartedOrder | null> {
		const link = await this.deps.ledger.getLink(linkId);
		const order = link?.usedOrderId ? await this.deps.ledger.getOrder(link.usedOrderId) : null;
		if (!order || order.state === 'PAID' || order.state === 'MISMATCH') throw new Rejected();
		if (order.state === 'PENDING' || (order.state === 'FAILED' && order.launch?.reopens)) return PaymentService.started(order);
		if ((await this.check(order, nowMs)).state !== order.state) throw new Rejected();
		await this.deps.ledger.releaseLink(linkId, order.orderId);
		return null;
	}

	private static started(row: OrderRow): StartedOrder {
		if (!row.launch) throw new Rejected();
		return { orderId: row.orderId, launch: row.launch, amountPaise: row.amountPaise };
	}

	private static derive(expectedPaise: number, reading: Reading): OrderState {
		if (reading.status === 'PAID') return reading.amountPaise === expectedPaise ? 'PAID' : 'MISMATCH';
		if (reading.status === 'CLOSED') return 'EXPIRED';
		if (reading.attempts.some((attempt) => attempt.status === 'PENDING')) return 'PENDING';
		return reading.attempts.some((attempt) => attempt.status === 'FAILED') ? 'FAILED' : 'PENDING';
	}

	private static view(row: OrderRow, state: OrderState, payments: Attempt[]): OrderView {
		const success = payments.find((payment) => payment.status === 'SUCCESS');
		const lastFailure = payments
			.filter((payment) => payment.status === 'FAILED')
			.sort((a, b) => (b.paidAt ?? '').localeCompare(a.paidAt ?? ''))[0];
		return {
			orderId: row.orderId,
			state,
			amountPaise: row.amountPaise,
			reason: state === 'FAILED' ? (lastFailure?.message ?? 'Payment was not completed') : null,
			reference: state === 'PAID' ? (success?.bankReference ?? success?.paymentId ?? null) : null,
			paidAt: state === 'PAID' ? (success?.paidAt ?? null) : null
		};
	}

	private static async digest(text: string): Promise<Uint8Array> {
		return new Uint8Array(await crypto.subtle.digest('SHA-256', PaymentService.encoder.encode(text)));
	}

	private static toHex(bytes: Uint8Array): string {
		return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
	}

	private static toBase32(bytes: Uint8Array): string {
		let bits = 0;
		let value = 0;
		let text = '';
		for (const byte of bytes) {
			value = (value << 8) | byte;
			bits += 8;
			while (bits >= 5) {
				text += PaymentService.base32[(value >>> (bits - 5)) & 31];
				bits -= 5;
			}
		}
		return text;
	}
}
