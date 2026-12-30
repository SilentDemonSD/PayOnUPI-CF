import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Attempt } from '../src/lib/server/gateways/gateway';
import { PaymentLedger, type LinkRow, type OrderRow } from '../src/lib/server/ledger';
import { freshDb } from './d1';

let harness: Awaited<ReturnType<typeof freshDb>>;
let ledger: PaymentLedger;

const order: OrderRow = {
	orderId: 'o_1',
	idempotencyKey: 'key-1',
	amountPaise: 250000,
	payerName: 'Asha',
	payerPhone: '9876543210',
	payerEmail: null,
	note: 'Logo',
	linkId: null,
	gateway: 'cashfree',
	reference: 'o_1',
	launch: { kind: 'cashfree', session: 'session_1', mode: 'sandbox', reopens: true },
	state: 'PENDING',
	expiresAt: 10_000,
	createdAt: 1,
	updatedAt: 1
};
const payment: Attempt = { paymentId: 'p_1', status: 'SUCCESS', amountPaise: 250000, method: 'upi', message: null, bankReference: 'UTR1', paidAt: '2026-12-02T10:00:00+05:30' };
const link: LinkRow = { id: 'L1', amountPaise: 250000, note: null, expiresAt: 10_000, singleUse: true, usedOrderId: null, revoked: false, createdAt: 1 };

beforeAll(async () => {
	harness = await freshDb();
	ledger = new PaymentLedger(harness.db);
});
beforeEach(() => harness.reset());
afterAll(() => harness.dispose());

describe('PaymentLedger orders', () => {
	test('stores and reads back an order, by id and by idempotency key', async () => {
		await ledger.insertOrder(order);
		expect(await ledger.getOrder('o_1')).toEqual(order);
		expect(await ledger.findByIdempotencyKey('key-1')).toEqual(order);
		expect(await ledger.getOrder('missing')).toBeNull();
		expect(await ledger.findByIdempotencyKey('missing')).toBeNull();
	});

	test('refuses a second order with the same idempotency key', async () => {
		await ledger.insertOrder(order);
		await expect(ledger.insertOrder({ ...order, orderId: 'o_2' })).rejects.toThrow();
	});

	test('saving the same snapshot twice keeps one payment row', async () => {
		await ledger.insertOrder(order);
		await ledger.saveSnapshot('o_1', 'PAID', [payment], 5);
		await ledger.saveSnapshot('o_1', 'PAID', [payment], 6);
		expect(await ledger.getPayments('o_1')).toEqual([payment]);
		expect(await ledger.getOrder('o_1')).toMatchObject({ state: 'PAID', updatedAt: 6 });
	});

	test('a paid order never leaves PAID', async () => {
		await ledger.insertOrder(order);
		await ledger.saveSnapshot('o_1', 'PAID', [payment], 5);
		await ledger.saveSnapshot('o_1', 'PENDING', [], 7);
		await ledger.saveSnapshot('o_1', 'FAILED', [], 8);
		expect((await ledger.getOrder('o_1'))!.state).toBe('PAID');
	});

	test('updates a payment attempt in place when its status changes', async () => {
		await ledger.insertOrder(order);
		await ledger.saveSnapshot('o_1', 'PENDING', [{ ...payment, status: 'PENDING', bankReference: null }], 5);
		await ledger.saveSnapshot('o_1', 'PAID', [payment], 6);
		expect(await ledger.getPayments('o_1')).toEqual([payment]);
	});

	test('totals count money only from paid orders', async () => {
		await ledger.insertOrder(order);
		await ledger.insertOrder({ ...order, orderId: 'o_2', idempotencyKey: 'key-2', amountPaise: 100, state: 'FAILED' });
		await ledger.insertOrder({ ...order, orderId: 'o_3', idempotencyKey: 'key-3', amountPaise: 700 });
		await ledger.saveSnapshot('o_1', 'PAID', [payment], 5);
		expect(await ledger.totals()).toEqual({ paidPaise: 250000, paidCount: 1, failedCount: 1, pendingCount: 1 });
	});

	test('totals are zero on an empty ledger', async () => {
		expect(await ledger.totals()).toEqual({ paidPaise: 0, paidCount: 0, failedCount: 0, pendingCount: 0 });
	});

	test('lists newest first with the deciding payment, filterable and pageable', async () => {
		await ledger.insertOrder(order);
		await ledger.insertOrder({ ...order, orderId: 'o_2', idempotencyKey: 'key-2', createdAt: 2 });
		await ledger.insertOrder({ ...order, orderId: 'o_3', idempotencyKey: 'key-3', createdAt: 3 });
		const failed: Attempt = { ...payment, paymentId: 'p_0', status: 'FAILED', message: 'Bank declined', bankReference: null, paidAt: '2026-12-02T09:00:00+05:30' };
		await ledger.saveSnapshot('o_1', 'PAID', [failed, payment], 5);
		await ledger.saveSnapshot('o_2', 'FAILED', [{ ...failed, paymentId: 'p_2' }], 5);

		const all = await ledger.listOrders({ limit: 10 });
		expect(all.map((row) => row.orderId)).toEqual(['o_3', 'o_2', 'o_1']);
		expect(all[0]!.lastPayment).toBeNull();
		expect(all[1]!.lastPayment).toMatchObject({ paymentId: 'p_2', message: 'Bank declined' });
		expect(all[2]!.lastPayment).toEqual(payment);
		expect((await ledger.listOrders({ state: 'FAILED', limit: 10 })).map((row) => row.orderId)).toEqual(['o_2']);
		expect((await ledger.listOrders({ before: 3, limit: 1 })).map((row) => row.orderId)).toEqual(['o_2']);
	});

	test('re-checks failed orders too while they can still be paid, but not expired ones', async () => {
		await ledger.insertOrder({ ...order, state: 'FAILED', createdAt: 100, expiresAt: 50_000 });
		await ledger.insertOrder({ ...order, orderId: 'o_2', idempotencyKey: 'key-2', state: 'FAILED', createdAt: 100, expiresAt: 500 });
		expect(await ledger.stalePending(1_000, 2_000, 20)).toEqual(['o_1']);
	});

	test('finds only pending orders created before the cutoff, oldest check first', async () => {
		await ledger.insertOrder({ ...order, createdAt: 100 });
		await ledger.insertOrder({ ...order, orderId: 'o_2', idempotencyKey: 'key-2', createdAt: 50, updatedAt: 60 });
		await ledger.insertOrder({ ...order, orderId: 'o_3', idempotencyKey: 'key-3', createdAt: 5_000 });
		await ledger.insertOrder({ ...order, orderId: 'o_4', idempotencyKey: 'key-4', createdAt: 10, state: 'PAID' });
		expect(await ledger.stalePending(1_000, 2_000, 20)).toEqual(['o_1', 'o_2']);
		expect(await ledger.stalePending(1_000, 2_000, 1)).toEqual(['o_1']);
	});

	test('stores hostile text verbatim through bound parameters', async () => {
		const hostile = "x'); DROP TABLE orders;--";
		await ledger.insertOrder({ ...order, payerName: hostile, note: '<script>alert(1)</script>' });
		expect(await ledger.getOrder('o_1')).toMatchObject({ payerName: hostile, note: '<script>alert(1)</script>' });
	});
});

describe('PaymentLedger links', () => {
	test('stores, lists and revokes links', async () => {
		await ledger.createLink(link);
		expect(await ledger.getLink('L1')).toEqual(link);
		expect(await ledger.listLinks(10)).toEqual([link]);
		await ledger.revokeLink('L1');
		expect((await ledger.getLink('L1'))!.revoked).toBe(true);
		expect(await ledger.getLink('missing')).toBeNull();
	});

	test('only one of two racing claims wins', async () => {
		await ledger.createLink(link);
		const results = await Promise.all([ledger.claimLink('L1', 'o_a', 100), ledger.claimLink('L1', 'o_b', 100)]);
		expect(results.filter(Boolean)).toHaveLength(1);
	});

	test('only the claiming order can release a link', async () => {
		await ledger.createLink(link);
		expect(await ledger.claimLink('L1', 'o_a', 100)).toBe(true);
		await ledger.releaseLink('L1', 'o_b');
		expect((await ledger.getLink('L1'))!.usedOrderId).toBe('o_a');
		await ledger.releaseLink('L1', 'o_a');
		expect((await ledger.getLink('L1'))!.usedOrderId).toBeNull();
	});

	test('the same order can re-claim its own link', async () => {
		await ledger.createLink(link);
		expect(await ledger.claimLink('L1', 'o_a', 100)).toBe(true);
		expect(await ledger.claimLink('L1', 'o_a', 200)).toBe(true);
		expect(await ledger.claimLink('L1', 'o_b', 200)).toBe(false);
	});

	test('a claim that never produced an order can be taken over after a minute', async () => {
		await ledger.createLink(link);
		await ledger.claimLink('L1', 'o_ghost', 1_000);
		expect(await ledger.claimLink('L1', 'o_b', 60_999)).toBe(false);
		expect(await ledger.claimLink('L1', 'o_b', 61_001)).toBe(true);
		expect((await ledger.getLink('L1'))!.usedOrderId).toBe('o_b');
	});

	test('a claim backed by a stored order is never taken over', async () => {
		await ledger.createLink(link);
		await ledger.insertOrder(order);
		await ledger.claimLink('L1', 'o_1', 1_000);
		expect(await ledger.claimLink('L1', 'o_b', 9_999_999)).toBe(false);
	});

	test('lists the still-open orders of a link', async () => {
		await ledger.insertOrder({ ...order, linkId: 'L1' });
		await ledger.insertOrder({ ...order, orderId: 'o_2', idempotencyKey: 'key-2', linkId: 'L1', state: 'FAILED' });
		await ledger.insertOrder({ ...order, orderId: 'o_3', idempotencyKey: 'key-3', linkId: 'L1', state: 'PAID' });
		await ledger.insertOrder({ ...order, orderId: 'o_4', idempotencyKey: 'key-4', linkId: 'L2' });
		expect((await ledger.openOrdersForLink('L1')).sort()).toEqual(['o_1', 'o_2']);
	});

	test('a revoked link cannot be claimed', async () => {
		await ledger.createLink(link);
		await ledger.revokeLink('L1');
		expect(await ledger.claimLink('L1', 'o_a', 100)).toBe(false);
	});
});

describe('PaymentLedger login attempts', () => {
	test('counts failures per address inside the window', async () => {
		await ledger.recordLoginFailure('1.1.1.1', 100);
		await ledger.recordLoginFailure('1.1.1.1', 200);
		await ledger.recordLoginFailure('2.2.2.2', 200);
		expect(await ledger.loginFailuresSince('1.1.1.1', 0)).toBe(2);
		expect(await ledger.loginFailuresSince('1.1.1.1', 150)).toBe(1);
		expect(await ledger.loginFailuresSince('3.3.3.3', 0)).toBe(0);
	});
});
