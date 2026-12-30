import { beforeEach, describe, expect, test } from 'vitest';
import { Checkout } from '../src/lib/Checkout.svelte.ts';
import type { Departure } from '../src/lib/Launcher';
import type { Launch } from '../src/lib/types';

const launch: Launch = { kind: 'cashfree', session: 'sess', mode: 'sandbox', reopens: true };

class MemoryStorage {
	private items = new Map<string, string>();
	getItem = (key: string) => this.items.get(key) ?? null;
	setItem = (key: string, value: string) => void this.items.set(key, value);
	removeItem = (key: string) => void this.items.delete(key);
}

class FakeApi {
	posts: any[] = [];
	gets: string[] = [];
	launch: Launch = launch;
	private postFailure: { status: number; body: unknown } | null = null;
	private statuses: any[] = [{ state: 'PENDING' }];
	private statusDown = false;

	failPost(status: number, body: unknown = { error: 'try_again' }) {
		this.postFailure = { status, body };
	}
	status(...views: any[]) {
		this.statuses = views;
	}
	statusUnavailable() {
		this.statusDown = true;
	}
	readonly fetcher: typeof fetch = async (input, init) => {
		const url = String(input);
		if (init?.method === 'POST') {
			this.posts.push(JSON.parse(String(init.body)));
			if (this.postFailure) {
				const { status, body } = this.postFailure;
				this.postFailure = null;
				return Response.json(body, { status });
			}
			return Response.json({ orderId: 'o_1', launch: this.launch, amountPaise: 250000 });
		}
		this.gets.push(url);
		if (this.statusDown) throw new Error('offline');
		const view = this.statuses.length > 1 ? this.statuses.shift() : this.statuses[0];
		return Response.json({ orderId: url.split('/').pop(), amountPaise: 250000, reason: null, reference: null, paidAt: null, ...view });
	};
}

class FakeSdk {
	opened: unknown[] = [];
	result: Departure = 'finished';
	readonly leave = async (launch: Launch) => {
		this.opened.push(launch);
		return this.result;
	};
}

const form = { amount: '2500', name: 'Asha', phone: '9876543210', email: '', note: '', turnstileToken: 'tok' };
let api: FakeApi;
let sdk: FakeSdk;
let storage: MemoryStorage;
let delays: number[];
let checkout: Checkout;

const build = () => new Checkout(api.fetcher, storage, sdk.leave, async (ms) => void delays.push(ms));

beforeEach(() => {
	api = new FakeApi();
	sdk = new FakeSdk();
	storage = new MemoryStorage();
	delays = [];
	checkout = build();
});

describe('Checkout', () => {
	test('creates one order, opens the popup with its session and ends on the server-reported state', async () => {
		api.status({ state: 'PAID', reference: 'UTR1' });
		await checkout.pay(form);
		expect(api.posts).toHaveLength(1);
		expect(api.posts[0]).toMatchObject({ amount: '2500', name: 'Asha', turnstileToken: 'tok' });
		expect(api.posts[0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
		expect(sdk.opened).toEqual([launch]);
		expect(api.gets).toEqual(['/api/orders/o_1']);
		expect(checkout.phase).toBe('done');
		expect(checkout.view).toMatchObject({ state: 'PAID', reference: 'UTR1' });
	});

	test('a double press sends a single request', async () => {
		api.status({ state: 'PAID' });
		await Promise.all([checkout.pay(form), checkout.pay(form)]);
		expect(api.posts).toHaveLength(1);
		expect(sdk.opened).toHaveLength(1);
	});

	test('the popup claiming success cannot override a server that says failed', async () => {
		sdk.result = 'finished';
		api.status({ state: 'FAILED', reason: 'Bank declined' });
		await checkout.pay(form);
		expect(checkout.view).toMatchObject({ state: 'FAILED', reason: 'Bank declined' });
	});

	test('polls with backoff while pending and gives up after ten checks', async () => {
		await checkout.pay(form);
		expect(api.gets).toHaveLength(10);
		expect(delays.slice(0, 5)).toEqual([2000, 2000, 4000, 8000, 8000]);
		expect(checkout.phase).toBe('done');
		expect(checkout.view!.state).toBe('PENDING');
	});

	test('stops polling as soon as the state settles', async () => {
		api.status({ state: 'PENDING' }, { state: 'PENDING' }, { state: 'PAID' });
		await checkout.pay(form);
		expect(api.gets).toHaveLength(3);
		expect(checkout.view!.state).toBe('PAID');
	});

	test('checks once when the payer closes the popup without paying', async () => {
		sdk.result = 'closed';
		await checkout.pay(form);
		expect(api.gets).toHaveLength(1);
		expect(checkout.view!.state).toBe('PENDING');
	});

	test('retry reopens the same order instead of creating another', async () => {
		api.status({ state: 'FAILED', reason: 'Bank declined' });
		await checkout.pay(form);
		api.status({ state: 'PAID' });
		await checkout.retry();
		expect(api.posts).toHaveLength(1);
		expect(sdk.opened).toHaveLength(2);
		expect(checkout.view!.state).toBe('PAID');
	});

	test('remembers the order so a reload can resume it, and forgets it once settled', async () => {
		api.status({ state: 'FAILED', reason: 'Bank declined' });
		await checkout.pay(form);
		expect(storage.getItem('order')).toBe('o_1');

		const reloaded = build();
		api.status({ state: 'PAID' });
		await reloaded.resume(null);
		expect(reloaded.view!.state).toBe('PAID');
		expect(storage.getItem('order')).toBeNull();
	});

	test('resumes from an order id in the return address', async () => {
		api.status({ state: 'PAID' });
		await checkout.resume('o_9');
		expect(api.gets[0]).toBe('/api/orders/o_9');
		expect(checkout.view!.state).toBe('PAID');
	});

	test('resume ignores malformed ids and does nothing without one', async () => {
		await checkout.resume('../admin');
		await checkout.resume(null);
		expect(api.gets).toHaveLength(0);
		expect(checkout.phase).toBe('form');
	});

	test('an unknown remembered order returns to the form', async () => {
		storage.setItem('order', 'o_gone');
		api.fetcher === undefined;
		const lost = new Checkout(async () => Response.json({ error: 'not_found' }, { status: 404 }), storage, sdk.leave, async () => {});
		await lost.resume(null);
		expect(lost.phase).toBe('form');
		expect(storage.getItem('order')).toBeNull();
	});

	test('a server failure keeps the form usable and reuses the key on the next try', async () => {
		api.failPost(503);
		await checkout.pay(form);
		expect(checkout.phase).toBe('error');
		expect(checkout.error).toBe('Could not start the payment. Try again.');
		api.status({ state: 'PAID' });
		await checkout.pay(form);
		expect(api.posts[1].idempotencyKey).toBe(api.posts[0].idempotencyKey);
		expect(checkout.phase).toBe('done');
	});

	test('editing the form after a server failure uses a fresh key so the old amount cannot be replayed', async () => {
		api.failPost(503);
		await checkout.pay(form);
		api.status({ state: 'PAID' });
		await checkout.pay({ ...form, amount: '100', turnstileToken: 'tok2' });
		expect(api.posts[1].idempotencyKey).not.toBe(api.posts[0].idempotencyKey);
	});

	test('a new bot-check token alone does not change the key', async () => {
		api.failPost(503);
		await checkout.pay(form);
		api.status({ state: 'PAID' });
		await checkout.pay({ ...form, turnstileToken: 'tok2' });
		expect(api.posts[1].idempotencyKey).toBe(api.posts[0].idempotencyKey);
	});

	test('a validation failure names the field and uses a fresh key next time', async () => {
		api.failPost(400, { error: 'invalid_input', field: 'phone' });
		await checkout.pay(form);
		expect(checkout.error).toBe('Check the phone number.');
		api.status({ state: 'PAID' });
		await checkout.pay(form);
		expect(api.posts[1].idempotencyKey).not.toBe(api.posts[0].idempotencyKey);
	});

	test('a rejected request tells the payer to reload', async () => {
		api.failPost(400, { error: 'request_rejected' });
		await checkout.pay(form);
		expect(checkout.error).toBe('This payment could not be started. Reload the page and try again.');
	});

	test('being offline while starting is reported, not thrown', async () => {
		const offline = new Checkout(async () => { throw new Error('offline'); }, storage, sdk.leave, async () => {});
		await offline.pay(form);
		expect(offline.phase).toBe('error');
		expect(offline.error).toBe('Could not start the payment. Try again.');
	});

	test('a status outage after paying ends as not-confirmed rather than failed or paid', async () => {
		api.statusUnavailable();
		await checkout.pay(form);
		expect(checkout.phase).toBe('done');
		expect(checkout.view).toMatchObject({ orderId: 'o_1', state: 'PENDING' });
		expect(storage.getItem('order')).toBe('o_1');
	});

	test('a popup that fails to load leaves the order resumable', async () => {
		const broken = new Checkout(api.fetcher, storage, async () => { throw new Error('blocked'); }, async () => {});
		await broken.pay(form);
		expect(broken.phase).toBe('done');
		expect(broken.view!.state).toBe('PENDING');
		expect(broken.error).toBe('The payment window could not open. Check your connection or content blocker, then press Pay again.');
	});

	test('starting over after expiry clears the order and returns to the form', async () => {
		api.status({ state: 'EXPIRED' });
		await checkout.pay(form);
		checkout.startOver();
		expect(checkout.phase).toBe('form');
		expect(checkout.view).toBeNull();
		expect(storage.getItem('order')).toBeNull();
	});

	test('leaving for a hosted page keeps the order remembered and asks nothing yet', async () => {
		sdk.result = 'left';
		await checkout.pay(form);
		expect(api.gets).toHaveLength(0);
		expect(checkout.phase).toBe('paying');
		expect(storage.getItem('order')).toBe('o_1');
	});

	test('pressing the browser back button on the hosted page brings the state back', async () => {
		sdk.result = 'left';
		await checkout.pay(form);
		await checkout.cameBack();
		expect(checkout.phase).toBe('done');
		expect(checkout.canRetry).toBe(true);
	});

	test('a failed one-shot payment starts over, an unfinished one can be reopened', async () => {
		api.launch = { kind: 'form', action: 'https://test.payu.in/_payment', fields: {}, reopens: false };
		api.status({ state: 'FAILED', reason: 'Bank declined' });
		await checkout.pay(form);
		expect(checkout.canRetry).toBe(false);
		api.status({ state: 'PENDING' });
		await checkout.recheck();
		expect(checkout.canRetry).toBe(true);
	});

	test('a damaged remembered payment is ignored', async () => {
		storage.setItem('order', 'o_1');
		storage.setItem('launch', '{oops');
		await checkout.resume(null);
		expect(checkout.canRetry).toBe(false);
	});
});
