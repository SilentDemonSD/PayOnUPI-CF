import { beforeEach, describe, expect, test } from 'vitest';
import { Cashfree } from '../src/lib/server/gateways/cashfree';
import { GatewayError, type NewOrder } from '../src/lib/server/gateways/gateway';
import { FakeCashfree } from './fakes';

const settings = { CASHFREE_CLIENT_ID: 'TESTID', CASHFREE_CLIENT_SECRET: 'cfsk_ma_test_topsecret' };
const order: NewOrder = {
	orderId: 'o_abc',
	amountPaise: 250000,
	customerId: 'c0123456789',
	phone: '9876543210',
	name: 'Asha',
	email: null,
	note: 'Logo',
	createdAt: Date.UTC(2026, 11, 31),
	expiresAt: Date.UTC(2027, 0, 1),
	returnUrl: 'https://pay.example.com/api/return/o_abc',
	notifyUrl: 'https://pay.example.com/api/webhook/cashfree',
	idempotencyKey: '3f1c2b1e-0c1d-4e5f-8a9b-0c1d2e3f4a5b'
};
const ref = { orderId: 'o_1', reference: 'o_1', expiresAt: 0 };
let fake: FakeCashfree;
let gateway: Cashfree;

beforeEach(() => {
	fake = new FakeCashfree();
	gateway = new Cashfree({ settings, mode: 'sandbox', timeoutMs: 50, fetcher: fake.fetcher });
});

describe('Cashfree', () => {
	test('creates an order with a versioned, idempotent, rupee-denominated request', async () => {
		expect(await gateway.open(order)).toEqual({ reference: 'o_abc', launch: { kind: 'cashfree', session: 'session_o_abc', mode: 'sandbox', reopens: true }, expiresAt: order.expiresAt });
		const call = fake.calls[0]!;
		expect(call.url).toBe('https://sandbox.cashfree.com/pg/orders');
		expect(call.method).toBe('POST');
		expect(call.headers['x-api-version']).toBe('2026-01-01');
		expect(call.headers['x-client-id']).toBe('TESTID');
		expect(call.headers['x-idempotency-key']).toBe(order.idempotencyKey);
		expect(call.body).toMatchObject({
			order_id: 'o_abc',
			order_amount: 2500,
			order_currency: 'INR',
			order_note: 'Logo',
			order_expiry_time: '2027-01-01T00:00:00.000Z',
			customer_details: { customer_id: 'c0123456789', customer_phone: '9876543210', customer_name: 'Asha' },
			order_meta: { return_url: order.returnUrl, notify_url: order.notifyUrl }
		});
		expect(call.body.customer_details).not.toHaveProperty('customer_email');
	});

	test('targets production when configured', () => {
		expect(new Cashfree({ settings, mode: 'production', fetcher: fake.fetcher }).baseUrl).toBe('https://api.cashfree.com/pg');
	});

	test('reads status, decimal amount and payment attempts', async () => {
		fake.order('PAID', 17010);
		fake.payments([
			{ cf_payment_id: 9001, payment_status: 'USER_DROPPED', payment_amount: 170.1, payment_group: 'upi', payment_message: 'Closed', bank_reference: null, payment_time: '2026-12-02T10:00:00+05:30' },
			{ cf_payment_id: 9002, payment_status: 'NOT_ATTEMPTED', payment_amount: 170.1 }
		]);
		expect(await gateway.read(ref)).toEqual({
			status: 'PAID',
			amountPaise: 17010,
			attempts: [{ paymentId: '9001', status: 'FAILED', amountPaise: 17010, method: 'upi', message: 'Closed', bankReference: null, paidAt: '2026-12-02T10:00:00+05:30' }]
		});
		expect(fake.calls.map((call) => call.url).sort()).toEqual(['https://sandbox.cashfree.com/pg/orders/o_1', 'https://sandbox.cashfree.com/pg/orders/o_1/payments']);
	});

	test('raises GatewayError carrying the upstream status', async () => {
		fake.respond(429, {});
		await expect(gateway.open(order)).rejects.toMatchObject({ status: 429, refused: false });
		fake.respond(409, {});
		await expect(gateway.open(order)).rejects.toMatchObject({ status: 409, refused: true });
	});

	test('rejects responses missing required fields or with unknown status', async () => {
		fake.order('WHATEVER', 100);
		await expect(gateway.read(ref)).rejects.toBeInstanceOf(GatewayError);
		fake.order('ACTIVE', 100);
		fake.payments({ not: 'a list' } as never);
		await expect(gateway.read(ref)).rejects.toBeInstanceOf(GatewayError);
		fake.respond(200, { order_id: 'o_abc' });
		await expect(gateway.open(order)).rejects.toBeInstanceOf(GatewayError);
	});

	test('terminates an order so it can no longer be paid', async () => {
		await gateway.cancel(ref);
		expect(fake.calls[0]).toMatchObject({ method: 'PATCH', url: 'https://sandbox.cashfree.com/pg/orders/o_1', body: { order_status: 'TERMINATED' } });
	});

	test('times out instead of hanging', async () => {
		fake.hang();
		await expect(gateway.open(order)).rejects.toMatchObject({ status: 504 });
	});

	test('never leaks the secret into error text', async () => {
		fake.respond(401, { message: 'authentication Failed' });
		const error = await gateway.open(order).catch((caught) => caught);
		expect(`${error.message} ${error.stack}`).not.toContain(settings.CASHFREE_CLIENT_SECRET);
	});

	test('refuses order ids that would alter the request path', async () => {
		await expect(gateway.read({ ...ref, reference: '../payouts' })).rejects.toBeInstanceOf(GatewayError);
		expect(fake.calls).toHaveLength(0);
	});
});
