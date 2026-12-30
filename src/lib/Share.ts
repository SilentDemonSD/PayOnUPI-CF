export type ShareOutcome = 'shared' | 'copied' | 'dismissed';

export class Share {
	static async send(data: { title: string; text: string; url: string }): Promise<ShareOutcome> {
		if (typeof navigator.share === 'function') {
			try {
				await navigator.share(data);
				return 'shared';
			} catch (failure) {
				if ((failure as Error).name === 'AbortError') return 'dismissed';
			}
		}
		try {
			await navigator.clipboard.writeText(data.url);
			return 'copied';
		} catch {
			return 'dismissed';
		}
	}
}
