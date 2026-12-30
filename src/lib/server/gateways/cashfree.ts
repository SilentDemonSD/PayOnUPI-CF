import { WebhookVerifier } from './cashfree-webhook';
import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class Cashfree extends Gateway {
	static readonly settings = ['CASHFREE_CLIENT_ID', 'CASHFREE_CLIENT_SECRET'];
	static readonly apiVersion = '2026-01-01';
	private static readonly orderIdPattern = /^[A-Za-z0-9_-]{3,45}$/;
	private static readonly statuses: Record<string, Reading['status']> = { ACTIVE: 'OPEN', PAID: 'PAID', EXPIRED: 'CLOSED', TERMINATED: 'CLOSED', TERMINATION_REQUESTED: 'CLOSED' };
	private static readonly outcomes: Record<string, AttemptStatus> = { SUCCESS: 'SUCCESS', FAILED: 'FAILED', USER_DROPPED: 'FAILED', CANCELLED: 'FAILED', VOID: 'FAILED', PENDING: 'PENDING' };

	readonly id = 'cashfree';
	readonly label = 'Cashfree Payments';
	readonly baseUrl = this.mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
	private readonly verifier = WebhookVerifier.create(this.setting('CASHFREE_CLIENT_SECRET'));

	async open(order: NewOrder): Promise<Opened> {
		const created = await this.request('/orders', {
			headers: { 'x-idempotency-key': order.idempotencyKey },
			json: {
				order_id: order.orderId,
				order_amount: order.amountPaise / 100,
				order_currency: 'INR',
				order_expiry_time: new Date(order.expiresAt).toISOString(),
				...(order.note ? { order_note: order.note } : {}),
				customer_details: {
					customer_id: order.customerId,
					customer_phone: order.phone,
					customer_name: order.name,
					...(order.email ? { customer_email: order.email } : {})
				},
				order_meta: { return_url: order.returnUrl, notify_url: order.notifyUrl }
			}
		});
		const session = this.required(created.payment_session_id);
		return { reference: order.orderId, launch: { kind: 'cashfree', session, mode: this.mode, reopens: true }, expiresAt: order.expiresAt };
	}

	async read(order: OrderRef): Promise<Reading> {
		const [found, payments] = await Promise.all([this.request(this.path(order)), this.request(`${this.path(order)}/payments`)]);
		const status = Cashfree.statuses[String(found.order_status)];
		if (!status || !Array.isArray(payments)) throw this.failure();
		return { status, amountPaise: this.rupees(found.order_amount), attempts: Gateway.list(payments).flatMap((payment) => this.attempt(payment)) };
	}

	override async cancel(order: OrderRef): Promise<void> {
		await this.request(this.path(order), { method: 'PATCH', json: { order_status: 'TERMINATED' } });
	}

	async notice(rawBody: string, headers: Headers, nowMs: number): Promise<Notice | null> {
		const genuine = await (await this.verifier).verify(rawBody, headers.get('x-webhook-timestamp'), headers.get('x-webhook-signature'), nowMs);
		const orderId = genuine ? WebhookVerifier.orderId(rawBody) : null;
		return orderId ? { orderId, signed: true } : null;
	}

	private attempt(payment: Fields): Attempt[] {
		if (payment.payment_status === 'NOT_ATTEMPTED') return [];
		const status = Cashfree.outcomes[String(payment.payment_status)];
		if (!status) throw this.failure();
		return [
			{
				paymentId: this.required(payment.cf_payment_id),
				status,
				amountPaise: this.rupees(payment.payment_amount),
				method: Gateway.text(payment.payment_group),
				message: Gateway.text(payment.payment_message),
				bankReference: Gateway.text(payment.bank_reference),
				paidAt: Gateway.text(payment.payment_completion_time) ?? Gateway.text(payment.payment_time)
			}
		];
	}

	private path(order: OrderRef): string {
		if (!Cashfree.orderIdPattern.test(order.reference)) throw this.failure(400);
		return `/orders/${order.reference}`;
	}

	private request(path: string, call: { method?: 'PATCH'; headers?: Record<string, string>; json?: unknown } = {}): Promise<Fields> {
		return this.call(this.baseUrl + path, {
			...call,
			headers: {
				'x-api-version': Cashfree.apiVersion,
				'x-client-id': this.setting('CASHFREE_CLIENT_ID'),
				'x-client-secret': this.setting('CASHFREE_CLIENT_SECRET'),
				...call.headers
			}
		});
	}
}
