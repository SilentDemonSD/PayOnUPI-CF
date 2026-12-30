import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AdminSession } from '../src/lib/server/admin';
import { Cashfree } from '../src/lib/server/gateways/cashfree';
import { GatewayRegistry } from '../src/lib/server/gateways/registry';
import { AdminConsole } from '../src/lib/server/console';
import { AdminGuard } from '../src/lib/server/guard';
import { InputError, OrderInput } from '../src/lib/server/input';
import { PaymentLedger } from '../src/lib/server/ledger';
import { PaymentService } from '../src/lib/server/payments';
import { LinkSigner, Signer } from '../src/lib/server/signing';
import { TurnstileVerifier } from '../src/lib/server/turnstile';
import { freshDb } from './d1';
import { FakeCashfree } from './fakes';

const randomKey = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));
const adminKey = randomKey(32);
const origin = 'https://pay.example.com';
const now = 1_800_000_000_000;
const maxPaise = 10_000_000;

let harness: Awaited<ReturnType<typeof freshDb>>;
let ledger: PaymentLedger;
let links: LinkSigner;
let session: AdminSession;
let payments: PaymentService;
let fake: FakeCashfree;
let humans: boolean;
let adminConsole: AdminConsole;

beforeAll(async () => {
	harness = await freshDb();
	ledger = new PaymentLedger(harness.db);
	links = new LinkSigner(await Signer.fromBase64(randomKey(64), 'SHA-512'));
	session = new AdminSession(await Signer.fromBase64(randomKey(64), 'SHA-512'), adminKey, ledger);
});
beforeEach(async () => {
	await harness.reset();
	fake = new FakeCashfree();
	humans = true;
	const turnstile = new TurnstileVerifier('s', async () => Response.json({ success: humans }));
	payments = new PaymentService({
		gateways: GatewayRegistry.of(new Cashfree({ settings: { CASHFREE_CLIENT_ID: 'TESTID', CASHFREE_CLIENT_SECRET: 'secret' }, mode: 'sandbox', timeoutMs: 50, fetcher: fake.fetcher })),
		ledger,
		links,
		turnstile,
		maxPaise,
		origin
	});
	adminConsole = new AdminConsole({ admin: session, ledger, links, turnstile, payments, minimumPaise: 100, maxPaise, origin });
});
afterAll(() => harness.dispose());

describe('AdminGuard', () => {
	test('sends visitors without a valid session to the login page', async () => {
		const cookie = (await session.login(adminKey, '1.1.1.1', now))!;
		expect(await AdminGuard.check('/admin', undefined, session, now)).toBe('login');
		expect(await AdminGuard.check('/admin', 'forged.cookie', session, now)).toBe('login');
		expect(await AdminGuard.check('/admin', cookie, session, now + AdminSession.lifetimeMs + 1)).toBe('login');
		expect(await AdminGuard.check('/admin', cookie, session, now)).toBe('allow');
	});

	test('leaves the login page and public routes open, and covers anything else under admin', async () => {
		expect(await AdminGuard.check('/admin/login', undefined, session, now)).toBe('allow');
		expect(await AdminGuard.check('/', undefined, session, now)).toBe('allow');
		expect(await AdminGuard.check('/l/[token]', undefined, session, now)).toBe('allow');
		expect(await AdminGuard.check('/api/orders', undefined, session, now)).toBe('allow');
		expect(await AdminGuard.check('/admin/export', undefined, session, now)).toBe('login');
		expect(await AdminGuard.check('/admin/login/extra', undefined, session, now)).toBe('login');
	});

	test('treats the admin area as private for caching', () => {
		expect(AdminGuard.isPrivate('/admin')).toBe(true);
		expect(AdminGuard.isPrivate('/admin/login')).toBe(true);
		expect(AdminGuard.isPrivate('/')).toBe(false);
		expect(AdminGuard.isPrivate(null)).toBe(false);
	});
});

describe('AdminConsole.login', () => {
	test('returns a session cookie for the right key and a passed bot check', async () => {
		const cookie = await adminConsole.login(adminKey, 'token', '1.1.1.1', now);
		expect(await session.isValid(cookie ?? undefined, now)).toBe(true);
	});

	test('refuses the right key when the bot check fails, without counting it as a failure', async () => {
		humans = false;
		expect(await adminConsole.login(adminKey, 'token', '1.1.1.1', now)).toBeNull();
		expect(await ledger.loginFailuresSince('1.1.1.1', 0)).toBe(0);
	});

	test('refuses a wrong key', async () => {
		expect(await adminConsole.login('wrong', 'token', '1.1.1.1', now)).toBeNull();
		expect(await ledger.loginFailuresSince('1.1.1.1', 0)).toBe(1);
	});
});

describe('AdminConsole links', () => {
	test('creates a signed link on this site that the pay page accepts', async () => {
		const made = await adminConsole.createLink({ amount: '2,500', note: 'Logo', hours: '48', singleUse: 'on' }, now);
		expect(made.url).toMatch(/^https:\/\/pay\.example\.com\/l\/[\w-]+\.[\w-]+$/);
		const token = made.url.split('/l/')[1]!;
		expect(await links.read(token, now)).toMatchObject({ amountPaise: 250000, note: 'Logo', expiresAt: now + 48 * 3_600_000 });
		expect(await payments.describeLink(token, now)).toEqual({ amountPaise: 250000, note: 'Logo', existing: null });
		expect((await ledger.listLinks(10))[0]).toMatchObject({ singleUse: true, revoked: false });
	});

	test('an unticked single-use box makes a reusable link and an empty note is stored as none', async () => {
		await adminConsole.createLink({ amount: '100', note: '  ', hours: '1' }, now);
		expect((await ledger.listLinks(10))[0]).toMatchObject({ singleUse: false, note: null });
	});

	test.each([
		['zero hours', { hours: '0' }],
		['more than 30 days', { hours: '721' }],
		['fractional hours', { hours: '1.5' }],
		['missing hours', { hours: '' }],
		['amount above the cap', { amount: '100001' }],
		['amount below one rupee', { amount: '0.5' }],
		['non-numeric amount', { amount: 'lots' }],
		['overlong note', { note: 'x'.repeat(141) }]
	])('rejects %s', async (_label, patch) => {
		await expect(adminConsole.createLink({ amount: '2500', note: 'Logo', hours: '48', ...patch }, now)).rejects.toBeInstanceOf(InputError);
		expect(await ledger.listLinks(10)).toHaveLength(0);
	});

	test('a revoked link stops working', async () => {
		const made = await adminConsole.createLink({ amount: '2500', hours: '48' }, now);
		const token = made.url.split('/l/')[1]!;
		await adminConsole.revokeLink((await ledger.listLinks(10))[0]!.id, now);
		expect(await payments.describeLink(token, now)).toBeNull();
	});
});

describe('AdminConsole.revokeLink', () => {
	test('cancels payments already started on the link at Cashfree', async () => {
		const made = await adminConsole.createLink({ amount: '2500', hours: '48', singleUse: 'on' }, now);
		const token = made.url.split('/l/')[1]!;
		const order = await payments.start(OrderInput.parse({ linkToken: token, name: 'Asha', phone: '9876543210', turnstileToken: 't', idempotencyKey: crypto.randomUUID() }, maxPaise), null, now);
		const result = await adminConsole.revokeLink((await ledger.listLinks(10))[0]!.id, now);
		expect(result).toEqual({ stillOpen: 0 });
		expect(fake.terminateCalls.map((call) => call.url)).toEqual(['https://sandbox.cashfree.com/pg/orders/' + order.orderId]);
		expect((await ledger.getOrder(order.orderId))!.state).toBe('EXPIRED');
	});

	test('reports payments it could not cancel', async () => {
		const made = await adminConsole.createLink({ amount: '2500', hours: '48' }, now);
		await payments.start(OrderInput.parse({ linkToken: made.url.split('/l/')[1]!, name: 'Asha', phone: '9876543210', turnstileToken: 't', idempotencyKey: crypto.randomUUID() }, maxPaise), null, now);
		fake.respond(500, {});
		expect(await adminConsole.revokeLink((await ledger.listLinks(10))[0]!.id, now)).toEqual({ stillOpen: 1 });
		expect((await ledger.listLinks(10))[0]!.revoked).toBe(true);
	});
});

describe('AdminConsole.dashboard', () => {
	const pay = (patch: Record<string, unknown> = {}) =>
		payments.start(OrderInput.parse({ amount: '2500', name: 'Asha', phone: '9876543210', turnstileToken: 't', idempotencyKey: crypto.randomUUID(), ...patch }, maxPaise), null, now - 300_000);

	test('shows totals, orders with their deciding payment, and links with their addresses', async () => {
		const order = await pay({ name: '<img src=x onerror=alert(1)>' });
		fake.order('PAID');
		fake.payments([{ cf_payment_id: 'p1', payment_status: 'SUCCESS', payment_amount: 2500, payment_group: 'upi', bank_reference: 'UTR9', payment_time: '2026-12-02T10:00:00+05:30' }]);
		const made = await adminConsole.createLink({ amount: '100', hours: '1' }, now);

		const board = await adminConsole.dashboard({}, now);
		expect(board.totals).toEqual({ paidPaise: 250000, paidCount: 1, failedCount: 0, pendingCount: 0 });
		expect(board.orders[0]).toMatchObject({ orderId: order.orderId, state: 'PAID', payerName: '<img src=x onerror=alert(1)>', lastPayment: { method: 'upi', bankReference: 'UTR9' } });
		expect(board.links[0]!.url).toBe(made.url);
		expect(board.older).toBeNull();
	});

	test('re-checks stale pending orders on load', async () => {
		const order = await pay();
		fake.order('EXPIRED');
		const board = await adminConsole.dashboard({}, now);
		expect(board.orders.find((row) => row.orderId === order.orderId)!.state).toBe('EXPIRED');
	});

	test('filters by state and ignores unknown filter values', async () => {
		await pay();
		expect((await adminConsole.dashboard({ state: 'PAID' }, now - 400_000)).orders).toHaveLength(0);
		expect((await adminConsole.dashboard({ state: "PAID' OR 1=1" }, now - 400_000)).orders).toHaveLength(1);
		expect((await adminConsole.dashboard({ before: 'abc' }, now - 400_000)).orders).toHaveLength(1);
	});

	test('still loads when Cashfree is down', async () => {
		await pay();
		fake.respond(500, {});
		await expect(adminConsole.dashboard({}, now)).resolves.toMatchObject({ orders: [{ state: 'PENDING' }] });
	});
});
