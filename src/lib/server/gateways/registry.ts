import { Cashfree } from './cashfree';
import { Easebuzz } from './easebuzz';
import { Gateway, GatewayError, type GatewayMode, type GatewayOptions, type Settings } from './gateway';
import { Instamojo } from './instamojo';
import { Paytm } from './paytm';
import { PayU } from './payu';
import { PhonePe } from './phonepe';
import { Razorpay } from './razorpay';
import { Stripe } from './stripe';

type GatewayClass = { new (options: GatewayOptions): Gateway; readonly settings: readonly string[] };

export class GatewayRegistry {
	static readonly known: Readonly<Record<string, GatewayClass>> = {
		cashfree: Cashfree,
		razorpay: Razorpay,
		phonepe: PhonePe,
		payu: PayU,
		paytm: Paytm,
		stripe: Stripe,
		easebuzz: Easebuzz,
		instamojo: Instamojo
	};

	private constructor(
		readonly active: Gateway,
		private readonly connected: ReadonlyMap<string, Gateway>
	) {}

	static connect(settings: Settings, fetcher?: typeof fetch): GatewayRegistry {
		const chosen = settings.GATEWAY ?? '';
		const selected = Object.hasOwn(GatewayRegistry.known, chosen) ? GatewayRegistry.known[chosen] : undefined;
		if (!selected) throw new Error(`GATEWAY must be one of: ${Object.keys(GatewayRegistry.known).join(', ')}`);
		const missing = selected.settings.filter((name) => !settings[name]);
		if (missing.length > 0) throw new Error(`${missing.join(', ')} is not configured`);
		const mode = GatewayRegistry.mode(settings);
		const connected = new Map(
			Object.entries(GatewayRegistry.known)
				.filter(([, gateway]) => gateway.settings.every((name) => settings[name]))
				.map(([id, Connected]) => [id, new Connected({ settings, mode, fetcher })])
		);
		return new GatewayRegistry(connected.get(chosen) as Gateway, connected);
	}

	static of(...gateways: [Gateway, ...Gateway[]]): GatewayRegistry {
		return new GatewayRegistry(gateways[0], new Map(gateways.map((gateway) => [gateway.id, gateway])));
	}

	get(id: string): Gateway {
		const gateway = this.connected.get(id);
		if (!gateway) throw new GatewayError(id, 503);
		return gateway;
	}

	find(id: string): Gateway | null {
		return this.connected.get(id) ?? null;
	}

	private static mode(settings: Settings): GatewayMode {
		const mode = settings.GATEWAY_MODE;
		if (mode !== 'sandbox' && mode !== 'production') throw new Error('GATEWAY_MODE must be sandbox or production');
		const testKeys = settings.CASHFREE_CLIENT_ID?.startsWith('TEST') || settings.RAZORPAY_KEY_ID?.startsWith('rzp_test_') || /^(sk|rk)_test_/.test(settings.STRIPE_SECRET_KEY ?? '');
		if (mode === 'production' && testKeys) throw new Error('test credentials in production mode');
		return mode;
	}
}
