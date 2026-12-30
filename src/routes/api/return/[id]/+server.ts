import { Container } from '#lib/server/container.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url }) => {
	const container = await Container.from(url.origin);
	return new Response(null, { status: 303, headers: { location: await container.payments.returnPath(params.id, Date.now()), 'cache-control': 'no-store' } });
};

export const POST = GET;
