import type { PaymentLedger } from './ledger';
import { Base64Url, type Signer } from './signing';

export class AdminSession {
	static readonly cookieName = '__Host-admin';
	static readonly lifetimeMs = 28_800_000;
	static readonly lockoutWindowMs = 900_000;
	static readonly lockoutFailures = 5;
	static readonly minimumKeyLength = 32;
	static readonly cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: 28_800 } as const;
	private static readonly cookiePattern = /^(\d{1,16})\.([A-Za-z0-9_-]{20,200})$/;

	constructor(
		private readonly signer: Signer,
		private readonly adminKey: string,
		private readonly ledger: PaymentLedger
	) {
		if (adminKey.length < AdminSession.minimumKeyLength) throw new Error('admin key too short');
	}

	private static network(address: string): string {
		if (!address.includes(':')) return address;
		const [head, tail] = address.toLowerCase().split('::');
		const left = head ? head.split(':') : [];
		const right = tail ? tail.split(':') : [];
		const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
		return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
	}

	async login(candidate: string, address: string, nowMs: number): Promise<string | null> {
		const ip = AdminSession.network(address);
		const failures = await this.ledger.loginFailuresSince(ip, nowMs - AdminSession.lockoutWindowMs);
		if (failures >= AdminSession.lockoutFailures) return null;
		const matches = await this.signer.verify(await this.signer.sign(AdminSession.keyMessage(this.adminKey)), AdminSession.keyMessage(candidate));
		if (!matches) {
			await this.ledger.recordLoginFailure(ip, nowMs);
			return null;
		}
		const expiresAt = nowMs + AdminSession.lifetimeMs;
		return `${expiresAt}.${Base64Url.encode(await this.signer.sign(AdminSession.sessionMessage(expiresAt)))}`;
	}

	async isValid(cookie: string | undefined, nowMs: number): Promise<boolean> {
		const match = cookie ? AdminSession.cookiePattern.exec(cookie) : null;
		if (!match) return false;
		const expiresAt = Number(match[1]);
		const tag = Base64Url.decode(match[2] as string);
		if (!tag || expiresAt < nowMs) return false;
		return this.signer.verify(tag, AdminSession.sessionMessage(expiresAt));
	}

	private static keyMessage(key: string): string {
		return `admin-key:${key}`;
	}

	private static sessionMessage(expiresAt: number): string {
		return `admin-session:${expiresAt}`;
	}
}
