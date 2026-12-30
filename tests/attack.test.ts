import { render } from 'svelte/server';
import { describe, expect, test } from 'vitest';
import PayCard from '../src/lib/PayCard.svelte';
import AdminPage from '../src/routes/admin/+page.svelte';

const attacks = ['<img src=x onerror=alert(1)>', '`;alert(1);`', '</script><script>alert(1)</script>', '%26am%3D1', '"><svg onload=alert(1)>', "javascript:alert(1)"];
const config = (text: string) => ({ payee: text, photo: null, contact: text, siteKey: 'k', processor: text, needsEmail: false });
const live = /<img src=x|<script>alert|<svg onload/;

describe('audit payloads render as inert text', () => {
	test.each(attacks)('pay card with %j as payee, note and failure reason', (attack) => {
		const locked = render(PayCard, { props: { config: config(attack), locked: { token: 't', amountPaise: 100, note: attack }, initial: null } });
		expect(locked.body).not.toMatch(live);
		const failed = render(PayCard, {
			props: { config: config(attack), locked: null, initial: { orderId: attack, state: 'FAILED', amountPaise: 100, reason: attack, reference: attack, paidAt: attack } }
		});
		expect(failed.body).not.toMatch(live);
		expect(`${locked.head}${failed.head}`).not.toMatch(live);
	});

	test.each(attacks)('admin dashboard with %j in every stored field', (attack) => {
		const order = {
			orderId: attack, idempotencyKey: 'k', amountPaise: 100, payerName: attack, payerPhone: attack, payerEmail: attack, note: attack, linkId: null,
			gateway: 'cashfree', reference: 's', launch: null, state: 'FAILED' as const, expiresAt: 1, createdAt: 1, updatedAt: 1,
			lastPayment: { paymentId: attack, status: 'FAILED' as const, amountPaise: 100, method: attack, message: attack, bankReference: attack, paidAt: attack }
		};
		const link = { id: attack, amountPaise: 100, note: attack, expiresAt: 1, singleUse: true, usedOrderId: null, revoked: false, createdAt: 1, url: attack };
		const { body } = render(AdminPage, {
			props: { data: { totals: { paidPaise: 0, paidCount: 0, failedCount: 1, pendingCount: 0 }, orders: [order], links: [link], state: null, older: null }, form: { created: attack }, params: {} } as never
		});
		expect(body).not.toMatch(live);
		if (attack.includes('<')) expect(body).toContain(attack.replaceAll('&', '&amp;').replaceAll('<', '&lt;').split('"')[0]);
	});

	test('the charged amount shown on a locked link ignores anything but the signed amount', () => {
		const { body } = render(PayCard, { props: { config: config('P'), locked: { token: 't', amountPaise: 250000, note: '%26am%3D1' }, initial: null } });
		expect(body).toContain('2,500.00');
		expect(body).not.toContain('name="amount"');
	});
});
