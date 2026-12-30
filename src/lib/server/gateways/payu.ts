import { Gateway, type Attempt, type AttemptStatus, type Fields, type NewOrder, type Notice, type Opened, type OrderRef, type Reading } from './gateway';

export class PayU extends Gateway {
	static readonly settings = ['PAYU_KEY', 'PAYU_SALT'];
	private static readonly outcomes: Record<string, AttemptStatus> = { success: 'SUCCESS', failure: 'FAILED', failed: 'FAILED', pending: 'PENDING' };

	readonly id = 'payu';
	readonly label = 'PayU';
	override readonly needsEmail = true;
	private readonly payUrl = this.mode === 'production' ? 'https://secure.payu.in/_payment' : 'https://test.payu.in/_payment';
	private readonly verifyUrl = `https://${this.mode === 'production' ? 'info' : 'test'}.payu.in/merchant/postservice.php?form=2`;

	async open(order: NewOrder): Promise<Opened> {
		const reference = order.orderId.replace('o_', '');
		const signed = [this.setting('PAYU_KEY'), reference, Gateway.decimal(order.amountPaise), Gateway.plain(order.note ?? '', 100) || 'Payment', Gateway.plain(order.name, 60) || 'Customer', this.required(order.email).replaceAll('|', '')];
		const hash = await Gateway.digest('SHA-512', [...signed, '', '', '', '', '', '', '', '', '', '', this.setting('PAYU_SALT')].join('|'));
		const [key, txnid, amount, productinfo, firstname, email] = signed as [string, string, string, string, string, string];
		const fields = { key, txnid, amount, productinfo, firstname, email, phone: order.phone, surl: order.returnUrl, furl: order.returnUrl, hash };
		return { reference, launch: { kind: 'form', action: this.payUrl, fields, reopens: false }, expiresAt: order.expiresAt };
	}

	async read(order: OrderRef, nowMs: number): Promise<Reading> {
		const command = 'verify_payment';
		const hash = await Gateway.digest('SHA-512', [this.setting('PAYU_KEY'), command, order.reference, this.setting('PAYU_SALT')].join('|'));
		const answer = await this.call(this.verifyUrl, { form: { key: this.setting('PAYU_KEY'), command, var1: order.reference, hash } });
		const found = Gateway.fields(Gateway.fields(answer.transaction_details)[order.reference]);
		if (typeof found.status !== 'string') throw this.failure();
		const attempts = found.status === 'Not Found' ? [] : [this.attempt(found)];
		const paid = attempts.find((attempt) => attempt.status === 'SUCCESS');
		if (paid) return { status: 'PAID', amountPaise: paid.amountPaise, attempts };
		return { status: Gateway.lapsed(order, attempts, nowMs) ? 'CLOSED' : 'OPEN', amountPaise: 0, attempts };
	}

	async notice(rawBody: string): Promise<Notice | null> {
		const reference = Gateway.text(Gateway.parse(rawBody).txnid);
		return reference ? { orderId: `o_${reference}`, signed: false } : null;
	}

	private attempt(found: Fields): Attempt {
		const onlyAuthorised = found.unmappedstatus === 'auth';
		const status = onlyAuthorised ? 'PENDING' : (PayU.outcomes[String(found.status).toLowerCase()] ?? 'PENDING');
		return {
			paymentId: this.required(found.mihpayid),
			status,
			amountPaise: this.rupees(found.amt ?? found.transaction_amount),
			method: Gateway.text(found.mode),
			message: status === 'SUCCESS' ? null : Gateway.text(found.error_Message),
			bankReference: Gateway.text(found.bank_ref_num),
			paidAt: Gateway.clock(found.addedon, '+05:30')
		};
	}
}
