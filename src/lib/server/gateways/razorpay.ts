import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class Razorpay extends Gateway {
	static readonly settings = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'];
	static readonly optional = ['RAZORPAY_WEBHOOK_SECRET'];
	private static readonly baseUrl = 'https://api.razorpay.com/v1';
	private static readonly statuses: Record<string, Reading['status']> = { created: 'OPEN', partially_paid: 'OPEN', paid: 'PAID', expired: 'CLOSED', cancelled: 'CLOSED' };
	private static readonly outcomes: Record<string, AttemptStatus> = { captured: 'SUCCESS', refunded: 'SUCCESS', failed: 'FAILED', authorized: 'PENDING' };

	readonly id = 'razorpay';
	readonly label = 'Razorpay';

	async open(order: NewOrder): Promise<Opened> {
		const link = await this.request('/payment_links', {
			amount: order.amountPaise,
			currency: 'INR',
			accept_partial: false,
			reference_id: order.orderId,
			description: order.note ?? 'Payment',
			customer: { name: order.name, contact: `+91${order.phone}`, ...(order.email ? { email: order.email } : {}) },
			notify: { sms: false, email: false },
			reminder_enable: false,
			expire_by: Math.floor(order.expiresAt / 1000),
			callback_url: order.returnUrl,
			callback_method: 'get'
		});
		return { reference: this.required(link.id), launch: { kind: 'redirect', url: this.secureUrl(link.short_url), reopens: true }, expiresAt: order.expiresAt };
	}

	async read(order: OrderRef): Promise<Reading> {
		const link = await this.request(`/payment_links/${encodeURIComponent(order.reference)}`);
		const status = Razorpay.statuses[String(link.status)];
		if (!status || link.reference_id !== order.orderId) throw this.failure();
		const razorpayOrder = Gateway.text(link.order_id);
		const payments = razorpayOrder ? await this.request(`/orders/${encodeURIComponent(razorpayOrder)}/payments`) : {};
		return { status, amountPaise: this.paise(status === 'PAID' ? link.amount_paid : link.amount), attempts: Gateway.list(payments.items).flatMap((payment) => this.attempt(payment)) };
	}

	override async cancel(order: OrderRef): Promise<void> {
		await this.request(`/payment_links/${encodeURIComponent(order.reference)}/cancel`, {});
	}

	async notice(rawBody: string, headers: Headers): Promise<Notice | null> {
		const secret = this.setting('RAZORPAY_WEBHOOK_SECRET');
		if (secret && !(await Gateway.signedWith(secret, rawBody, headers.get('x-razorpay-signature')))) return null;
		const link = Gateway.fields(Gateway.fields(Gateway.fields(Gateway.parse(rawBody).payload).payment_link).entity);
		const orderId = Gateway.text(link.reference_id);
		return orderId ? { orderId, signed: secret !== '' } : null;
	}

	private attempt(payment: Fields): Attempt[] {
		const status = Razorpay.outcomes[String(payment.status)];
		if (!status) return [];
		const bank = Gateway.fields(payment.acquirer_data);
		return [
			{
				paymentId: this.required(payment.id),
				status,
				amountPaise: this.paise(payment.amount),
				method: Gateway.text(payment.method),
				message: Gateway.text(payment.error_description),
				bankReference: Gateway.text(bank.rrn) ?? Gateway.text(bank.bank_transaction_id),
				paidAt: Gateway.moment(payment.created_at, 1000)
			}
		];
	}

	private request(path: string, json?: unknown): Promise<Fields> {
		const authorization = `Basic ${btoa(`${this.setting('RAZORPAY_KEY_ID')}:${this.setting('RAZORPAY_KEY_SECRET')}`)}`;
		return this.call(Razorpay.baseUrl + path, { headers: { authorization }, json });
	}
}
