export type HashName = 'SHA-512' | 'SHA-256';

export type LinkClaims = { id: string; amountPaise: number; note: string | null; expiresAt: number };

export class Base64Url {
	private static readonly pattern = /^[A-Za-z0-9_-]*$/;

	static encode(bytes: Uint8Array): string {
		let binary = '';
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
	}

	static decode(text: string): Uint8Array<ArrayBuffer> | null {
		if (text.length === 0 || !Base64Url.pattern.test(text) || text.length % 4 === 1) return null;
		return Base64Url.fromBinary(atob(text.replaceAll('-', '+').replaceAll('_', '/')));
	}

	static fromBinary(binary: string): Uint8Array<ArrayBuffer> {
		const bytes = new Uint8Array(binary.length);
		for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
		return bytes;
	}
}

export class Signer {
	static readonly minimumKeyBytes = 32;
	private static readonly encoder = new TextEncoder();

	private constructor(private readonly key: CryptoKey) {}

	static async fromBase64(key: string, hash: HashName): Promise<Signer> {
		const bytes = Base64Url.fromBinary(atob(key));
		if (bytes.length < Signer.minimumKeyBytes) throw new Error('signing key too short');
		return Signer.fromBytes(bytes, hash);
	}

	static async fromText(key: string, hash: HashName): Promise<Signer> {
		if (key.length === 0) throw new Error('signing key missing');
		return Signer.fromBytes(Signer.encoder.encode(key), hash);
	}

	private static async fromBytes(bytes: Uint8Array<ArrayBuffer>, hash: HashName): Promise<Signer> {
		return new Signer(await crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash }, false, ['sign', 'verify']));
	}

	async sign(data: string): Promise<Uint8Array<ArrayBuffer>> {
		return new Uint8Array(await crypto.subtle.sign('HMAC', this.key, Signer.encoder.encode(data)));
	}

	async verify(signature: Uint8Array<ArrayBuffer>, data: string): Promise<boolean> {
		return crypto.subtle.verify('HMAC', this.key, signature, Signer.encoder.encode(data));
	}
}

export class LinkSigner {
	static readonly maximumTokenLength = 1024;
	private static readonly encoder = new TextEncoder();
	private static readonly decoder = new TextDecoder('utf-8', { fatal: true });

	constructor(private readonly signer: Signer) {}

	async issue(claims: LinkClaims): Promise<string> {
		const payload = Base64Url.encode(LinkSigner.encoder.encode(JSON.stringify(claims)));
		return `${payload}.${Base64Url.encode(await this.signer.sign(payload))}`;
	}

	async read(token: string, nowMs: number): Promise<LinkClaims | null> {
		if (token.length > LinkSigner.maximumTokenLength) return null;
		const parts = token.split('.');
		if (parts.length !== 2) return null;
		const [payload, signatureText] = parts as [string, string];
		const signature = Base64Url.decode(signatureText);
		const payloadBytes = Base64Url.decode(payload);
		if (!signature || !payloadBytes) return null;
		if (!(await this.signer.verify(signature, payload))) return null;
		const claims = LinkSigner.parse(payloadBytes);
		return claims && claims.expiresAt >= nowMs ? claims : null;
	}

	private static parse(bytes: Uint8Array<ArrayBuffer>): LinkClaims | null {
		try {
			const value = JSON.parse(LinkSigner.decoder.decode(bytes)) as Record<string, unknown>;
			const { id, amountPaise, note, expiresAt } = value;
			if (typeof id !== 'string' || id.length === 0) return null;
			if (!Number.isSafeInteger(amountPaise) || (amountPaise as number) <= 0) return null;
			if (note !== null && typeof note !== 'string') return null;
			if (!Number.isSafeInteger(expiresAt)) return null;
			return { id, amountPaise: amountPaise as number, note, expiresAt: expiresAt as number };
		} catch {
			return null;
		}
	}
}
