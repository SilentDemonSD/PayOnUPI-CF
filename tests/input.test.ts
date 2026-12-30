import { describe, expect, test } from 'vitest';
import { InputError, Money, OrderInput } from '../src/lib/server/input';

const max = 10_000_000;
const ok = { amount: '2500', name: 'Asha', phone: '9876543210', turnstileToken: 't', idempotencyKey: crypto.randomUUID() };

describe('Money', () => {
	test('accepts plain, comma-grouped, padded and decimal rupee amounts', () => {
		expect(Money.toPaise('1,000')).toBe(100000);
		expect(Money.toPaise(' 50 ')).toBe(5000);
		expect(Money.toPaise('2500.5')).toBe(250050);
		expect(Money.toPaise('0.29')).toBe(29);
	});

	test.each(['10.999', '1e3', '-5', '٥٠', '', 'abc', '1.', '00012abc', '99999999999', '.5', '1 000'])('rejects %j', (bad) => {
		expect(() => Money.toPaise(bad)).toThrow(InputError);
	});

	test('formats paise as grouped rupees', () => {
		expect(Money.format(250000)).toBe('2,500.00');
		expect(Money.format(10000050)).toBe('1,00,000.50');
		expect(Money.toRupees(17010)).toBe(170.1);
	});
});

describe('OrderInput', () => {
	test('parses a valid open-amount order', () => {
		const input = OrderInput.parse(ok, max);
		expect(input.amountPaise).toBe(250000);
		expect(input.email).toBeNull();
		expect(input.note).toBeNull();
		expect(input.linkToken).toBeNull();
	});

	test.each([
		['amount above the cap', { amount: '100001' }],
		['amount below one rupee', { amount: '0.99' }],
		['zero amount', { amount: '0' }],
		['short phone', { phone: '98765' }],
		['phone with country code', { phone: '+919876543210' }],
		['phone starting with 5', { phone: '5876543210' }],
		['bad email', { email: 'not-an-email' }],
		['long name', { name: 'x'.repeat(61) }],
		['empty name', { name: '   ' }],
		['long note', { note: 'x'.repeat(141) }],
		['non-uuid idempotency key', { idempotencyKey: 'nope' }],
		['missing turnstile token', { turnstileToken: '' }],
		['non-string name', { name: { toString: (): string => 'x' } }]
	])('rejects %s', (_label, patch) => {
		expect(() => OrderInput.parse({ ...ok, ...patch }, max)).toThrow(InputError);
	});

	test.each([null, undefined, 'text', 42, []])('rejects non-object body %j', (raw) => {
		expect(() => OrderInput.parse(raw, max)).toThrow(InputError);
	});

	test.each(['<img src=x onerror=alert(1)>', '`;alert(1);`', '</script><script>alert(1)</script>', '%26am%3D1'])(
		'keeps attack string %j as inert text',
		(attack) => {
			expect(OrderInput.parse({ ...ok, note: attack }, max).note).toBe(attack);
		}
	);

	test('strips invisible and direction-changing characters from name and note', () => {
		const input = OrderInput.parse({ ...ok, name: 'As‮ha​', note: '⁦a﻿b⁩' }, max);
		expect(input.name).toBe('Asha');
		expect(input.note).toBe('ab');
	});

	test('strips control characters from name and note', () => {
		const input = OrderInput.parse({ ...ok, name: 'As\u0000ha\n', note: 'a\u0007b' }, max);
		expect(input.name).toBe('Asha');
		expect(input.note).toBe('ab');
	});

	test('ignores the typed amount when a link token is present', () => {
		const input = OrderInput.parse({ ...ok, amount: '1', linkToken: 'a.b' }, max);
		expect(input.amountPaise).toBeNull();
		expect(input.linkToken).toBe('a.b');
	});
});
