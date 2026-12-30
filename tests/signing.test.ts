import { beforeAll, describe, expect, test } from 'vitest';
import { Base64Url, LinkSigner, Signer, type LinkClaims } from '../src/lib/server/signing';

const randomKey = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))));
const claims: LinkClaims = { id: 'L1', amountPaise: 250000, note: 'Logo', expiresAt: 2_000 };
let signer: Signer;
let links: LinkSigner;
let token: string;

beforeAll(async () => {
	signer = await Signer.fromBase64(randomKey(64), 'SHA-512');
	links = new LinkSigner(signer);
	token = await links.issue(claims);
});

describe('Signer', () => {
	test('produces a 64 byte SHA-512 tag that verifies', async () => {
		const tag = await signer.sign('x');
		expect(tag.length).toBe(64);
		expect(await signer.verify(tag, 'x')).toBe(true);
		expect(await signer.verify(tag, 'y')).toBe(false);
	});

	test('refuses keys shorter than 32 bytes', async () => {
		await expect(Signer.fromBase64(randomKey(16), 'SHA-512')).rejects.toThrow();
		await expect(Signer.fromBase64('not base64 !!', 'SHA-512')).rejects.toThrow();
	});
});

describe('Base64Url', () => {
	test('round-trips bytes without padding or url-unsafe characters', () => {
		const bytes = new Uint8Array([251, 255, 254, 0, 1]);
		const text = Base64Url.encode(bytes);
		expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(Base64Url.decode(text)).toEqual(bytes);
		expect(Base64Url.decode('***')).toBeNull();
	});
});

describe('LinkSigner', () => {
	test('reads back the claims it issued', async () => {
		expect(await links.read(token, 1_000)).toEqual(claims);
	});

	test('rejects an expired link', async () => {
		expect(await links.read(token, 2_001)).toBeNull();
	});

	test('rejects a payload swapped under a genuine signature', async () => {
		const signature = token.split('.')[1];
		const forged = Base64Url.encode(new TextEncoder().encode(JSON.stringify({ ...claims, amountPaise: 100 })));
		expect(await links.read(`${forged}.${signature}`, 1_000)).toBeNull();
	});

	test('rejects a token signed with another key', async () => {
		const other = new LinkSigner(await Signer.fromBase64(randomKey(64), 'SHA-512'));
		expect(await other.read(token, 1_000)).toBeNull();
	});

	test('rejects malformed tokens', async () => {
		const [payload, signature] = token.split('.');
		for (const junk of ['', 'a', 'a.b.c', `${payload}.`, `.${signature}`, '%26am%3D1', 'x'.repeat(5000)])
			expect(await links.read(junk, 1_000)).toBeNull();
	});

	test('rejects correctly signed claims of the wrong shape', async () => {
		const payload = Base64Url.encode(new TextEncoder().encode(JSON.stringify({ id: 'L1', amountPaise: '250000', note: null, expiresAt: 2_000 })));
		const signature = Base64Url.encode(await signer.sign(payload));
		expect(await links.read(`${payload}.${signature}`, 1_000)).toBeNull();
	});

	test('carries a null note and unicode notes intact', async () => {
		const unicode = { ...claims, note: 'लोगो ✓ <b>' };
		expect(await links.read(await links.issue(unicode), 1_000)).toEqual(unicode);
		const bare = { ...claims, note: null };
		expect(await links.read(await links.issue(bare), 1_000)).toEqual(bare);
	});
});
