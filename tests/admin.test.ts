import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AdminSession } from '../src/lib/server/admin';
import { PaymentLedger } from '../src/lib/server/ledger';
import { Signer } from '../src/lib/server/signing';
import { TurnstileVerifier } from '../src/lib/server/turnstile';
import { freshDb } from './d1';

const randomKey = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));
const adminKey = randomKey(32);
let harness: Awaited<ReturnType<typeof freshDb>>;
let session: AdminSession;

beforeAll(async () => {
	harness = await freshDb();
	session = new AdminSession(await Signer.fromBase64(randomKey(64), 'SHA-512'), adminKey, new PaymentLedger(harness.db));
});
beforeEach(() => harness.reset());
afterAll(() => harness.dispose());

describe('AdminSession', () => {
	test('issues a cookie for the right key that stays valid for eight hours', async () => {
		const cookie = await session.login(adminKey, '1.1.1.1', 0);
		expect(cookie).not.toBeNull();
		expect(await session.isValid(cookie!, 1)).toBe(true);
		expect(await session.isValid(cookie!, 28_800_000)).toBe(true);
		expect(await session.isValid(cookie!, 28_800_001)).toBe(false);
	});

	test('rejects tampered, extended, missing and junk cookies', async () => {
		const cookie = (await session.login(adminKey, '1.1.1.1', 0))!;
		const [expiry, tag] = cookie.split('.') as [string, string];
		expect(await session.isValid(`${expiry}.${tag.slice(0, -2)}AA`, 1)).toBe(false);
		expect(await session.isValid(`${Number(expiry) + 1}.${tag}`, 1)).toBe(false);
		expect(await session.isValid(undefined, 1)).toBe(false);
		for (const junk of ['', '.', 'abc', '1.2.3', `${expiry}.`, 'x'.repeat(4000)]) expect(await session.isValid(junk, 1)).toBe(false);
	});

	test('rejects wrong keys, including near misses and empty input', async () => {
		for (const wrong of ['wrong', '', adminKey.slice(0, -1), `${adminKey} `, adminKey.toLowerCase()])
			expect(await session.login(wrong, `9.9.9.${wrong.length}`, 0)).toBeNull();
	});

	test('locks an address out after five failures for fifteen minutes', async () => {
		for (let attempt = 0; attempt < 5; attempt++) expect(await session.login('wrong', '2.2.2.2', attempt)).toBeNull();
		expect(await session.login(adminKey, '2.2.2.2', 10)).toBeNull();
		expect(await session.login(adminKey, '3.3.3.3', 10)).not.toBeNull();
		expect(await session.login(adminKey, '2.2.2.2', 900_005)).not.toBeNull();
	});

	test('failures from one IPv6 network count together', async () => {
		for (let attempt = 0; attempt < 5; attempt++) expect(await session.login('wrong', `2001:db8:1:2::${attempt + 1}`, attempt)).toBeNull();
		expect(await session.login(adminKey, '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', 10)).toBeNull();
		expect(await session.login(adminKey, '2001:db8:1:3::1', 10)).not.toBeNull();
	});

	test('a cookie from another signing key is worthless', async () => {
		const other = new AdminSession(await Signer.fromBase64(randomKey(64), 'SHA-512'), adminKey, new PaymentLedger(harness.db));
		const cookie = (await other.login(adminKey, '1.1.1.1', 0))!;
		expect(await session.isValid(cookie, 1)).toBe(false);
	});

	test('refuses to be built with a weak admin key', async () => {
		const signer = await Signer.fromBase64(randomKey(64), 'SHA-512');
		expect(() => new AdminSession(signer, '', new PaymentLedger(harness.db))).toThrow();
		expect(() => new AdminSession(signer, 'short', new PaymentLedger(harness.db))).toThrow();
	});
});

describe('TurnstileVerifier', () => {
	test('passes only on an explicit success from the verify endpoint', async () => {
		let seen: { url: string; body: string } | null = null;
		const verifier = new TurnstileVerifier('secret', async (input, init) => {
			seen = { url: String(input), body: String(init?.body) };
			return Response.json({ success: true });
		});
		expect(await verifier.verify('token', '1.1.1.1')).toBe(true);
		expect(seen!.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
		expect(seen!.body).toContain('response=token');
		expect(seen!.body).toContain('remoteip=1.1.1.1');
	});

	test('fails closed on refusal, malformed reply, outage and empty token', async () => {
		expect(await new TurnstileVerifier('s', async () => Response.json({ success: false })).verify('t', null)).toBe(false);
		expect(await new TurnstileVerifier('s', async () => Response.json({ success: 'true' })).verify('t', null)).toBe(false);
		expect(await new TurnstileVerifier('s', async () => new Response('oops', { status: 500 })).verify('t', null)).toBe(false);
		expect(await new TurnstileVerifier('s', async () => { throw new Error('down'); }).verify('t', null)).toBe(false);
		let called = false;
		expect(await new TurnstileVerifier('s', async () => { called = true; return Response.json({ success: true }); }).verify('', null)).toBe(false);
		expect(called).toBe(false);
	});
});
