import { error } from '@sveltejs/kit';
import { Container } from '#lib/server/container.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, setHeaders }) => {
	const container = await Container.from(url.origin);
	const invoice = await container.payments.invoice(params.id);
	if (!invoice) error(404, 'There is no paid invoice at this address.');
	setHeaders({ 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' });
	return { payee: container.publicConfig.payee, invoice };
};
