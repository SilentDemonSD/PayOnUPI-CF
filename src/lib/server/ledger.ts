import type { D1Database } from '@cloudflare/workers-types';
import type { Launch, OrderState } from '../types';
import type { Attempt, AttemptStatus } from './gateways/gateway';

export type { OrderState };

export type OrderRow = {
	orderId: string;
	idempotencyKey: string;
	amountPaise: number;
	payerName: string;
	payerPhone: string;
	payerEmail: string | null;
	note: string | null;
	linkId: string | null;
	gateway: string;
	reference: string;
	launch: Launch | null;
	state: OrderState;
	expiresAt: number;
	createdAt: number;
	updatedAt: number;
};

export type LinkRow = {
	id: string;
	amountPaise: number;
	note: string | null;
	expiresAt: number;
	singleUse: boolean;
	usedOrderId: string | null;
	revoked: boolean;
	createdAt: number;
};

export type OrderWithPayment = OrderRow & { lastPayment: Attempt | null };

export type Totals = { paidPaise: number; paidCount: number; failedCount: number; pendingCount: number };

type Record_ = Record<string, unknown>;

export class PaymentLedger {
	private static readonly decidingPayment =
		"SELECT payment_id FROM payments WHERE order_id = o.order_id ORDER BY (status = 'SUCCESS') DESC, COALESCE(paid_at, '') DESC, rowid DESC LIMIT 1";
	private static readonly loginRetentionMs = 86_400_000;
	static readonly orphanedClaimMs = 60_000;

	constructor(private readonly db: D1Database) {}

	async insertOrder(row: OrderRow): Promise<void> {
		await this.db
			.prepare(
				'INSERT INTO orders (order_id, idempotency_key, amount_paise, payer_name, payer_phone, payer_email, note, link_id, gateway, reference, launch, state, expires_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)'
			)
			.bind(row.orderId, row.idempotencyKey, row.amountPaise, row.payerName, row.payerPhone, row.payerEmail, row.note, row.linkId, row.gateway, row.reference, row.launch && JSON.stringify(row.launch), row.state, row.expiresAt, row.createdAt, row.updatedAt)
			.run();
	}

	async getOrder(orderId: string): Promise<OrderRow | null> {
		const row = await this.db.prepare('SELECT * FROM orders WHERE order_id = ?1').bind(orderId).first<Record_>();
		return row ? PaymentLedger.toOrder(row) : null;
	}

	async findByIdempotencyKey(key: string): Promise<OrderRow | null> {
		const row = await this.db.prepare('SELECT * FROM orders WHERE idempotency_key = ?1').bind(key).first<Record_>();
		return row ? PaymentLedger.toOrder(row) : null;
	}

	async claimRefresh(orderId: string, nowMs: number, quietMs: number): Promise<boolean> {
		const claim = await this.db.prepare('UPDATE orders SET updated_at = ?2 WHERE order_id = ?1 AND updated_at <= ?3').bind(orderId, nowMs, nowMs - quietMs).run();
		return claim.meta.changes === 1;
	}

	async saveSnapshot(orderId: string, state: OrderState, payments: Attempt[], nowMs: number): Promise<void> {
		const upsert = this.db.prepare(
			'INSERT INTO payments (payment_id, order_id, status, amount_paise, method, message, bank_reference, paid_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (payment_id) DO UPDATE SET status = excluded.status, amount_paise = excluded.amount_paise, method = excluded.method, message = excluded.message, bank_reference = excluded.bank_reference, paid_at = excluded.paid_at WHERE payments.order_id = excluded.order_id'
		);
		await this.db.batch([
			this.db.prepare("UPDATE orders SET state = CASE WHEN state = 'PAID' THEN 'PAID' ELSE ?2 END, updated_at = ?3 WHERE order_id = ?1").bind(orderId, state, nowMs),
			...payments.map((payment) =>
				upsert.bind(payment.paymentId, orderId, payment.status, payment.amountPaise, payment.method, payment.message, payment.bankReference, payment.paidAt)
			)
		]);
	}

	async getPayments(orderId: string): Promise<Attempt[]> {
		const { results } = await this.db
			.prepare("SELECT * FROM payments WHERE order_id = ?1 ORDER BY COALESCE(paid_at, '') ASC, rowid ASC")
			.bind(orderId)
			.all<Record_>();
		return results.map((row) => PaymentLedger.toPayment(row, ''));
	}

	async listOrders(filter: { state?: OrderState; before?: number; limit: number }): Promise<OrderWithPayment[]> {
		const { results } = await this.db
			.prepare(
				`SELECT o.*, p.payment_id AS p_payment_id, p.status AS p_status, p.amount_paise AS p_amount_paise, p.method AS p_method, p.message AS p_message, p.bank_reference AS p_bank_reference, p.paid_at AS p_paid_at FROM orders o LEFT JOIN payments p ON p.payment_id = (${PaymentLedger.decidingPayment}) WHERE (?1 IS NULL OR o.state = ?1) AND (?2 IS NULL OR o.created_at < ?2) ORDER BY o.created_at DESC LIMIT ?3`
			)
			.bind(filter.state ?? null, filter.before ?? null, filter.limit)
			.all<Record_>();
		return results.map((row) => ({
			...PaymentLedger.toOrder(row),
			lastPayment: row.p_payment_id === null ? null : PaymentLedger.toPayment(row, 'p_')
		}));
	}

	async totals(): Promise<Totals> {
		const row = await this.db
			.prepare(
				"SELECT COALESCE(SUM(CASE WHEN state = 'PAID' THEN amount_paise END), 0) AS paidPaise, COUNT(CASE WHEN state = 'PAID' THEN 1 END) AS paidCount, COUNT(CASE WHEN state = 'FAILED' THEN 1 END) AS failedCount, COUNT(CASE WHEN state = 'PENDING' THEN 1 END) AS pendingCount FROM orders"
			)
			.first<Totals>();
		return row ?? { paidPaise: 0, paidCount: 0, failedCount: 0, pendingCount: 0 };
	}

	async stalePending(createdBefore: number, nowMs: number, limit: number): Promise<string[]> {
		const { results } = await this.db
			.prepare("SELECT order_id FROM orders WHERE created_at < ?1 AND (state = 'PENDING' OR (state = 'FAILED' AND expires_at > ?2)) ORDER BY updated_at ASC LIMIT ?3")
			.bind(createdBefore, nowMs, limit)
			.all<{ order_id: string }>();
		return results.map((row) => row.order_id);
	}

	async createLink(row: LinkRow): Promise<void> {
		await this.db
			.prepare('INSERT INTO links (id, amount_paise, note, expires_at, single_use, used_order_id, revoked, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
			.bind(row.id, row.amountPaise, row.note, row.expiresAt, Number(row.singleUse), row.usedOrderId, Number(row.revoked), row.createdAt)
			.run();
	}

	async getLink(id: string): Promise<LinkRow | null> {
		const row = await this.db.prepare('SELECT * FROM links WHERE id = ?1').bind(id).first<Record_>();
		return row ? PaymentLedger.toLink(row) : null;
	}

	async listLinks(limit: number): Promise<LinkRow[]> {
		const { results } = await this.db.prepare('SELECT * FROM links ORDER BY created_at DESC LIMIT ?1').bind(limit).all<Record_>();
		return results.map(PaymentLedger.toLink);
	}

	async openOrdersForLink(linkId: string): Promise<string[]> {
		const { results } = await this.db.prepare("SELECT order_id FROM orders WHERE link_id = ?1 AND state IN ('PENDING', 'FAILED')").bind(linkId).all<{ order_id: string }>();
		return results.map((row) => row.order_id);
	}

	async claimLink(id: string, orderId: string, nowMs: number): Promise<boolean> {
		const result = await this.db
			.prepare(
				'UPDATE links SET used_order_id = ?2, claimed_at = ?3 WHERE id = ?1 AND revoked = 0 AND (used_order_id IS NULL OR used_order_id = ?2 OR (claimed_at < ?4 AND NOT EXISTS (SELECT 1 FROM orders WHERE orders.order_id = links.used_order_id)))'
			)
			.bind(id, orderId, nowMs, nowMs - PaymentLedger.orphanedClaimMs)
			.run();
		return result.meta.changes === 1;
	}

	async releaseLink(id: string, orderId: string): Promise<void> {
		await this.db.prepare('UPDATE links SET used_order_id = NULL, claimed_at = NULL WHERE id = ?1 AND used_order_id = ?2').bind(id, orderId).run();
	}

	async revokeLink(id: string): Promise<void> {
		await this.db.prepare('UPDATE links SET revoked = 1 WHERE id = ?1').bind(id).run();
	}

	async recordLoginFailure(ip: string, nowMs: number): Promise<void> {
		await this.db.batch([
			this.db.prepare('INSERT INTO login_attempts (ip, at) VALUES (?1, ?2)').bind(ip, nowMs),
			this.db.prepare('DELETE FROM login_attempts WHERE at < ?1').bind(nowMs - PaymentLedger.loginRetentionMs)
		]);
	}

	async loginFailuresSince(ip: string, sinceMs: number): Promise<number> {
		const row = await this.db.prepare('SELECT COUNT(*) AS failures FROM login_attempts WHERE ip = ?1 AND at >= ?2').bind(ip, sinceMs).first<{ failures: number }>();
		return row?.failures ?? 0;
	}

	async readSetting(name: string): Promise<string | null> {
		return this.db.prepare('SELECT value FROM settings WHERE name = ?1').bind(name).first<string>('value');
	}

	async saveSetting(name: string, value: string): Promise<void> {
		await this.db.prepare('INSERT INTO settings (name, value) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET value = excluded.value').bind(name, value).run();
	}

	private static toOrder(row: Record_): OrderRow {
		return {
			orderId: row.order_id as string,
			idempotencyKey: row.idempotency_key as string,
			amountPaise: row.amount_paise as number,
			payerName: row.payer_name as string,
			payerPhone: row.payer_phone as string,
			payerEmail: row.payer_email as string | null,
			note: row.note as string | null,
			linkId: row.link_id as string | null,
			gateway: row.gateway as string,
			reference: row.reference as string,
			launch: row.launch === null ? null : (JSON.parse(row.launch as string) as Launch),
			state: row.state as OrderState,
			expiresAt: row.expires_at as number,
			createdAt: row.created_at as number,
			updatedAt: row.updated_at as number
		};
	}

	private static toPayment(row: Record_, prefix: string): Attempt {
		return {
			paymentId: row[`${prefix}payment_id`] as string,
			status: row[`${prefix}status`] as AttemptStatus,
			amountPaise: row[`${prefix}amount_paise`] as number,
			method: row[`${prefix}method`] as string | null,
			message: row[`${prefix}message`] as string | null,
			bankReference: row[`${prefix}bank_reference`] as string | null,
			paidAt: row[`${prefix}paid_at`] as string | null
		};
	}

	private static toLink(row: Record_): LinkRow {
		return {
			id: row.id as string,
			amountPaise: row.amount_paise as number,
			note: row.note as string | null,
			expiresAt: row.expires_at as number,
			singleUse: row.single_use === 1,
			usedOrderId: row.used_order_id as string | null,
			revoked: row.revoked === 1,
			createdAt: row.created_at as number
		};
	}
}
