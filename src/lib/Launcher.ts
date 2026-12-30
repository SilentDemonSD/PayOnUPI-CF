import type { Launch } from './types';

export type Departure = 'finished' | 'closed' | 'left';

type CashfreeSdk = { checkout(options: { paymentSessionId: string; redirectTarget: '_modal' }): Promise<{ error?: unknown } | null> };

type CashfreeFactory = (options: { mode: string }) => CashfreeSdk;

export class Launcher {
	private static readonly sdkAddress = 'https://sdk.cashfree.com/js/v3/cashfree.js';
	private sdk: Promise<CashfreeFactory> | null = null;

	readonly open = async (launch: Launch): Promise<Departure> => {
		if (launch.kind === 'redirect') {
			if (!launch.url.startsWith('https://')) throw new Error('unsafe address');
			location.assign(launch.url);
			return 'left';
		}
		if (launch.kind === 'form') {
			Launcher.submit(launch.action, launch.fields);
			return 'left';
		}
		const create = await this.cashfree();
		const result = await create({ mode: launch.mode }).checkout({ paymentSessionId: launch.session, redirectTarget: '_modal' });
		return result?.error ? 'closed' : 'finished';
	};

	private static submit(action: string, fields: Record<string, string>): void {
		if (!action.startsWith('https://')) throw new Error('unsafe address');
		const form = document.createElement('form');
		form.method = 'POST';
		form.action = action;
		form.hidden = true;
		for (const [name, value] of Object.entries(fields)) {
			const input = document.createElement('input');
			input.type = 'hidden';
			input.name = name;
			input.value = value;
			form.append(input);
		}
		document.body.append(form);
		form.submit();
	}

	private cashfree(): Promise<CashfreeFactory> {
		this.sdk ??= new Promise<CashfreeFactory>((resolve, reject) => {
			const script = document.createElement('script');
			script.src = Launcher.sdkAddress;
			script.onload = () => resolve((window as unknown as { Cashfree: CashfreeFactory }).Cashfree);
			script.onerror = () => {
				this.sdk = null;
				script.remove();
				reject(new Error('sdk unavailable'));
			};
			document.head.append(script);
		});
		return this.sdk;
	}
}
