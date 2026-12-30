import type { AdminSession } from './admin';
import { InputError, Money } from './input';
import type { LinkRow, OrderState, OrderWithPayment, PaymentLedger, Totals } from './ledger';
import type { PaymentService } from './payments';
import type { LinkSigner } from './signing';
import type { TurnstileVerifier } from './turnstile';

export type ConsoleDeps = {
	admin: AdminSession;
	ledger: PaymentLedger;
	links: LinkSigner;
	turnstile: TurnstileVerifier;
	payments: PaymentService;
	minimumPaise: number;
	maxPaise: number;
	origin: string;
};

export type LinkForm = { amount?: string; note?: string; hours?: string; singleUse?: string };

export type Dashboard = {
	totals: Totals;
	orders: OrderWithPayment[];
	links: (LinkRow & { url: string })[];
	state: OrderState | null;
	older: number | null;
};

export class AdminConsole {
	static readonly pageSize = 50;
	static readonly maximumHours = 720;
	private static readonly states: ReadonlySet<string> = new Set(['PENDING', 'PAID', 'FAILED', 'EXPIRED', 'MISMATCH']);
	private static readonly wholeNumber = /^\d{1,4}$/;
	private static readonly timestamp = /^\d{1,16}$/;
	private static readonly controlCharacters = /[\u0000-\u001f\u007f-\u009f]/g;

	constructor(private readonly deps: ConsoleDeps) {}

	async login(candidate: string, turnstileToken: string, ip: string, nowMs: number): Promise<string | null> {
		if (!(await this.deps.turnstile.verify(turnstileToken, ip))) return null;
		return this.deps.admin.login(candidate, ip, nowMs);
	}

	async createLink(form: LinkForm, nowMs: number): Promise<{ url: string }> {
		const amountPaise = Money.toPaise(form.amount ?? '');
		if (amountPaise < this.deps.minimumPaise || amountPaise > this.deps.maxPaise) throw new InputError('amount');
		const hoursText = (form.hours ?? '').trim();
		const hours = AdminConsole.wholeNumber.test(hoursText) ? Number(hoursText) : 0;
		if (hours < 1 || hours > AdminConsole.maximumHours) throw new InputError('hours');
		const note = (form.note ?? '').replace(AdminConsole.controlCharacters, '').trim();
		if (note.length > 140) throw new InputError('note');

		const row: LinkRow = {
			id: crypto.randomUUID(),
			amountPaise,
			note: note || null,
			expiresAt: nowMs + hours * 3_600_000,
			singleUse: form.singleUse === 'on',
			usedOrderId: null,
			revoked: false,
			createdAt: nowMs
		};
		await this.deps.ledger.createLink(row);
		return { url: await this.address(row) };
	}

	async revokeLink(id: string, nowMs: number): Promise<{ stillOpen: number }> {
		await this.deps.ledger.revokeLink(id);
		return { stillOpen: await this.deps.payments.terminateLinkOrders(id, nowMs) };
	}

	async dashboard(query: { state?: string | null; before?: string | null }, nowMs: number): Promise<Dashboard> {
		await this.deps.payments.refreshStale(nowMs);
		const state = query.state && AdminConsole.states.has(query.state) ? (query.state as OrderState) : null;
		const before = query.before && AdminConsole.timestamp.test(query.before) ? Number(query.before) : undefined;
		const [totals, orders, links] = await Promise.all([
			this.deps.ledger.totals(),
			this.deps.ledger.listOrders({ state: state ?? undefined, before, limit: AdminConsole.pageSize }),
			this.deps.ledger.listLinks(AdminConsole.pageSize)
		]);
		return {
			totals,
			orders,
			links: await Promise.all(links.map(async (link) => ({ ...link, url: await this.address(link) }))),
			state,
			older: orders.length === AdminConsole.pageSize ? (orders.at(-1)?.createdAt ?? null) : null
		};
	}

	private async address(link: LinkRow): Promise<string> {
		const token = await this.deps.links.issue({ id: link.id, amountPaise: link.amountPaise, note: link.note, expiresAt: link.expiresAt });
		return `${this.deps.origin}/l/${token}`;
	}
}
