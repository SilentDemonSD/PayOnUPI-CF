import { Theme } from '../Theme';
import type { PaymentLedger } from './ledger';

export class ThemeStore {
	static readonly freshMs = 10_000;
	private static readonly setting = 'theme';
	private cached = { theme: Theme.standard, until: 0 };

	constructor(private readonly ledger: PaymentLedger) {}

	async current(nowMs: number, latest = false): Promise<string> {
		if (!latest && nowMs < this.cached.until) return this.cached.theme;
		const saved = await this.ledger.readSetting(ThemeStore.setting).catch(() => this.cached.theme);
		return this.remember(Theme.known(saved) ? saved : Theme.standard, nowMs);
	}

	async choose(theme: unknown, nowMs: number): Promise<boolean> {
		if (!Theme.known(theme)) return false;
		await this.ledger.saveSetting(ThemeStore.setting, theme);
		this.remember(theme, nowMs);
		return true;
	}

	private remember(theme: string, nowMs: number): string {
		this.cached = { theme, until: nowMs + ThemeStore.freshMs };
		return theme;
	}
}
