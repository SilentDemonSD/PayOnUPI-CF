export type RecordedCall = { url: string; method: string; headers: Record<string, string>; body: any };

export class FakeCashfree {
	calls: RecordedCall[] = [];
	private createStatus = 200;
	private orderStatus = 'ACTIVE';
	private orderAmount: number | null = null;
	private paymentList: unknown[] = [];
	private next: { status: number; body: unknown } | null = null;
	private hanging = false;
	private amounts = new Map<string, number>();

	get createCalls(): number {
		return this.calls.filter((call) => call.method === 'POST').length;
	}

	get terminateCalls(): RecordedCall[] {
		return this.calls.filter((call) => call.method === 'PATCH');
	}

	get getCalls(): number {
		return this.calls.filter((call) => call.method === 'GET').length;
	}

	respond(status: number, body: unknown): void {
		this.next = { status, body };
	}

	hang(): void {
		this.hanging = true;
	}

	createFails(status: number): void {
		this.createStatus = status;
	}

	createWorks(): void {
		this.createStatus = 200;
	}

	order(status: string, amountPaise: number | null = null): void {
		this.orderStatus = status;
		this.orderAmount = amountPaise;
	}

	payments(list: unknown[]): void {
		this.paymentList = list;
	}

	readonly fetcher: typeof fetch = async (input, init) => {
		const url = String(input);
		const method = init?.method ?? 'GET';
		const headers = Object.fromEntries(new Headers(init?.headers).entries());
		const body = init?.body ? JSON.parse(String(init.body)) : null;
		this.calls.push({ url, method, headers, body });

		if (this.hanging) {
			this.hanging = false;
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
			});
		}
		if (this.next) {
			const { status, body: payload } = this.next;
			this.next = null;
			return Response.json(payload, { status });
		}
		if (method === 'PATCH') {
			this.orderStatus = 'TERMINATED';
			return Response.json({ order_status: 'TERMINATED' });
		}
		if (method === 'POST') {
			if (this.createStatus !== 200) return Response.json({ message: 'nope' }, { status: this.createStatus });
			this.amounts.set(body.order_id, Math.round(body.order_amount * 100));
			return Response.json({ order_id: body.order_id, payment_session_id: `session_${body.order_id}`, order_status: 'ACTIVE' });
		}
		if (url.endsWith('/payments')) return Response.json(this.paymentList);
		const orderId = url.split('/').pop() as string;
		const paise = this.orderAmount ?? this.amounts.get(orderId) ?? 0;
		return Response.json({ order_id: orderId, order_status: this.orderStatus, order_amount: paise / 100 });
	};
}
