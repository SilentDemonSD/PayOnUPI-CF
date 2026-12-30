export class TurnstileVerifier {
	static readonly endpoint = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

	constructor(
		private readonly secret: string,
		private readonly fetcher: typeof fetch = (input, init) => fetch(input, init)
	) {}

	async verify(token: string, ip: string | null): Promise<boolean> {
		if (token.length === 0) return false;
		const form = new URLSearchParams({ secret: this.secret, response: token });
		if (ip) form.set('remoteip', ip);
		try {
			const response = await this.fetcher(TurnstileVerifier.endpoint, {
				method: 'POST',
				headers: { 'content-type': 'application/x-www-form-urlencoded' },
				body: form.toString(),
				signal: AbortSignal.timeout(5000)
			});
			if (!response.ok) return false;
			const result = (await response.json()) as { success?: unknown };
			return result.success === true;
		} catch {
			return false;
		}
	}
}
