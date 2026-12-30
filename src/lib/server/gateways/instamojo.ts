import { AccessToken } from './access-token';
import { Gateway, type Attempt, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class Instamojo extends Gateway {
	static readonly settings = ['INSTAMOJO_CLIENT_ID', 'INSTAMOJO_CLIENT_SECRET'];
	private static readonly attemptsShown = 5;

	readonly id = 'instamojo';
	readonly label = 'Instamojo';
	override readonly minimumPaise = 900;
	private readonly baseUrl = this.mode === 'production' ? 'https://api.instamojo.com' : 'https://test.instamojo.com';
	private readonly token = new AccessToken(async () => {
		const granted = await this.call(`${this.baseUrl}/oauth2/token/`, {
			form: { grant_type: 'client_credentials', client_id: this.setting('INSTAMOJO_CLIENT_ID'), client_secret: this.setting('INSTAMOJO_CLIENT_SECRET') }
		});
		return { value: this.required(granted.access_token), expiresAt: Date.now() + this.paise(granted.expires_in) * 1000 };
	});

	async open(order: NewOrder): Promise<Opened> {
		const created = await this.request(`${this.baseUrl}/v2/payment_requests/`, {
			amount: Gateway.decimal(order.amountPaise),
			purpose: (order.note ?? 'Payment').slice(0, 30),
			buyer_name: order.name,
			phone: `+91${order.phone}`,
			redirect_url: order.returnUrl,
			webhook: `${order.notifyUrl}?order=${order.orderId}`,
			allow_repeated_payments: 'false',
			...(order.email ? { email: order.email } : {})
		});
		return { reference: this.required(created.id), launch: { kind: 'redirect', url: this.secureUrl(created.longurl), reopens: true }, expiresAt: order.expiresAt };
	}

	async read(order: OrderRef): Promise<Reading> {
		const found = await this.request(`${this.baseUrl}/v2/payment_requests/${encodeURIComponent(order.reference)}/`);
		if (typeof found.status !== 'string') throw this.failure();
		const addresses = (Array.isArray(found.payments) ? found.payments : [])
			.filter((address): address is string => typeof address === 'string' && address.startsWith(`${this.baseUrl}/v2/payments/`))
			.slice(-Instamojo.attemptsShown);
		const attempts = await Promise.all(addresses.map(async (address) => this.attempt(await this.request(address))));
		return { status: found.status === 'Completed' ? 'PAID' : 'OPEN', amountPaise: this.rupees(found.amount), attempts };
	}

	async notice(): Promise<Notice | null> {
		return null;
	}

	private attempt(payment: Fields): Attempt {
		return {
			paymentId: this.required(payment.id),
			status: payment.status === true ? 'SUCCESS' : payment.status === false ? 'FAILED' : 'PENDING',
			amountPaise: this.rupees(payment.amount),
			method: Gateway.text(payment.instrument_type),
			message: Gateway.text(Gateway.fields(payment.failure).message),
			bankReference: null,
			paidAt: Gateway.text(payment.completed_at) ?? Gateway.text(payment.created_at)
		};
	}

	private async request(url: string, form?: Record<string, string>): Promise<Fields> {
		return this.call(url, { headers: { authorization: `Bearer ${await this.token.get()}` }, form });
	}
}
