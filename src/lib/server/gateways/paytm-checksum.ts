export class PaytmChecksum {
	private static readonly encoder = new TextEncoder();
	private static readonly iv = PaytmChecksum.encoder.encode('@@@@&&&&####$$$$');
	private readonly key: Promise<CryptoKey>;

	constructor(merchantKey: string) {
		this.key = crypto.subtle.importKey('raw', PaytmChecksum.encoder.encode(merchantKey), 'AES-CBC', false, ['encrypt']);
		this.key.catch(() => undefined);
	}

	async sign(body: string, salt = PaytmChecksum.salt()): Promise<string> {
		const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', PaytmChecksum.encoder.encode(`${body}|${salt}`)));
		const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') + salt;
		const sealed = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: PaytmChecksum.iv }, await this.key, PaytmChecksum.encoder.encode(hash));
		return btoa(String.fromCharCode(...new Uint8Array(sealed)));
	}

	private static salt(): string {
		return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(3))));
	}
}
