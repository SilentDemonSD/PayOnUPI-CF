import type { Launch } from '../../types';

export type GatewayMode = 'sandbox' | 'production';

export type Settings = Readonly<Record<string, string>>;

export type AttemptStatus = 'SUCCESS' | 'FAILED' | 'PENDING';

export type Attempt = {
	paymentId: string;
	status: AttemptStatus;
	amountPaise: number;
	method: string | null;
	message: string | null;
	bankReference: string | null;
	paidAt: string | null;
};

export type NewOrder = {
	orderId: string;
	amountPaise: number;
	customerId: string;
	phone: string;
	name: string;
	email: string | null;
	note: string | null;
	createdAt: number;
	expiresAt: number;
	returnUrl: string;
	notifyUrl: string;
	idempotencyKey: string;
};

export type OrderRef = { orderId: string; reference: string; expiresAt: number };

export type Opened = { reference: string; launch: Launch; expiresAt: number };

export type Reading = { status: 'OPEN' | 'PAID' | 'CLOSED'; amountPaise: number; attempts: Attempt[] };

export type Notice = { orderId: string; signed: boolean };

export class GatewayError extends Error {
	constructor(
		readonly gateway: string,
		readonly status: number
	) {
		super(`${gateway} request failed with ${status}`);
	}

	get refused(): boolean {
		return this.status >= 400 && this.status < 500 && ![401, 403, 408, 429].includes(this.status);
	}
}

type Call = { method?: 'GET' | 'POST' | 'PATCH'; headers?: Record<string, string>; json?: unknown; form?: Record<string, string>; text?: string };

export type GatewayOptions = { settings: Settings; mode: GatewayMode; fetcher?: typeof fetch; timeoutMs?: number };

export type Fields = Record<string, unknown>;

export abstract class Gateway {
	static readonly graceMs = 1_800_000;
	private static readonly encoder = new TextEncoder();

	abstract readonly id: string;
	abstract readonly label: string;
	readonly needsEmail: boolean = false;
	readonly minimumPaise: number = 100;

	protected readonly settings: Settings;
	protected readonly mode: GatewayMode;
	private readonly fetcher: typeof fetch;
	private readonly timeoutMs: number;

	constructor(options: GatewayOptions) {
		this.settings = options.settings;
		this.mode = options.mode;
		this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init));
		this.timeoutMs = options.timeoutMs ?? 8000;
	}

	abstract open(order: NewOrder): Promise<Opened>;

	abstract read(order: OrderRef, nowMs: number): Promise<Reading>;

	abstract notice(rawBody: string, headers: Headers, nowMs: number): Promise<Notice | null>;

	async cancel(_order: OrderRef): Promise<void> {
		throw new GatewayError(this.id, 405);
	}

	protected setting(name: string): string {
		return this.settings[name] ?? '';
	}

	protected failure(status = 502): GatewayError {
		return new GatewayError(this.id, status);
	}

	protected async call(url: string, call: Call = {}): Promise<Fields> {
		const headers: Record<string, string> = { accept: 'application/json', ...call.headers };
		let body: string | undefined = call.text;
		if (call.json !== undefined) body = JSON.stringify(call.json);
		if (call.form) {
			body = new URLSearchParams(call.form).toString();
			headers['content-type'] = 'application/x-www-form-urlencoded';
		} else if (body !== undefined) headers['content-type'] = 'application/json';

		let response: Response;
		try {
			response = await this.fetcher(url, { method: call.method ?? (body === undefined ? 'GET' : 'POST'), headers, body, signal: AbortSignal.timeout(this.timeoutMs) });
		} catch {
			throw this.failure(504);
		}
		if (!response.ok) throw this.failure(response.status);
		const parsed = await response.json().catch(() => null);
		if (typeof parsed !== 'object' || parsed === null) throw this.failure();
		return parsed as Fields;
	}

	protected paise(value: unknown): number {
		if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw this.failure();
		return value;
	}

	protected rupees(value: unknown): number {
		const amount = typeof value === 'string' && /^\d{1,9}(\.\d+)?$/.test(value) ? Number(value) : value;
		if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) throw this.failure();
		return Math.round(amount * 100);
	}

	protected required(value: unknown): string {
		const text = Gateway.text(value);
		if (text === null) throw this.failure();
		return text;
	}

	protected secureUrl(value: unknown): string {
		const text = this.required(value);
		if (!text.startsWith('https://')) throw this.failure();
		return text;
	}

	protected static decimal(paise: number): string {
		return (paise / 100).toFixed(2);
	}

	protected static fields(value: unknown): Fields {
		return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
	}

	protected static list(value: unknown): Fields[] {
		return Array.isArray(value) ? value.map(Gateway.fields) : [];
	}

	protected static text(value: unknown): string | null {
		if (typeof value === 'number') return String(value);
		return typeof value === 'string' && value.length > 0 ? value : null;
	}

	protected static moment(epoch: unknown, unitMs: 1 | 1000): string | null {
		return typeof epoch === 'number' && Number.isFinite(epoch) ? new Date(epoch * unitMs).toISOString() : null;
	}

	protected static clock(value: unknown, zone: '+05:30' | 'Z'): string | null {
		const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/.exec(typeof value === 'string' ? value : '');
		return match ? `${match[1]}T${match[2]}${zone}` : null;
	}

	protected static parse(rawBody: string): Fields {
		try {
			return Gateway.fields(JSON.parse(rawBody));
		} catch {
			return Object.fromEntries(new URLSearchParams(rawBody));
		}
	}

	protected static plain(text: string, longest: number): string {
		return text.normalize('NFKD').replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, longest);
	}

	protected static lapsed(order: OrderRef, attempts: Attempt[], nowMs: number): boolean {
		return nowMs > order.expiresAt + Gateway.graceMs && attempts.every((attempt) => attempt.status === 'FAILED');
	}

	protected static async digest(algorithm: 'SHA-256' | 'SHA-512', text: string): Promise<string> {
		return Gateway.hex(await crypto.subtle.digest(algorithm, Gateway.encoder.encode(text)));
	}

	protected static async signedWith(secret: string, message: string, tagHex: string | null): Promise<boolean> {
		if (!tagHex || !/^[0-9a-f]{64}$/.test(tagHex)) return false;
		const key = await crypto.subtle.importKey('raw', Gateway.encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
		const tag = Uint8Array.from(tagHex.match(/../g) as string[], (pair) => parseInt(pair, 16));
		return crypto.subtle.verify('HMAC', key, tag, Gateway.encoder.encode(message));
	}

	protected static hex(buffer: ArrayBuffer): string {
		return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
	}
}
