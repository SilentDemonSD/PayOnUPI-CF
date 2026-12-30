import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';
import { PaytmChecksum } from './paytm-checksum';

export class Paytm extends Gateway {
	static readonly settings = ['PAYTM_MID', 'PAYTM_MERCHANT_KEY'];
	static readonly optional = ['PAYTM_WEBSITE'];
	private static readonly tokenLifeMs = 900_000;
	private static readonly neverStarted: ReadonlySet<string> = new Set(['331', '334']);
	private static readonly outcomes: Record<string, AttemptStatus> = { TXN_SUCCESS: 'SUCCESS', TXN_FAILURE: 'FAILED', PENDING: 'PENDING' };

	readonly id = 'paytm';
	readonly label = 'Paytm';
	private readonly baseUrl = this.mode === 'production' ? 'https://secure.paytmpayments.com' : 'https://securestage.paytmpayments.com';
	private readonly checksum = new PaytmChecksum(this.setting('PAYTM_MERCHANT_KEY'));

	async open(order: NewOrder): Promise<Opened> {
		const mid = this.setting('PAYTM_MID');
		const query = `mid=${encodeURIComponent(mid)}&orderId=${encodeURIComponent(order.orderId)}`;
		const answer = await this.request(`/theia/api/v1/initiateTransaction?${query}`, {
			requestType: 'Payment',
			mid,
			websiteName: this.setting('PAYTM_WEBSITE') || (this.mode === 'production' ? 'DEFAULT' : 'WEBSTAGING'),
			orderId: order.orderId,
			callbackUrl: order.returnUrl,
			txnAmount: { value: Gateway.decimal(order.amountPaise), currency: 'INR' },
			userInfo: { custId: order.customerId, mobile: order.phone, ...(order.email ? { email: order.email } : {}) }
		});
		if (Gateway.fields(answer.resultInfo).resultStatus !== 'S') throw this.failure(400);
		const fields = { mid, orderId: order.orderId, txnToken: this.required(answer.txnToken) };
		return {
			reference: order.orderId,
			launch: { kind: 'form', action: `${this.baseUrl}/theia/api/v1/showPaymentPage?${query}`, fields, reopens: false },
			expiresAt: Math.min(order.expiresAt, order.createdAt + Paytm.tokenLifeMs)
		};
	}

	async read(order: OrderRef, nowMs: number): Promise<Reading> {
		const found = await this.request('/v3/order/status', { mid: this.setting('PAYTM_MID'), orderId: order.reference });
		const result = Gateway.fields(found.resultInfo);
		const attempts = Paytm.neverStarted.has(String(result.resultCode)) ? [] : [this.attempt(found, result)];
		const paid = attempts.find((attempt) => attempt.status === 'SUCCESS');
		if (paid) return { status: 'PAID', amountPaise: paid.amountPaise, attempts };
		return { status: Gateway.lapsed(order, attempts, nowMs) ? 'CLOSED' : 'OPEN', amountPaise: 0, attempts };
	}

	async notice(rawBody: string): Promise<Notice | null> {
		const orderId = Gateway.text(Gateway.parse(rawBody).ORDERID);
		return orderId ? { orderId, signed: false } : null;
	}

	private attempt(found: Fields, result: Fields): Attempt {
		const status = Paytm.outcomes[String(result.resultStatus)];
		if (!status) throw this.failure();
		return {
			paymentId: this.required(found.txnId),
			status,
			amountPaise: this.rupees(found.txnAmount),
			method: Gateway.text(found.paymentMode),
			message: status === 'SUCCESS' ? null : Gateway.text(result.resultMsg),
			bankReference: Gateway.text(found.bankTxnId),
			paidAt: Gateway.clock(found.txnDate, '+05:30')
		};
	}

	private async request(path: string, body: Fields): Promise<Fields> {
		const signed = JSON.stringify(body);
		const answer = await this.call(this.baseUrl + path, { text: `{"body":${signed},"head":{"signature":${JSON.stringify(await this.checksum.sign(signed))}}}` });
		return Gateway.fields(answer.body);
	}
}
