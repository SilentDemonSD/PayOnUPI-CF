import { env } from 'cloudflare:workers';
import type { PublicConfig } from '../types';
import { AdminSession } from './admin';
import { AdminConsole } from './console';
import { GatewayRegistry } from './gateways/registry';
import type { Settings } from './gateways/gateway';
import { PaymentLedger } from './ledger';
import { PaymentService } from './payments';
import { LinkSigner, Signer } from './signing';
import { ThemeStore } from './themes';
import { TurnstileVerifier } from './turnstile';

export class Container {
	private static readonly instances = new Map<string, Promise<Container>>();
	private static readonly required = ['LINK_SIGNING_KEY', 'SESSION_KEY', 'ADMIN_KEY', 'TURNSTILE_SECRET', 'TURNSTILE_SITE_KEY', 'PAYEE_NAME'] as const;

	private constructor(
		readonly payments: PaymentService,
		readonly admin: AdminSession,
		readonly console: AdminConsole,
		readonly themes: ThemeStore,
		readonly maxPaise: number,
		readonly publicConfig: PublicConfig
	) {}

	static from(origin: string): Promise<Container> {
		let instance = Container.instances.get(origin);
		if (!instance) {
			instance = Container.build(origin);
			Container.instances.set(origin, instance);
			instance.catch(() => Container.instances.delete(origin));
		}
		return instance;
	}

	private static async build(origin: string): Promise<Container> {
		if (!env.DB) throw new Error('database binding missing');
		for (const name of Container.required) if (!env[name]) throw new Error(`${name} is not configured`);
		const maxRupees = Number(env.MAX_AMOUNT_RUPEES || '100000');
		if (!Number.isSafeInteger(maxRupees) || maxRupees < 1 || maxRupees > 9_999_999) throw new Error('MAX_AMOUNT_RUPEES is invalid');

		const gateways = GatewayRegistry.connect(env as unknown as Settings);
		const [linkSigner, sessionSigner] = await Promise.all([Signer.fromBase64(env.LINK_SIGNING_KEY, 'SHA-512'), Signer.fromBase64(env.SESSION_KEY, 'SHA-512')]);
		const ledger = new PaymentLedger(env.DB);
		const links = new LinkSigner(linkSigner);
		const turnstile = new TurnstileVerifier(env.TURNSTILE_SECRET);
		const maxPaise = maxRupees * 100;
		const payments = new PaymentService({ gateways, ledger, links, turnstile, maxPaise, origin });
		const admin = new AdminSession(sessionSigner, env.ADMIN_KEY, ledger);
		const adminConsole = new AdminConsole({ admin, ledger, links, turnstile, payments, minimumPaise: gateways.active.minimumPaise, maxPaise, origin });
		return new Container(payments, admin, adminConsole, new ThemeStore(ledger), maxPaise, {
			payee: env.PAYEE_NAME,
			photo: env.PAYEE_PHOTO || null,
			contact: env.PAYEE_CONTACT || null,
			siteKey: env.TURNSTILE_SITE_KEY,
			processor: gateways.active.label,
			needsEmail: gateways.active.needsEmail
		});
	}
}
