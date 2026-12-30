import type { Departure } from './Launcher';
import type { Launch, OrderView } from './types';

export type CheckoutPhase = 'form' | 'creating' | 'paying' | 'checking' | 'done' | 'error';

export type CheckoutStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class Checkout {
	static readonly maximumChecks = 10;
	static readonly checksAfterReturn = 4;
	private static readonly delays = [2000, 2000, 4000];
	private static readonly longestDelay = 8000;
	private static readonly orderIdPattern = /^o_[a-z0-9]{1,40}$/;
	private static readonly settled: ReadonlySet<string> = new Set(['PAID', 'EXPIRED', 'MISMATCH']);
	private static readonly fieldNames: Record<string, string> = { amount: 'amount', name: 'name', phone: 'phone number', email: 'email address', note: 'note' };

	phase = $state<CheckoutPhase>('form');
	view = $state<OrderView | null>(null);
	error = $state<string | null>(null);

	private orderId: string | null = null;
	private launch: Launch | null = null;
	private amountPaise = 0;
	private idempotencyKey = crypto.randomUUID();
	private lastSubmission: string | null = null;

	constructor(
		private readonly api: typeof fetch,
		private readonly storage: CheckoutStorage,
		private readonly leave: (launch: Launch) => Promise<Departure>,
		private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
	) {}

	get canRetry(): boolean {
		if (this.launch === null || this.view === null) return false;
		return this.view.state === 'PENDING' || (this.view.state === 'FAILED' && this.launch.reopens);
	}

	async pay(form: Record<string, string>): Promise<void> {
		if (this.phase !== 'form' && this.phase !== 'error') return;
		this.phase = 'creating';
		this.error = null;
		const submission = JSON.stringify({ ...form, turnstileToken: undefined });
		if (this.lastSubmission !== null && this.lastSubmission !== submission) this.idempotencyKey = crypto.randomUUID();
		this.lastSubmission = submission;

		let response: Response;
		try {
			response = await this.api('/api/orders', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...form, idempotencyKey: this.idempotencyKey })
			});
		} catch {
			return this.fail('Could not start the payment. Try again.');
		}
		if (!response.ok) {
			const body = (await response.json().catch(() => ({}))) as { error?: string; field?: string };
			if (response.status >= 400 && response.status < 500) this.idempotencyKey = crypto.randomUUID();
			if (body.error === 'invalid_input') return this.fail(`Check the ${Checkout.fieldNames[body.field ?? ''] ?? 'details'}.`);
			if (body.error === 'request_rejected') return this.fail('This payment could not be started. Reload the page and try again.');
			return this.fail('Could not start the payment. Try again.');
		}

		const started = (await response.json()) as { orderId: string; launch: Launch; amountPaise: number };
		this.orderId = started.orderId;
		this.launch = started.launch;
		this.amountPaise = started.amountPaise;
		this.storage.setItem('order', started.orderId);
		this.storage.setItem('launch', JSON.stringify(started.launch));
		await this.open();
	}

	async retry(): Promise<void> {
		if (this.phase !== 'done' || !this.canRetry) return;
		await this.open();
	}

	async recheck(): Promise<void> {
		if (this.phase !== 'done' || !this.orderId) return;
		await this.check(1);
	}

	async resume(orderIdFromAddress: string | null): Promise<void> {
		if (this.phase !== 'form') return;
		const remembered = this.storage.getItem('order');
		const orderId = orderIdFromAddress ?? remembered;
		if (!orderId || !Checkout.orderIdPattern.test(orderId)) return;
		this.orderId = orderId;
		this.launch = this.rememberedLaunch(orderId);
		await this.check(orderIdFromAddress ? Checkout.checksAfterReturn : 1);
	}

	async cameBack(): Promise<void> {
		if (this.phase === 'paying' && this.orderId) await this.check(1);
	}

	adopt(view: OrderView): void {
		this.orderId = view.orderId;
		this.amountPaise = view.amountPaise;
		this.launch = this.rememberedLaunch(view.orderId);
		this.view = view;
		this.phase = 'done';
	}

	startOver(): void {
		this.forget();
		this.orderId = null;
		this.launch = null;
		this.view = null;
		this.error = null;
		this.idempotencyKey = crypto.randomUUID();
		this.lastSubmission = null;
		this.phase = 'form';
	}

	private async open(): Promise<void> {
		this.phase = 'paying';
		this.error = null;
		let checks = Checkout.maximumChecks;
		try {
			const departure = await this.leave(this.launch as Launch);
			if (departure === 'left') return;
			if (departure === 'closed') checks = 1;
		} catch {
			this.error = 'The payment window could not open. Check your connection or content blocker, then press Pay again.';
			checks = 1;
		}
		await this.check(checks);
	}

	private async check(maximumChecks: number): Promise<void> {
		this.phase = 'checking';
		let latest: OrderView | null = null;
		for (let attempt = 0; attempt < maximumChecks; attempt++) {
			if (attempt > 0) await this.sleep(Checkout.delays[attempt - 1] ?? Checkout.longestDelay);
			const outcome = await this.fetchView();
			if (outcome === 'missing') return this.startOver();
			if (outcome) latest = outcome;
			if (latest && latest.state !== 'PENDING') break;
		}
		this.view = latest ?? { orderId: this.orderId as string, state: 'PENDING', amountPaise: this.amountPaise, reason: null, reference: null, paidAt: null };
		this.amountPaise = this.view.amountPaise;
		if (Checkout.settled.has(this.view.state)) this.forget();
		this.phase = 'done';
	}

	private async fetchView(): Promise<OrderView | 'missing' | null> {
		try {
			const response = await this.api(`/api/orders/${this.orderId}`);
			if (response.status === 404) return 'missing';
			return response.ok ? ((await response.json()) as OrderView) : null;
		} catch {
			return null;
		}
	}

	private rememberedLaunch(orderId: string): Launch | null {
		if (this.storage.getItem('order') !== orderId) return null;
		try {
			return JSON.parse(this.storage.getItem('launch') ?? 'null') as Launch | null;
		} catch {
			return null;
		}
	}

	private fail(message: string): void {
		this.error = message;
		this.phase = 'error';
	}

	private forget(): void {
		this.storage.removeItem('order');
		this.storage.removeItem('launch');
	}
}
