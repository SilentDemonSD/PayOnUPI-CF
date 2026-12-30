import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { Cashfree } from '../src/lib/server/gateways/cashfree';
import { GatewayError, type NewOrder, type Reading } from '../src/lib/server/gateways/gateway';
import { PayU } from '../src/lib/server/gateways/payu';
import { GatewayRegistry } from '../src/lib/server/gateways/registry';
import { OrderInput } from '../src/lib/server/input';
import { PaymentLedger, type LinkRow } from '../src/lib/server/ledger';
import { PaymentService, Rejected } from '../src/lib/server/payments';
import { LinkSigner, Signer } from '../src/lib/server/signing';
import { TurnstileVerifier } from '../src/lib/server/turnstile';
import { freshDb } from './d1';
import { FakeCashfree } from './fakes';

const secret = 'cfsk_ma_test_example_secret';
const maxPaise = 10_000_000;
const now = 1_800_000_000_000;
const randomKey = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));

let harness: Awaited<ReturnType<typeof freshDb>>;
let ledger: PaymentLedger;
let links: LinkSigner;
let fake: FakeCashfree;
let humans: boolean;
let service: PaymentService;

const input = (patch: Record<string, unknown> = {}) =>
	OrderInput.parse({ amount: '2500', name: 'Asha', phone: '9876543210', turnstileToken: 't', idempotencyKey: crypto.randomUUID(), ...patch }, maxPaise);

async function makeLink(patch: Partial<LinkRow> = {}): Promise<{ row: LinkRow; token: string }> {
	const row: LinkRow = { id: crypto.randomUUID(), amountPaise: 250000, note: 'Logo', expiresAt: now + 3_600_000, singleUse: true, usedOrderId: null, revoked: false, createdAt: now, ...patch };
	await ledger.createLink(row);
	return { row, token: await links.issue({ id: row.id, amountPaise: row.amountPaise, note: row.note, expiresAt: row.expiresAt }) };
}

async function signedWebhook(orderId: string, at = now): Promise<{ body: string; timestamp: string; signature: string }> {
	const body = JSON.stringify({ data: { order: { order_id: orderId } }, type: 'PAYMENT_SUCCESS_WEBHOOK' });
	const timestamp = String(at);
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const tag = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(timestamp + body)));
	return { body, timestamp, signature: btoa(String.fromCharCode(...tag)) };
}

const signedHeaders = (timestamp: string, signature: string) => new Headers({ 'x-webhook-timestamp': timestamp, 'x-webhook-signature': signature });

const success = { cf_payment_id: 'p_ok', payment_status: 'SUCCESS', payment_amount: 2500, payment_group: 'upi', payment_message: null, bank_reference: 'UTR123', payment_time: '2026-12-02T10:05:00+05:30' };
const failed = { cf_payment_id: 'p_bad', payment_status: 'FAILED', payment_amount: 2500, payment_group: 'upi', payment_message: 'Bank declined', bank_reference: null, payment_time: '2026-12-02T10:00:00+05:30' };
const pending = { cf_payment_id: 'p_wait', payment_status: 'PENDING', payment_amount: 2500, payment_group: 'upi', payment_message: null, bank_reference: null, payment_time: '2026-12-02T10:06:00+05:30' };

beforeAll(async () => {
	harness = await freshDb();
	ledger = new PaymentLedger(harness.db);
	links = new LinkSigner(await Signer.fromBase64(randomKey(64), 'SHA-512'));
});
beforeEach(async () => {
	await harness.reset();
	fake = new FakeCashfree();
	humans = true;
	service = new PaymentService({
		gateways: GatewayRegistry.of(new Cashfree({ settings: { CASHFREE_CLIENT_ID: 'TESTID', CASHFREE_CLIENT_SECRET: secret }, mode: 'sandbox', timeoutMs: 50, fetcher: fake.fetcher })),
		ledger,
		links,
		turnstile: new TurnstileVerifier('s', async () => Response.json({ success: humans })),
		maxPaise,
		origin: 'https://pay.example.com'
	});
});
afterAll(() => harness.dispose());

describe('PaymentService.start', () => {
	test('creates one Cashfree order and stores it as pending', async () => {
		const started = await service.start(input(), '1.1.1.1', now);
		expect(started.orderId).toMatch(/^o_[a-z2-7]{24}$/);
		expect(started.amountPaise).toBe(250000);
		expect(fake.createCalls).toBe(1);
		const call = fake.calls[0]!;
		expect(call.body.order_meta).toEqual({ return_url: `https://pay.example.com/api/return/${started.orderId}`, notify_url: 'https://pay.example.com/api/webhook/cashfree' });
		expect(call.body.customer_details.customer_id).toMatch(/^c[0-9a-f]{24}$/);
		expect(call.body.order_expiry_time).toBe(new Date(now + 1_800_000).toISOString());
		expect(await ledger.getOrder(started.orderId)).toMatchObject({ state: 'PENDING', amountPaise: 250000, payerName: 'Asha', gateway: 'cashfree', reference: started.orderId, launch: started.launch });
	});

	test('a repeated submission returns the same order without a second Cashfree call', async () => {
		const submission = input();
		const first = await service.start(submission, null, now);
		humans = false;
		expect(await service.start(submission, null, now + 1)).toEqual(first);
		expect(fake.createCalls).toBe(1);
	});

	test('two simultaneous identical submissions never yield two stored orders', async () => {
		const submission = input();
		const results = await Promise.allSettled([service.start(submission, null, now), service.start(submission, null, now)]);
		expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
		expect(await ledger.listOrders({ limit: 10 })).toHaveLength(1);
	});

	test('refuses a submission that fails the bot check, before touching Cashfree', async () => {
		humans = false;
		await expect(service.start(input(), null, now)).rejects.toBeInstanceOf(Rejected);
		expect(fake.createCalls).toBe(0);
	});

	test('leaves no order behind when Cashfree refuses or times out', async () => {
		fake.createFails(429);
		await expect(service.start(input(), null, now)).rejects.toBeInstanceOf(GatewayError);
		fake.createWorks();
		fake.hang();
		await expect(service.start(input(), null, now)).rejects.toBeInstanceOf(GatewayError);
		expect(await ledger.listOrders({ limit: 10 })).toHaveLength(0);
	});

	test('a link fixes amount and note regardless of what the payer sends', async () => {
		const { token, row } = await makeLink();
		const started = await service.start(input({ linkToken: token, amount: '1', note: 'cheaper please' }), null, now);
		expect(started.amountPaise).toBe(250000);
		expect(fake.calls[0]!.body.order_amount).toBe(2500);
		expect(await ledger.getOrder(started.orderId)).toMatchObject({ linkId: row.id, note: 'Logo', amountPaise: 250000 });
	});

	test('a single-use link maps to exactly one order however often it is submitted', async () => {
		const { token } = await makeLink();
		const first = await service.start(input({ linkToken: token }), null, now);
		const second = await service.start(input({ linkToken: token }), null, now + 5);
		expect(second).toEqual(first);
		expect(fake.createCalls).toBe(1);
	});

	test('a multi-use link creates a fresh order each time', async () => {
		const { token } = await makeLink({ singleUse: false });
		const first = await service.start(input({ linkToken: token }), null, now);
		const second = await service.start(input({ linkToken: token }), null, now);
		expect(second.orderId).not.toBe(first.orderId);
	});

	test('a Cashfree failure does not burn a single-use link', async () => {
		const { token, row } = await makeLink();
		fake.createFails(500);
		await expect(service.start(input({ linkToken: token }), null, now)).rejects.toBeInstanceOf(GatewayError);
		expect((await ledger.getLink(row.id))!.usedOrderId).toBeNull();
		fake.createWorks();
		await expect(service.start(input({ linkToken: token }), null, now)).resolves.toMatchObject({ amountPaise: 250000 });
	});

	test('a link whose claim was orphaned by a crashed request becomes payable again after a minute', async () => {
		const { token, row } = await makeLink();
		await ledger.claimLink(row.id, 'o_ghost', now);
		await expect(service.start(input({ linkToken: token }), null, now + 10_000)).rejects.toBeInstanceOf(Rejected);
		await expect(service.start(input({ linkToken: token }), null, now + 61_000)).resolves.toMatchObject({ amountPaise: 250000 });
	});

	test('refuses revoked, expired, unknown, tampered and already-paid links', async () => {
		const revoked = await makeLink();
		await ledger.revokeLink(revoked.row.id);
		await expect(service.start(input({ linkToken: revoked.token }), null, now)).rejects.toBeInstanceOf(Rejected);

		const expired = await makeLink({ expiresAt: now - 1 });
		await expect(service.start(input({ linkToken: expired.token }), null, now)).rejects.toBeInstanceOf(Rejected);

		const unknown = await links.issue({ id: 'never-stored', amountPaise: 100, note: null, expiresAt: now + 1000 });
		await expect(service.start(input({ linkToken: unknown }), null, now)).rejects.toBeInstanceOf(Rejected);

		const genuine = await makeLink();
		await expect(service.start(input({ linkToken: `${genuine.token}x` }), null, now)).rejects.toBeInstanceOf(Rejected);

		const cheaper = await links.issue({ id: genuine.row.id, amountPaise: 100, note: null, expiresAt: now + 1000 });
		await expect(service.start(input({ linkToken: cheaper }), null, now)).rejects.toBeInstanceOf(Rejected);

		const paid = await makeLink();
		const order = await service.start(input({ linkToken: paid.token }), null, now);
		fake.order('PAID');
		fake.payments([success]);
		await service.refresh(order.orderId, now);
		await expect(service.start(input({ linkToken: paid.token }), null, now)).rejects.toBeInstanceOf(Rejected);
		expect(fake.createCalls).toBe(1);
	});
});

describe('PaymentService.invoice', () => {
	test('gives the paid order as an invoice without phone or email', async () => {
		const order = await service.start(input({ note: 'Logo design', email: 'asha@example.com' }), null, now);
		fake.order('PAID');
		fake.payments([success]);
		await service.refresh(order.orderId, now);
		const invoice = await service.invoice(order.orderId);
		expect(invoice).toEqual({ processor: 'Cashfree Payments', orderId: order.orderId, amountPaise: 250000, payerName: 'Asha', note: 'Logo design', method: 'upi', reference: 'UTR123', paidAt: success.payment_time });
		expect(JSON.stringify(invoice)).not.toMatch(/9876543210|asha@example/);
	});

	test('gives nothing for an unpaid, unknown or malformed order', async () => {
		const order = await service.start(input(), null, now);
		expect(await service.invoice(order.orderId)).toBeNull();
		expect(await service.invoice('o_aaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
		expect(await service.invoice("o_' OR 1=1")).toBeNull();
	});
});

describe('PaymentService.refresh', () => {
	test('marks paid only when Cashfree says PAID for the stored amount', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID');
		fake.payments([failed, success]);
		expect(await service.refresh(order.orderId, now)).toEqual({ orderId: order.orderId, state: 'PAID', amountPaise: 250000, reason: null, reference: 'UTR123', paidAt: success.payment_time });
	});

	test('flags a paid order whose amount differs instead of marking it paid', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID', 100);
		fake.payments([{ ...success, payment_amount: 1 }]);
		expect((await service.refresh(order.orderId, now))!.state).toBe('MISMATCH');
		expect((await ledger.totals()).paidPaise).toBe(0);
	});

	test('reports the failure reason while the order can still be retried', async () => {
		const order = await service.start(input(), null, now);
		fake.payments([failed]);
		expect(await service.refresh(order.orderId, now)).toMatchObject({ state: 'FAILED', reason: 'Bank declined', reference: null });
	});

	test('stays pending while any attempt is in flight or none was made', async () => {
		const order = await service.start(input(), null, now);
		expect((await service.refresh(order.orderId, now))!.state).toBe('PENDING');
		fake.payments([failed, pending]);
		expect((await service.refresh(order.orderId, now))!.state).toBe('PENDING');
	});

	test('reports expiry', async () => {
		const order = await service.start(input(), null, now);
		fake.order('EXPIRED');
		expect((await service.refresh(order.orderId, now))!.state).toBe('EXPIRED');
	});

	test('a paid order is served from the ledger without asking Cashfree again', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID');
		fake.payments([success]);
		await service.refresh(order.orderId, now);
		const calls = fake.getCalls;
		fake.order('ACTIVE');
		fake.payments([]);
		expect(await service.refresh(order.orderId, now)).toMatchObject({ state: 'PAID', reference: 'UTR123' });
		expect(fake.getCalls).toBe(calls);
	});

	test('a throttled check within three seconds of the last one answers from the ledger', async () => {
		const order = await service.start(input(), null, now);
		fake.payments([failed]);
		await service.refresh(order.orderId, now + 10_000);
		const calls = fake.getCalls;
		expect(await service.refresh(order.orderId, now + 11_000, true)).toMatchObject({ state: 'FAILED', reason: 'Bank declined' });
		expect(fake.getCalls).toBe(calls);
		await service.refresh(order.orderId, now + 11_000);
		expect(fake.getCalls).toBe(calls + 2);
		await service.refresh(order.orderId, now + 14_001, true);
		expect(fake.getCalls).toBe(calls + 4);
	});

	test('a burst of public checks reaches Cashfree only once', async () => {
		const order = await service.start(input(), null, now);
		await Promise.all(Array.from({ length: 6 }, () => service.refresh(order.orderId, now + 10_000, true)));
		expect(fake.getCalls).toBe(2);
	});

	test('public checks of an expired order answer from the ledger', async () => {
		const order = await service.start(input(), null, now);
		fake.order('EXPIRED');
		await service.refresh(order.orderId, now + 10_000);
		const calls = fake.getCalls;
		expect(await service.refresh(order.orderId, now + 60_000, true)).toMatchObject({ state: 'EXPIRED' });
		expect(fake.getCalls).toBe(calls);
	});

	test('reopening a used link repeatedly does not hammer Cashfree', async () => {
		const { token } = await makeLink();
		await service.start(input({ amount: undefined, linkToken: token }), null, now);
		await service.describeLink(token, now + 10_000);
		const calls = fake.getCalls;
		await service.describeLink(token, now + 10_500);
		await service.describeLink(token, now + 11_000);
		expect(fake.getCalls).toBe(calls);
	});

	test('unknown and malformed order ids return null without calling Cashfree', async () => {
		expect(await service.refresh('unknown', now)).toBeNull();
		expect(await service.refresh('../payouts', now)).toBeNull();
		expect(fake.getCalls).toBe(0);
	});

	test('a Cashfree outage surfaces as an error and changes nothing', async () => {
		const order = await service.start(input(), null, now);
		fake.respond(500, {});
		await expect(service.refresh(order.orderId, now)).rejects.toBeInstanceOf(GatewayError);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PENDING');
	});
});

describe('PaymentService.handleWebhook', () => {
	test('a genuine webhook triggers a re-fetch that marks the order paid', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID');
		fake.payments([success]);
		const hook = await signedWebhook(order.orderId);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PAID');
	});

	test('a webhook claiming success cannot mark an unpaid order paid', async () => {
		const order = await service.start(input(), null, now);
		const hook = await signedWebhook(order.orderId);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PENDING');
	});

	test('forged, stale and unknown-order webhooks do nothing', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID');
		fake.payments([success]);
		const hook = await signedWebhook(order.orderId);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, 'AAAA'), null, now);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now + 600_000);
		const stranger = await signedWebhook('never_created');
		await service.handleWebhook('cashfree', stranger.body, signedHeaders(stranger.timestamp, stranger.signature), null, now);
		await service.handleWebhook('cashfree', 'not json', signedHeaders(hook.timestamp, hook.signature), null, now);
		expect(fake.getCalls).toBe(0);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PENDING');
	});

	test('a duplicated webhook leaves one payment row', async () => {
		const order = await service.start(input(), null, now);
		fake.order('PAID');
		fake.payments([success]);
		const hook = await signedWebhook(order.orderId);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now);
		await service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now);
		expect(await ledger.getPayments(order.orderId)).toHaveLength(1);
	});

	test('never throws, even when Cashfree is down', async () => {
		const order = await service.start(input(), null, now);
		const hook = await signedWebhook(order.orderId);
		fake.respond(500, {});
		await expect(service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now)).resolves.toBe(false);
		await expect(service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, hook.signature), null, now)).resolves.toBe(true);
		await expect(service.handleWebhook('cashfree', hook.body, signedHeaders(hook.timestamp, 'AAAA'), null, now)).resolves.toBe(true);
	});
});

describe('PaymentService links and stale orders', () => {
	test('describes a link, including the state of its existing order', async () => {
		const { token } = await makeLink();
		expect(await service.describeLink(token, now)).toEqual({ amountPaise: 250000, note: 'Logo', existing: null });
		const order = await service.start(input({ linkToken: token }), null, now);
		fake.order('PAID');
		fake.payments([success]);
		expect((await service.describeLink(token, now + 10_000))!.existing).toMatchObject({ orderId: order.orderId, state: 'PAID' });
	});

	test('does not describe revoked, expired or forged links', async () => {
		const revoked = await makeLink();
		await ledger.revokeLink(revoked.row.id);
		expect(await service.describeLink(revoked.token, now)).toBeNull();
		const expired = await makeLink({ expiresAt: now - 1 });
		expect(await service.describeLink(expired.token, now)).toBeNull();
		expect(await service.describeLink('junk.token', now)).toBeNull();
	});

	test('re-checks only pending orders older than two minutes', async () => {
		const old = await service.start(input(), null, now - 300_000);
		const recent = await service.start(input(), null, now - 60_000);
		fake.order('PAID');
		fake.payments([success]);
		await service.refreshStale(now);
		expect((await ledger.getOrder(old.orderId))!.state).toBe('PAID');
		expect((await ledger.getOrder(recent.orderId))!.state).toBe('PENDING');
	});

	test('re-checks a failed order that was paid on a later attempt', async () => {
		const order = await service.start(input(), null, now - 300_000);
		fake.payments([failed]);
		await service.refresh(order.orderId, now - 200_000);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('FAILED');
		fake.order('PAID');
		fake.payments([failed, success]);
		await service.refreshStale(now);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PAID');
	});

	test('one failing re-check does not stop the rest or throw', async () => {
		await service.start(input(), null, now - 300_000);
		fake.respond(500, {});
		await expect(service.refreshStale(now)).resolves.toBeUndefined();
	});
});

describe('PaymentService with a gateway that pays once per order', () => {
	class OneShot extends PayU {
		reading: Reading = { status: 'OPEN', amountPaise: 0, attempts: [] };
		opened: NewOrder[] = [];
		reads = 0;
		override async open(order: NewOrder) {
			this.opened.push(order);
			return super.open(order);
		}
		override async read() {
			this.reads++;
			return this.reading;
		}
	}
	const settings = { PAYU_KEY: 'k', PAYU_SALT: 's' };
	const declined = { paymentId: '1', status: 'FAILED' as const, amountPaise: 250000, method: 'UPI', message: 'Declined', bankReference: null, paidAt: null };
	const captured = { ...declined, paymentId: '2', status: 'SUCCESS' as const, message: null, bankReference: 'UTR5' };
	let payu: OneShot;

	beforeEach(() => {
		payu = new OneShot({ settings, mode: 'sandbox' });
		service = new PaymentService({
			gateways: GatewayRegistry.of(payu),
			ledger,
			links,
			turnstile: new TurnstileVerifier('s', async () => Response.json({ success: humans })),
			maxPaise,
			origin: 'https://pay.example.com'
		});
	});
	const payer = (patch: Record<string, unknown> = {}) => input({ email: 'asha@example.com', ...patch });
	const post = (orderId: string, at: number) => service.handleWebhook('payu', `txnid=${orderId.slice(2)}&status=success`, new Headers(), null, at);

	test('asks for the email this gateway requires', async () => {
		await expect(service.start(input(), null, now)).rejects.toMatchObject({ field: 'email' });
		await expect(service.start(payer(), null, now)).resolves.toMatchObject({ launch: { kind: 'form' } });
	});

	test('a failed payment on a single-use link frees the link for a fresh order', async () => {
		const { token } = await makeLink();
		const first = await service.start(payer({ linkToken: token }), null, now);
		payu.reading = { status: 'OPEN', amountPaise: 0, attempts: [declined] };
		expect(await service.refresh(first.orderId, now + 5000)).toMatchObject({ state: 'FAILED' });
		const second = await service.start(payer({ linkToken: token }), null, now + 10_000);
		expect(second.orderId).not.toBe(first.orderId);
		expect(payu.opened).toHaveLength(2);
	});

	test('a single-use link stays taken when the failed order turns out to be paid', async () => {
		const { token } = await makeLink();
		const first = await service.start(payer({ linkToken: token }), null, now);
		payu.reading = { status: 'OPEN', amountPaise: 0, attempts: [declined] };
		await service.refresh(first.orderId, now + 5000);
		payu.reading = { status: 'PAID', amountPaise: 250000, attempts: [captured] };
		await expect(service.start(payer({ linkToken: token }), null, now + 10_000)).rejects.toBeInstanceOf(Rejected);
		expect((await ledger.getOrder(first.orderId))!.state).toBe('PAID');
	});

	test('an unsigned webhook is only a hint: the gateway decides, at most once per three seconds', async () => {
		const order = await service.start(payer(), null, now);
		expect(await post(order.orderId, now + 5000)).toBe(true);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PENDING');
		expect(await post(order.orderId, now + 6000)).toBe(false);
		expect(payu.reads).toBe(1);
		payu.reading = { status: 'PAID', amountPaise: 250000, attempts: [captured] };
		expect(await post(order.orderId, now + 9000)).toBe(true);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PAID');
	});

	test('a payment that lands after the order lapsed is still recorded', async () => {
		const order = await service.start(payer(), null, now);
		payu.reading = { status: 'CLOSED', amountPaise: 0, attempts: [] };
		await service.refresh(order.orderId, now + 5000);
		payu.reading = { status: 'PAID', amountPaise: 250000, attempts: [captured] };
		await post(order.orderId, now + 10_000);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('PAID');
	});

	test('a webhook on another gateway address cannot touch the order', async () => {
		const order = await service.start(payer(), null, now);
		expect(await service.handleWebhook('stripe', `txnid=${order.orderId.slice(2)}`, new Headers(), order.orderId, now + 5000)).toBe(true);
		expect(payu.reads).toBe(0);
	});

	test('sends a returning payer to their link while it is valid, otherwise to the pay page', async () => {
		const { token, row } = await makeLink();
		const linked = await service.start(payer({ linkToken: token }), null, now);
		expect(await service.returnPath(linked.orderId, now)).toBe(`/l/${token}?order=${linked.orderId}`);
		expect(await service.returnPath(linked.orderId, row.expiresAt + 1)).toBe(`/?order=${linked.orderId}`);
		expect(await service.returnPath('//evil.example', now)).toBe('/');
	});
});
