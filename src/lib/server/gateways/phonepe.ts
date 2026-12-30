import { AccessToken } from './access-token';
import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class PhonePe extends Gateway {
	static readonly settings = ['PHONEPE_CLIENT_ID', 'PHONEPE_CLIENT_SECRET', 'PHONEPE_CLIENT_VERSION'];
	private static readonly longestSeconds = 3600;
	private static readonly outcomes: Record<string, AttemptStatus> = { COMPLETED: 'SUCCESS', FAILED: 'FAILED', PENDING: 'PENDING' };

	readonly id = 'phonepe';
	readonly label = 'PhonePe';
	private readonly baseUrl = this.mode === 'production' ? 'https://api.phonepe.com/apis/pg' : 'https://api-preprod.phonepe.com/apis/pg-sandbox';
	private readonly tokenUrl = this.mode === 'production' ? 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token' : 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token';
	private readonly token = new AccessToken(async () => {
		const granted = await this.call(this.tokenUrl, {
			form: {
				client_id: this.setting('PHONEPE_CLIENT_ID'),
				client_version: this.setting('PHONEPE_CLIENT_VERSION'),
				client_secret: this.setting('PHONEPE_CLIENT_SECRET'),
				grant_type: 'client_credentials'
			}
		});
		return { value: this.required(granted.access_token), expiresAt: this.paise(granted.expires_at) * 1000 };
	});

	async open(order: NewOrder): Promise<Opened> {
		const seconds = Math.min(Math.floor((order.expiresAt - order.createdAt) / 1000), PhonePe.longestSeconds);
		const created = await this.request('/checkout/v2/pay', {
			merchantOrderId: order.orderId,
			amount: order.amountPaise,
			expireAfter: seconds,
			paymentFlow: { type: 'PG_CHECKOUT', merchantUrls: { redirectUrl: order.returnUrl } }
		});
		return { reference: order.orderId, launch: { kind: 'redirect', url: this.secureUrl(created.redirectUrl), reopens: false }, expiresAt: order.createdAt + seconds * 1000 };
	}

	async read(order: OrderRef, nowMs: number): Promise<Reading> {
		const found = await this.request(`/checkout/v2/order/${encodeURIComponent(order.reference)}/status?details=true`);
		const state = PhonePe.outcomes[String(found.state)];
		if (!state) throw this.failure();
		const amountPaise = this.paise(Number(found.amount));
		const attempts = Gateway.list(found.paymentDetails).map((payment) => this.attempt(payment));
		if (state === 'SUCCESS') return { status: 'PAID', amountPaise, attempts };
		if (state === 'PENDING') return { status: 'OPEN', amountPaise, attempts };
		const refused = attempts.length > 0 ? attempts : [this.attempt({ ...found, transactionId: found.orderId })];
		return { status: Gateway.lapsed(order, refused, nowMs) ? 'CLOSED' : 'OPEN', amountPaise, attempts: refused };
	}

	async notice(rawBody: string): Promise<Notice | null> {
		const orderId = Gateway.text(Gateway.fields(Gateway.parse(rawBody).payload).merchantOrderId);
		return orderId ? { orderId, signed: false } : null;
	}

	private attempt(payment: Fields): Attempt {
		const status = PhonePe.outcomes[String(payment.state)];
		if (!status) throw this.failure();
		const reason = Gateway.text(payment.detailedErrorCode) ?? Gateway.text(payment.errorCode);
		return {
			paymentId: this.required(payment.transactionId),
			status,
			amountPaise: this.paise(Number(payment.amount)),
			method: Gateway.text(payment.paymentMode)?.toLowerCase() ?? null,
			message: reason ? reason.replaceAll('_', ' ').toLowerCase() : null,
			bankReference: Gateway.text(Gateway.fields(payment.rail).utr),
			paidAt: Gateway.moment(payment.timestamp, 1)
		};
	}

	private async request(path: string, json?: unknown): Promise<Fields> {
		return this.call(this.baseUrl + path, { headers: { authorization: `O-Bearer ${await this.token.get()}` }, json });
	}
}
