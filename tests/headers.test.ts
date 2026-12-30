import { expect, test } from 'vitest';
import { SecurityHeaders } from '../src/lib/server/guard';

test('every response carries the hardening headers', () => {
	const res = SecurityHeaders.apply(new Response('x'));
	expect(res.headers.get('strict-transport-security')).toBe('max-age=63072000; includeSubDomains; preload');
	expect(res.headers.get('x-content-type-options')).toBe('nosniff');
	expect(res.headers.get('referrer-policy')).toBe('same-origin');
	expect(res.headers.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=(), payment=(self "https://sandbox.cashfree.com" "https://api.cashfree.com" "https://payments.cashfree.com")');
	expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups');
});
