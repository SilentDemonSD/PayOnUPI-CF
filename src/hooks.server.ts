import type { Handle } from '@sveltejs/kit/hooks';
import { Theme } from '#lib/Theme.ts';
import { AdminSession } from '#lib/server/admin.ts';
import { Container } from '#lib/server/container.ts';
import { AdminGuard, SecurityHeaders } from '#lib/server/guard.ts';

export const handle: Handle = async ({ event, resolve }) => {
	const routeId = event.route.id;
	if (AdminGuard.isPrivate(routeId)) {
		const container = await Container.from(event.url.origin);
		const verdict = await AdminGuard.check(routeId, event.cookies.get(AdminSession.cookieName), container.admin, Date.now());
		if (verdict === 'login') return SecurityHeaders.apply(new Response(null, { status: 303, headers: { location: AdminGuard.loginRoute, 'cache-control': 'no-store' } }));
	}
	const response = SecurityHeaders.apply(
		await resolve(event, {
			transformPageChunk: async ({ html }) => {
				if (!html.includes('%theme%')) return html;
				const container = await Container.from(event.url.origin).catch(() => null);
				return html.replace('%theme%', (await container?.themes.current(Date.now())) ?? Theme.standard);
			}
		})
	);
	if (AdminGuard.isPrivate(routeId)) response.headers.set('cache-control', 'no-store');
	return response;
};
