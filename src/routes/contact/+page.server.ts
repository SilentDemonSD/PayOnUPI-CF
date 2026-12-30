import { Container } from '#lib/server/container.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const container = await Container.from(url.origin);
	return container.publicConfig;
};
