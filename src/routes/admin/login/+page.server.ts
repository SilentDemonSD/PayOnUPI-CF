import { fail, redirect } from '@sveltejs/kit';
import { AdminSession } from '#lib/server/admin.ts';
import { Container } from '#lib/server/container.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const container = await Container.from(url.origin);
	return { siteKey: container.publicConfig.siteKey };
};

export const actions: Actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const form = await request.formData();
		const container = await Container.from(url.origin);
		const cookie = await container.console.login(String(form.get('key') ?? ''), String(form.get('cf-turnstile-response') ?? ''), getClientAddress(), Date.now());
		if (!cookie) return fail(400, { failed: true });
		cookies.set(AdminSession.cookieName, cookie, AdminSession.cookieOptions);
		redirect(303, '/admin');
	}
};
