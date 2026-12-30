import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import { ShieldedAdapter } from './shielded-adapter.js';

export default defineConfig({
	plugins: [
		sveltekit({
			adapter: ShieldedAdapter.wrap(adapter()),
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self', 'https://sdk.cashfree.com', 'https://challenges.cloudflare.com'],
					'frame-src': ['https://*.cashfree.com', 'https://challenges.cloudflare.com'],
					'connect-src': ['self', 'https://*.cashfree.com'],
					'img-src': ['self', 'data:'],
					'style-src': ['self', 'unsafe-inline'],
					'base-uri': ['none'],
					'form-action': ['self', 'https://*.cashfree.com', 'https://*.payu.in', 'https://*.paytmpayments.com'],
					'frame-ancestors': ['none'],
					'object-src': ['none']
				}
			}
		})
	],
	test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 20000 }
});
