import { Base64Url, Signer } from '../signing';

export class WebhookVerifier {
	static readonly toleranceMs = 300_000;
	private static readonly digits = /^\d{10,16}$/;

	private constructor(private readonly signer: Signer) {}

	static async create(clientSecret: string): Promise<WebhookVerifier> {
		return new WebhookVerifier(await Signer.fromText(clientSecret, 'SHA-256'));
	}

	async verify(rawBody: string, timestamp: string | null, signature: string | null, nowMs: number): Promise<boolean> {
		if (!timestamp || !signature || !WebhookVerifier.digits.test(timestamp)) return false;
		const sentAt = Number(timestamp) < 1e12 ? Number(timestamp) * 1000 : Number(timestamp);
		if (Math.abs(nowMs - sentAt) > WebhookVerifier.toleranceMs) return false;
		const tag = WebhookVerifier.decode(signature);
		return tag !== null && this.signer.verify(tag, timestamp + rawBody);
	}

	static orderId(rawBody: string): string | null {
		try {
			const id = JSON.parse(rawBody)?.data?.order?.order_id;
			return typeof id === 'string' && id.length > 0 ? id : null;
		} catch {
			return null;
		}
	}

	private static decode(signature: string): Uint8Array<ArrayBuffer> | null {
		try {
			return Base64Url.fromBinary(atob(signature));
		} catch {
			return null;
		}
	}
}
