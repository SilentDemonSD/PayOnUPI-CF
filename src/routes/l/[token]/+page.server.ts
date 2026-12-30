import { error } from '@sveltejs/kit';
import { Container } from '#lib/server/container.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, setHeaders }) => {
	const container = await Container.from(url.origin);
	const link = await container.payments.describeLink(params.token, Date.now());
	if (!link) error(404, 'This payment link is not valid any more.');
	setHeaders({ 'cache-control': 'no-store' });
	const settled = link.existing && (link.existing.state === 'PAID' || link.existing.state === 'MISMATCH') ? link.existing : null;
	return { ...container.publicConfig, locked: { token: params.token, amountPaise: link.amountPaise, note: link.note }, initial: settled };
};
