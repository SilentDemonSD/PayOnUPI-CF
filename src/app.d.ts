import type { D1Database } from '@cloudflare/workers-types';

declare global {
	interface Env {
		DB: D1Database;
		LINK_SIGNING_KEY: string;
		SESSION_KEY: string;
		ADMIN_KEY: string;
		TURNSTILE_SECRET: string;
		TURNSTILE_SITE_KEY: string;
		PAYEE_NAME: string;
		PAYEE_PHOTO?: string;
		PAYEE_CONTACT?: string;
		MAX_AMOUNT_RUPEES?: string;
	}
}

export {};
