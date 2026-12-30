import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class Easebuzz extends Gateway {
	static readonly settings = ['EASEBUZZ_KEY', 'EASEBUZZ_SALT'];
	private static readonly outcomes: Record<string, AttemptStatus> = { success: 'SUCCESS', failure: 'FAILED', dropped: 'FAILED', usercancelled: 'FAILED', bounced: 'FAILED', pending: 'PENDING' };

	readonly id = 'easebuzz';
	readonly label = 'Easebuzz';
	override readonly needsEmail = true;
	private readonly payUrl = this.mode === 'production' ? 'https://pay.easebuzz.in' : 'https://testpay.easebuzz.in';
	private readonly statusUrl = `https://${this.mode === 'production' ? 'dashboard' : 'testdashboard'}.easebuzz.in/transaction/v2.1/retrieve`;

	async open(order: NewOrder): Promise<Opened> {
		const signed = {
			key: this.setting('EASEBUZZ_KEY'),
			txnid: order.orderId,
			amount: Gateway.decimal(order.amountPaise),
			productinfo: Gateway.plain(order.note ?? '', 45) || 'Payment',
			firstname: Gateway.plain(order.name, 60) || 'Customer',
			email: this.required(order.email).replaceAll('|', '')
		};
		const hash = await Gateway.digest('SHA-512', [...Object.values(signed), ...Array<string>(10).fill(''), this.setting('EASEBUZZ_SALT')].join('|'));
		const answer = await this.call(`${this.payUrl}/payment/initiateLink`, { form: { ...signed, phone: order.phone, surl: order.returnUrl, furl: order.returnUrl, hash } });
		if (answer.status !== 1) throw this.failure(400);
		const url = `${this.payUrl}/pay/${encodeURIComponent(this.required(answer.data))}`;
		return { reference: order.orderId, launch: { kind: 'redirect', url, reopens: false }, expiresAt: order.expiresAt };
	}

	async read(order: OrderRef, nowMs: number): Promise<Reading> {
		const key = this.setting('EASEBUZZ_KEY');
		const hash = await Gateway.digest('SHA-512', [key, order.reference, this.setting('EASEBUZZ_SALT')].join('|'));
		const answer = await this.call(this.statusUrl, { form: { key, txnid: order.reference, hash } });
		const untouched = answer.status === false && /not found/i.test(String(answer.msg));
		if (answer.status !== true && !untouched) throw this.failure();
		const attempts = Gateway.list(answer.msg)
			.filter((found) => found.txnid === order.reference && found.status !== 'initiated')
			.map((found) => this.attempt(found));
		const paid = attempts.find((attempt) => attempt.status === 'SUCCESS');
		if (paid) return { status: 'PAID', amountPaise: paid.amountPaise, attempts };
		return { status: Gateway.lapsed(order, attempts, nowMs) ? 'CLOSED' : 'OPEN', amountPaise: 0, attempts };
	}

	async notice(rawBody: string): Promise<Notice | null> {
		const body = Gateway.parse(rawBody);
		const orderId = Gateway.text(body.txnid) ?? Gateway.text(Gateway.fields(body.data).txnid);
		return orderId ? { orderId, signed: false } : null;
	}

	private attempt(found: Fields): Attempt {
		const status = Easebuzz.outcomes[String(found.status).toLowerCase()] ?? 'PENDING';
		return {
			paymentId: this.required(found.easepayid),
			status,
			amountPaise: this.rupees(found.amount),
			method: Gateway.text(found.mode),
			message: status === 'SUCCESS' ? null : Gateway.text(found.error_Message),
			bankReference: found.bank_ref_num === 'NA' ? null : Gateway.text(found.bank_ref_num),
			paidAt: Gateway.clock(found.addedon, 'Z')
		};
	}
}
