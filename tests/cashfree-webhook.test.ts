import { beforeAll, describe, expect, test } from 'vitest';
import { WebhookVerifier } from '../src/lib/server/gateways/cashfree-webhook';

const secret = 'cfsk_ma_test_example_secret';
const body = '{"data":{"order":{"order_id":"o_1","order_amount":170.00}},"type":"PAYMENT_SUCCESS_WEBHOOK"}';
const ts = String(1_700_000_000_000);
const now = 1_700_000_000_000;
let verifier: WebhookVerifier;

async function sign(timestamp: string, raw: string, key = secret): Promise<string> {
	const encoder = new TextEncoder();
	const cryptoKey = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const tag = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(timestamp + raw)));
	return btoa(String.fromCharCode(...tag));
}

beforeAll(async () => {
	verifier = await WebhookVerifier.create(secret);
});

describe('WebhookVerifier', () => {
	test('accepts a genuine signature over timestamp + raw body', async () => {
		expect(await verifier.verify(body, ts, await sign(ts, body), now)).toBe(true);
	});

	test('rejects a re-serialised body', async () => {
		expect(await verifier.verify(JSON.stringify(JSON.parse(body)), ts, await sign(ts, body), now)).toBe(false);
	});

	test('rejects timestamps outside five minutes either way', async () => {
		const signature = await sign(ts, body);
		expect(await verifier.verify(body, ts, signature, now + 300_001)).toBe(false);
		expect(await verifier.verify(body, ts, signature, now - 300_001)).toBe(false);
		expect(await verifier.verify(body, ts, signature, now + 299_999)).toBe(true);
	});

	test('rejects wrong, missing or malformed signature and timestamp', async () => {
		expect(await verifier.verify(body, ts, 'AAAA', now)).toBe(false);
		expect(await verifier.verify(body, ts, '!!not base64!!', now)).toBe(false);
		expect(await verifier.verify(body, ts, await sign(ts, body, 'other secret'), now)).toBe(false);
		expect(await verifier.verify(body, null, await sign(ts, body), now)).toBe(false);
		expect(await verifier.verify(body, ts, null, now)).toBe(false);
		expect(await verifier.verify(body, 'abc', await sign('abc', body), now)).toBe(false);
	});

	test('treats a ten digit timestamp as seconds', async () => {
		const seconds = String(1_700_000_000);
		expect(await verifier.verify(body, seconds, await sign(seconds, body), now)).toBe(true);
	});

	test('extracts the order id without trusting anything else', () => {
		expect(WebhookVerifier.orderId(body)).toBe('o_1');
		expect(WebhookVerifier.orderId('not json')).toBeNull();
		expect(WebhookVerifier.orderId('{"data":{"order":{"order_id":42}}}')).toBeNull();
		expect(WebhookVerifier.orderId('null')).toBeNull();
	});
});
