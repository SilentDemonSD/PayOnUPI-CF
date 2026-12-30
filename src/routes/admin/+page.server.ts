import { fail, redirect } from '@sveltejs/kit';
import { AdminSession } from '#lib/server/admin.ts';
import { Container } from '#lib/server/container.ts';
import { InputError } from '#lib/server/input.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const container = await Container.from(url.origin);
	const [dashboard, theme] = await Promise.all([
		container.console.dashboard({ state: url.searchParams.get('state'), before: url.searchParams.get('before') }, Date.now()),
		container.themes.current(Date.now(), true)
	]);
	return { ...dashboard, theme };
};

export const actions: Actions = {
	createLink: async ({ request, url }) => {
		const form = await request.formData();
		const text = (name: string) => {
			const value = form.get(name);
			return typeof value === 'string' ? value : undefined;
		};
		const container = await Container.from(url.origin);
		try {
			const made = await container.console.createLink({ amount: text('amount'), note: text('note'), hours: text('hours'), singleUse: text('singleUse') }, Date.now());
			return { created: made.url };
		} catch (error) {
			if (error instanceof InputError) return fail(400, { field: error.field });
			throw error;
		}
	},
	revokeLink: async ({ request, url }) => {
		const id = (await request.formData()).get('id');
		const container = await Container.from(url.origin);
		if (typeof id !== 'string' || id.length > 64) return fail(400, { field: 'link' });
		return { stillOpen: (await container.console.revokeLink(id, Date.now())).stillOpen };
	},
	setTheme: async ({ request, url }) => {
		const theme = (await request.formData()).get('theme');
		const container = await Container.from(url.origin);
		if (!(await container.themes.choose(theme, Date.now()))) return fail(400, { field: 'theme' });
	},
	logout: async ({ cookies }) => {
		cookies.delete(AdminSession.cookieName, { path: '/' });
		redirect(303, '/admin/login');
	}
};
