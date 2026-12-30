export class AccessToken {
	private static readonly marginMs = 60_000;
	private value: string | null = null;
	private expiresAt = 0;
	private pending: Promise<string> | null = null;

	constructor(private readonly obtain: () => Promise<{ value: string; expiresAt: number }>) {}

	get(): Promise<string> {
		if (this.value !== null && Date.now() < this.expiresAt - AccessToken.marginMs) return Promise.resolve(this.value);
		this.pending ??= this.renew().finally(() => (this.pending = null));
		return this.pending;
	}

	private async renew(): Promise<string> {
		const fresh = await this.obtain();
		this.value = fresh.value;
		this.expiresAt = fresh.expiresAt;
		return fresh.value;
	}
}
