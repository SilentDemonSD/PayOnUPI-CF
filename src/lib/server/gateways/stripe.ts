import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class Stripe extends Gateway {
	static readonly settings = ['STRIPE_SECRET_KEY'];
	static readonly optional = ['STRIPE_WEBHOOK_SECRET'];
	static readonly toleranceMs = 300_000;
	private static readonly baseUrl = 'https://api.stripe.com/v1/checkout/sessions';
	private static readonly shortestMs = 1_860_000;
	private static readonly longestMs = 86_340_000;
	private static readonly outcomes: Record<string, AttemptStatus> = { succeeded: 'SUCCESS', failed: 'FAILED', pending: 'PENDING' };

	readonly id = 'stripe';
	readonly label = 'Stripe';

	async open(order: NewOrder): Promise<Opened> {
		const expiresAt = Math.min(Math.max(order.expiresAt, order.createdAt + Stripe.shortestMs), order.createdAt + Stripe.longestMs);
		const title = order.note ?? 'Payment';
		const session = await this.request('', {
			mode: 'payment',
			client_reference_id: order.orderId,
			success_url: order.returnUrl,
			cancel_url: order.returnUrl,
			expires_at: String(Math.floor(expiresAt / 1000)),
			'line_items[0][quantity]': '1',
			'line_items[0][price_data][currency]': 'inr',
			'line_items[0][price_data][unit_amount]': String(order.amountPaise),
			'line_items[0][price_data][product_data][name]': title,
			'payment_intent_data[description]': title,
			...(order.email ? { customer_email: order.email } : {})
		}, order.idempotencyKey);
		return { reference: this.required(session.id), launch: { kind: 'redirect', url: this.secureUrl(session.url), reopens: true }, expiresAt };
	}

	async read(order: OrderRef): Promise<Reading> {
		const session = await this.request(`/${encodeURIComponent(order.reference)}?expand[]=payment_intent.latest_charge`);
		if (session.client_reference_id !== order.orderId || session.currency !== 'inr' || typeof session.status !== 'string') throw this.failure();
		const charge = Gateway.fields(Gateway.fields(session.payment_intent).latest_charge);
		const attempts = this.attempt(charge);
		const status = session.payment_status === 'paid' ? 'PAID' : session.status === 'expired' ? 'CLOSED' : 'OPEN';
		return { status, amountPaise: this.paise(session.amount_total), attempts };
	}

	override async cancel(order: OrderRef): Promise<void> {
		await this.request(`/${encodeURIComponent(order.reference)}/expire`, {});
	}

	async notice(rawBody: string, headers: Headers, nowMs: number): Promise<Notice | null> {
		const secret = this.setting('STRIPE_WEBHOOK_SECRET');
		if (secret && !(await Stripe.genuine(secret, rawBody, headers.get('stripe-signature') ?? '', nowMs))) return null;
		const orderId = Gateway.text(Gateway.fields(Gateway.fields(Gateway.parse(rawBody).data).object).client_reference_id);
		return orderId ? { orderId, signed: secret !== '' } : null;
	}

	private static async genuine(secret: string, rawBody: string, header: string, nowMs: number): Promise<boolean> {
		const parts = header.split(',').map((part) => part.trim().split('=') as [string, string | undefined]);
		const sentAt = parts.find(([name]) => name === 't')?.[1] ?? '';
		if (!/^\d{10}$/.test(sentAt) || Math.abs(nowMs - Number(sentAt) * 1000) > Stripe.toleranceMs) return false;
		const checks = parts.filter(([name]) => name === 'v1').slice(0, 5).map(([, tag]) => Gateway.signedWith(secret, `${sentAt}.${rawBody}`, tag ?? null));
		return (await Promise.all(checks)).includes(true);
	}

	private attempt(charge: Fields): Attempt[] {
		const status = Stripe.outcomes[String(charge.status)];
		if (!status) return [];
		return [
			{
				paymentId: this.required(charge.id),
				status,
				amountPaise: this.paise(charge.amount),
				method: Gateway.text(Gateway.fields(charge.payment_method_details).type),
				message: Gateway.text(charge.failure_message),
				bankReference: null,
				paidAt: Gateway.moment(charge.created, 1000)
			}
		];
	}

	private request(path: string, form?: Record<string, string>, idempotencyKey?: string): Promise<Fields> {
		return this.call(Stripe.baseUrl + path, {
			headers: { authorization: `Bearer ${this.setting('STRIPE_SECRET_KEY')}`, ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}) },
			form
		});
	}
}
