import { createHash, createHmac } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { OpenPosts } from '../open-posts.js';
import { Easebuzz } from '../src/lib/server/gateways/easebuzz';
import { Gateway, GatewayError, type NewOrder } from '../src/lib/server/gateways/gateway';
import { Instamojo } from '../src/lib/server/gateways/instamojo';
import { Paytm } from '../src/lib/server/gateways/paytm';
import { PaytmChecksum } from '../src/lib/server/gateways/paytm-checksum';
import { PayU } from '../src/lib/server/gateways/payu';
import { PhonePe } from '../src/lib/server/gateways/phonepe';
import { Razorpay } from '../src/lib/server/gateways/razorpay';
import { GatewayRegistry } from '../src/lib/server/gateways/registry';
import { Stripe } from '../src/lib/server/gateways/stripe';

const now = 1_800_000_000_000;
const orderId = 'o_abcdefghijklmnopqrstuvwx';
const order: NewOrder = {
	orderId,
	amountPaise: 17010,
	customerId: 'c0123',
	phone: '9876543210',
	name: 'Asha | Rao',
	email: 'asha@example.com',
	note: 'Logo & card',
	createdAt: now,
	expiresAt: now + 1_800_000,
	returnUrl: `https://pay.example.com/api/return/${orderId}`,
	notifyUrl: 'https://pay.example.com/api/webhook/x',
	idempotencyKey: '3f1c2b1e-0c1d-4e5f-8a9b-0c1d2e3f4a5b'
};
const ref = { orderId, reference: orderId, expiresAt: order.expiresAt };
const late = order.expiresAt + Gateway.graceMs + 1;
const sha512 = (text: string) => createHash('sha512').update(text).digest('hex');
const hmac = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest('hex');

class Wire {
	calls: { url: string; method: string; headers: Headers; body: string }[] = [];
	constructor(private readonly answers: [match: string, answer: unknown, status?: number][]) {}
	form = (index = 0) => Object.fromEntries(new URLSearchParams(this.calls[index]!.body));
	json = (index = 0) => JSON.parse(this.calls[index]!.body);
	readonly fetcher: typeof fetch = async (input, init) => {
		const url = String(input);
		this.calls.push({ url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: String(init?.body ?? '') });
		const found = this.answers.find(([match]) => url.includes(match));
		return found ? Response.json(found[1], { status: found[2] ?? 200 }) : Response.json({}, { status: 404 });
	};
}

describe('Razorpay', () => {
	const settings = { RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: 'shh', RAZORPAY_WEBHOOK_SECRET: 'hook' };
	const make = (wire: Wire, extra = {}) => new Razorpay({ settings: { ...settings, ...extra }, mode: 'sandbox', fetcher: wire.fetcher });

	test('opens a payment link in paise with a unix expiry', async () => {
		const wire = new Wire([['/payment_links', { id: 'plink_1', short_url: 'https://rzp.io/i/x' }]]);
		expect(await make(wire).open(order)).toMatchObject({ reference: 'plink_1', launch: { kind: 'redirect', url: 'https://rzp.io/i/x' } });
		expect(wire.json()).toMatchObject({ amount: 17010, currency: 'INR', accept_partial: false, reference_id: orderId, expire_by: 1_800_001_800, callback_method: 'get', customer: { contact: '+919876543210' } });
		expect(wire.calls[0]!.headers.get('authorization')).toBe(`Basic ${btoa('rzp_test_1:shh')}`);
	});

	test('reads a paid link together with earlier failures', async () => {
		const wire = new Wire([
			['/payment_links/plink_1', { status: 'paid', reference_id: orderId, amount: 17010, amount_paid: 17010, order_id: 'order_1' }],
			['/orders/order_1/payments', { items: [
				{ id: 'pay_1', status: 'failed', amount: 17010, method: 'card', error_description: 'Declined', acquirer_data: { rrn: null }, created_at: 1_800_000_000 },
				{ id: 'pay_2', status: 'captured', amount: 17010, method: 'upi', error_description: null, acquirer_data: { rrn: '2675' }, created_at: 1_800_000_060 }
			] }]
		]);
		const reading = await make(wire).read({ ...ref, reference: 'plink_1' });
		expect(reading).toMatchObject({ status: 'PAID', amountPaise: 17010 });
		expect(reading.attempts.map(({ status, message, bankReference }) => ({ status, message, bankReference }))).toEqual([
			{ status: 'FAILED', message: 'Declined', bankReference: null },
			{ status: 'SUCCESS', message: null, bankReference: '2675' }
		]);
	});

	test('refuses a link that belongs to another order', async () => {
		const wire = new Wire([['/payment_links/', { status: 'paid', reference_id: 'o_other', amount: 1, amount_paid: 1 }]]);
		await expect(make(wire).read(ref)).rejects.toBeInstanceOf(GatewayError);
	});

	test('accepts signed webhooks, drops forged ones, and downgrades to a hint without a secret', async () => {
		const body = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_1', reference_id: orderId } } } });
		const signed = new Headers({ 'x-razorpay-signature': hmac('hook', body) });
		expect(await make(new Wire([])).notice(body, signed)).toEqual({ orderId, signed: true });
		expect(await make(new Wire([])).notice(`${body} `, signed)).toBeNull();
		expect(await make(new Wire([]), { RAZORPAY_WEBHOOK_SECRET: '' }).notice(body, new Headers())).toEqual({ orderId, signed: false });
	});
});

describe('Stripe', () => {
	const make = (wire: Wire) => new Stripe({ settings: { STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_WEBHOOK_SECRET: 'whsec' }, mode: 'sandbox', fetcher: wire.fetcher });

	test('opens a rupee checkout inside the 30 minute to 24 hour window', async () => {
		const wire = new Wire([['checkout/sessions', { id: 'cs_1', url: 'https://checkout.stripe.com/c/1' }]]);
		const opened = await make(wire).open(order);
		expect(opened.expiresAt).toBe(now + 1_860_000);
		expect(wire.form()).toMatchObject({ mode: 'payment', client_reference_id: orderId, 'line_items[0][price_data][currency]': 'inr', 'line_items[0][price_data][unit_amount]': '17010' });
		expect(wire.calls[0]!.headers.get('idempotency-key')).toBe(order.idempotencyKey);
		expect((await make(wire).open({ ...order, expiresAt: now + 2_592_000_000 })).expiresAt).toBe(now + 86_340_000);
	});

	test('treats only payment_status paid as paid', async () => {
		const session = { status: 'complete', payment_status: 'unpaid', client_reference_id: orderId, currency: 'inr', amount_total: 17010, payment_intent: { latest_charge: { id: 'ch_1', status: 'pending', amount: 17010, created: 1_800_000_000, payment_method_details: { type: 'upi' } } } };
		expect(await make(new Wire([['cs_1', session]])).read({ ...ref, reference: 'cs_1' })).toMatchObject({ status: 'OPEN', attempts: [{ status: 'PENDING', method: 'upi' }] });
		expect(await make(new Wire([['cs_1', { ...session, payment_status: 'paid' }]])).read({ ...ref, reference: 'cs_1' })).toMatchObject({ status: 'PAID', amountPaise: 17010 });
		await expect(make(new Wire([['cs_1', { ...session, currency: 'usd' }]])).read({ ...ref, reference: 'cs_1' })).rejects.toBeInstanceOf(GatewayError);
	});

	test('checks the webhook signature and its age', async () => {
		const body = JSON.stringify({ data: { object: { client_reference_id: orderId } } });
		const headers = new Headers({ 'stripe-signature': `t=1800000000,v1=${'0'.repeat(64)},v1=${hmac('whsec', `1800000000.${body}`)}` });
		expect(await make(new Wire([])).notice(body, headers, now)).toEqual({ orderId, signed: true });
		expect(await make(new Wire([])).notice(body, headers, now + 300_001)).toBeNull();
		expect(await make(new Wire([])).notice(body, new Headers(), now)).toBeNull();
	});
});

describe('PhonePe', () => {
	const settings = { PHONEPE_CLIENT_ID: 'c', PHONEPE_CLIENT_SECRET: 's', PHONEPE_CLIENT_VERSION: '1' };
	const token: [string, unknown] = ['/oauth/token', { access_token: 'tok', expires_at: Math.floor(Date.now() / 1000) + 3600 }];
	const make = (wire: Wire) => new PhonePe({ settings, mode: 'sandbox', fetcher: wire.fetcher });

	test('fetches one token for several requests and caps expiry at an hour', async () => {
		const wire = new Wire([token, ['/checkout/v2/pay', { redirectUrl: 'https://mercury-uat.phonepe.com/x' }]]);
		const gateway = make(wire);
		await Promise.all([gateway.open(order), gateway.open({ ...order, expiresAt: now + 86_400_000 })]);
		expect(wire.calls.filter((call) => call.url.includes('oauth'))).toHaveLength(1);
		expect(wire.json(1)).toMatchObject({ merchantOrderId: orderId, amount: 17010, expireAfter: 1800, paymentFlow: { type: 'PG_CHECKOUT' } });
		expect(wire.json(2).expireAfter).toBe(3600);
		expect(wire.calls[1]!.headers.get('authorization')).toBe('O-Bearer tok');
	});

	test('maps completed and failed orders', async () => {
		const detail = { transactionId: 'T1', paymentMode: 'UPI_INTENT', amount: 17010, timestamp: now, rail: { type: 'UPI', utr: '4060' } };
		expect(await make(new Wire([token, ['/status', { state: 'COMPLETED', amount: 17010, paymentDetails: [{ ...detail, state: 'COMPLETED' }] }]])).read(ref, now)).toMatchObject({ status: 'PAID', amountPaise: 17010, attempts: [{ bankReference: '4060', method: 'upi_intent' }] });
		const failed = new Wire([token, ['/status', { orderId: 'OMO1', state: 'FAILED', amount: 17010, detailedErrorCode: 'ZM', paymentDetails: [] }]]);
		expect(await make(failed).read(ref, now)).toMatchObject({ status: 'OPEN', attempts: [{ paymentId: 'OMO1', status: 'FAILED', message: 'zm' }] });
		expect(await make(failed).read(ref, late)).toMatchObject({ status: 'CLOSED' });
	});
});

describe('PayU', () => {
	const make = (wire: Wire) => new PayU({ settings: { PAYU_KEY: 'key', PAYU_SALT: 'salt' }, mode: 'sandbox', fetcher: wire.fetcher });
	const txnid = orderId.slice(2);

	test('signs exactly the fields it posts, with no pipe smuggled in by the payer', async () => {
		const { launch, reference } = await make(new Wire([])).open(order);
		if (launch.kind !== 'form') throw new Error('expected a form');
		expect(reference).toBe(txnid);
		expect(launch.action).toBe('https://test.payu.in/_payment');
		expect(launch.fields).toMatchObject({ amount: '170.10', firstname: 'Asha Rao', productinfo: 'Logo card' });
		expect(launch.fields.hash).toBe(sha512(`key|${txnid}|170.10|Logo card|Asha Rao|asha@example.com|||||||||||salt`));
		expect(JSON.stringify(launch)).not.toContain('"salt"');
	});

	test('reads paid, authorised-only, untouched and lapsed transactions', async () => {
		const row = { mihpayid: '403', status: 'success', unmappedstatus: 'captured', amt: '170.10', mode: 'UPI', bank_ref_num: '55', addedon: '2026-12-31 10:00:00' };
		const read = (answer: unknown, at = now) => make(new Wire([['postservice', { transaction_details: { [txnid]: answer } }]])).read({ ...ref, reference: txnid }, at);
		expect(await read(row)).toMatchObject({ status: 'PAID', amountPaise: 17010, attempts: [{ bankReference: '55', paidAt: '2026-12-31T10:00:00+05:30' }] });
		expect(await read({ ...row, unmappedstatus: 'auth' })).toMatchObject({ status: 'OPEN', attempts: [{ status: 'PENDING' }] });
		expect(await read({ mihpayid: 'Not Found', status: 'Not Found' })).toEqual({ status: 'OPEN', amountPaise: 0, attempts: [] });
		expect(await read({ mihpayid: 'Not Found', status: 'Not Found' }, late)).toMatchObject({ status: 'CLOSED' });
	});

	test('a rejected request is an error, not an unpaid order', async () => {
		await expect(make(new Wire([['postservice', { status: 0, msg: 'Invalid Hash.' }]])).read(ref, now)).rejects.toBeInstanceOf(GatewayError);
	});
});

describe('Easebuzz', () => {
	const make = (wire: Wire) => new Easebuzz({ settings: { EASEBUZZ_KEY: 'key', EASEBUZZ_SALT: 'salt' }, mode: 'sandbox', fetcher: wire.fetcher });

	test('signs the request and opens the hosted page', async () => {
		const wire = new Wire([['initiateLink', { status: 1, data: 'acc/1' }]]);
		expect((await make(wire).open(order)).launch).toMatchObject({ kind: 'redirect', url: 'https://testpay.easebuzz.in/pay/acc%2F1' });
		expect(wire.form().hash).toBe(sha512(`key|${orderId}|170.10|Logo card|Asha Rao|asha@example.com|||||||||||salt`));
	});

	test('a refused request can be retried with a new order', async () => {
		await expect(make(new Wire([['initiateLink', { status: 0, data: 'Parameter validation failed' }]])).open(order)).rejects.toMatchObject({ refused: true });
	});

	test('tells an untouched order from a refused question', async () => {
		expect(await make(new Wire([['retrieve', { status: false, msg: 'Transaction not found.' }]])).read(ref, now)).toEqual({ status: 'OPEN', amountPaise: 0, attempts: [] });
		await expect(make(new Wire([['retrieve', { status: false, error_desc: 'hash validation failed' }]])).read(ref, now)).rejects.toBeInstanceOf(GatewayError);
	});

	test('reads outcomes for this order only', async () => {
		const row = { txnid: orderId, easepayid: 'E1', status: 'success', amount: '170.10', mode: 'UPI', bank_ref_num: 'NA', addedon: '2026-12-31 10:00:00' };
		const wire = new Wire([['retrieve', { status: true, msg: [{ ...row, txnid: 'o_other' }, row] }]]);
		expect(await make(wire).read(ref, now)).toMatchObject({ status: 'PAID', amountPaise: 17010, attempts: [{ paymentId: 'E1', bankReference: null }] });
		expect(wire.form().hash).toBe(sha512(`key|${orderId}|salt`));
		expect(await make(new Wire([['retrieve', { status: true, msg: [{ ...row, status: 'userCancelled' }] }]])).read(ref, now)).toMatchObject({ status: 'OPEN', attempts: [{ status: 'FAILED' }] });
	});
});

describe('Paytm', () => {
	const make = (wire: Wire) => new Paytm({ settings: { PAYTM_MID: 'MID', PAYTM_MERCHANT_KEY: 'abcdefghijklmnop' }, mode: 'sandbox', fetcher: wire.fetcher });

	test('produces the same signature as the official Paytm library', async () => {
		expect(await new PaytmChecksum('abcdefghijklmnop').sign('{"mid":"DEMO","orderId":"o_1"}', 'AbC1')).toBe(
			'TVP8MXE2Z3nKLAOz4Qbogv9UTpC3XrzO10BZn4UrWqpdDUS6Oj7GybxN4Xrvjmpi+Yq8z4pu06cVdyHrSvHG3TGknbWSFVmuwaoX93UHWLQ='
		);
	});

	test('opens the hosted page with the transaction token', async () => {
		const wire = new Wire([['initiateTransaction', { body: { resultInfo: { resultStatus: 'S' }, txnToken: 'tok' } }]]);
		const opened = await make(wire).open(order);
		expect(opened.launch).toMatchObject({ kind: 'form', fields: { mid: 'MID', orderId, txnToken: 'tok' } });
		expect(opened.expiresAt).toBe(now + 900_000);
		expect(wire.json().body).toMatchObject({ websiteName: 'WEBSTAGING', txnAmount: { value: '170.10', currency: 'INR' } });
	});

	test('tells paid, never started and broken apart', async () => {
		const read = (body: unknown) => make(new Wire([['/v3/order/status', { body }]])).read(ref, now);
		expect(await read({ resultInfo: { resultStatus: 'TXN_SUCCESS', resultCode: '01' }, txnId: 'T1', txnAmount: '170.10', bankTxnId: '77', paymentMode: 'UPI', txnDate: '2026-12-31 10:00:00.0' })).toMatchObject({ status: 'PAID', amountPaise: 17010, attempts: [{ bankReference: '77' }] });
		expect(await read({ resultInfo: { resultStatus: 'TXN_FAILURE', resultCode: '334' } })).toEqual({ status: 'OPEN', amountPaise: 0, attempts: [] });
		await expect(read({ resultInfo: { resultStatus: 'TXN_FAILURE', resultCode: '501' } })).rejects.toBeInstanceOf(GatewayError);
	});
});

describe('Instamojo', () => {
	const token: [string, unknown] = ['/oauth2/token/', { access_token: 'tok', expires_in: 36000 }];
	const make = (wire: Wire) => new Instamojo({ settings: { INSTAMOJO_CLIENT_ID: 'c', INSTAMOJO_CLIENT_SECRET: 's' }, mode: 'production', fetcher: wire.fetcher });

	test('creates a request whose webhook names the order', async () => {
		const wire = new Wire([token, ['/v2/payment_requests/', { id: 'req1', longurl: 'https://www.instamojo.com/@x/req1' }]]);
		expect(await make(wire).open(order)).toMatchObject({ reference: 'req1', launch: { kind: 'redirect' } });
		expect(wire.form(1)).toMatchObject({ amount: '170.10', allow_repeated_payments: 'false', webhook: `${order.notifyUrl}?order=${orderId}` });
	});

	test('reads a completed request and never follows a foreign payment address', async () => {
		const wire = new Wire([
			token,
			['/v2/payment_requests/req1', { status: 'Completed', amount: '170.10', payments: ['https://api.instamojo.com/v2/payments/MOJO1/', 'https://evil.example/v2/payments/x/'] }],
			['/v2/payments/MOJO1', { id: 'MOJO1', status: true, amount: '170.10', instrument_type: 'UPI', failure: null, created_at: '2026-12-31T04:30:00Z' }]
		]);
		expect(await make(wire).read({ ...ref, reference: 'req1' })).toMatchObject({ status: 'PAID', amountPaise: 17010, attempts: [{ paymentId: 'MOJO1', status: 'SUCCESS' }] });
		expect(wire.calls.some((call) => call.url.includes('evil'))).toBe(false);
	});
});

describe('GatewayRegistry', () => {
	const razorpay = { RAZORPAY_KEY_ID: 'rzp_live_1', RAZORPAY_KEY_SECRET: 's' };

	test('every known gateway is listed under its own id', () => {
		for (const [id, Known] of Object.entries(GatewayRegistry.known)) expect(new Known({ settings: { PAYTM_MERCHANT_KEY: 'abcdefghijklmnop', CASHFREE_CLIENT_SECRET: 's' }, mode: 'sandbox' }).id).toBe(id);
	});

	test('uses the chosen gateway and keeps the others for older orders', () => {
		const registry = GatewayRegistry.connect({ GATEWAY: 'stripe', GATEWAY_MODE: 'production', STRIPE_SECRET_KEY: 'sk_live_1', ...razorpay });
		expect(registry.active.id).toBe('stripe');
		expect(registry.get('razorpay').label).toBe('Razorpay');
		expect(() => registry.get('payu')).toThrow(GatewayError);
	});

	test('names what is missing or wrong instead of guessing', () => {
		expect(() => GatewayRegistry.connect({ GATEWAY_MODE: 'sandbox' })).toThrow('GATEWAY must be one of');
		expect(() => GatewayRegistry.connect({ GATEWAY: 'constructor', GATEWAY_MODE: 'sandbox' })).toThrow('GATEWAY must be one of');
		expect(() => GatewayRegistry.connect({ GATEWAY: 'phonepe', GATEWAY_MODE: 'sandbox' })).toThrow('PHONEPE_CLIENT_ID, PHONEPE_CLIENT_SECRET, PHONEPE_CLIENT_VERSION');
		expect(() => GatewayRegistry.connect({ GATEWAY: 'razorpay', ...razorpay })).toThrow('GATEWAY_MODE');
		expect(() => GatewayRegistry.connect({ GATEWAY: 'razorpay', GATEWAY_MODE: 'production', ...razorpay, RAZORPAY_KEY_ID: 'rzp_test_1' })).toThrow('test credentials');
	});
});

describe('OpenPosts', () => {
	const form = (path: string) => new Request(`https://pay.example.com${path}`, { method: 'POST', body: 'txnid=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } });

	test('lets gateway posts through and leaves admin form protection alone', async () => {
		const admitted = OpenPosts.admit(form('/api/webhook/payu'));
		expect(admitted.headers.get('content-type')).toBe('application/octet-stream');
		expect(await admitted.text()).toBe('txnid=1');
		expect(OpenPosts.admit(form('/admin')).headers.get('content-type')).toBe('application/x-www-form-urlencoded');
		expect(OpenPosts.admit(form('/admin?x=/api/return/1')).headers.get('content-type')).toBe('application/x-www-form-urlencoded');
	});
});
