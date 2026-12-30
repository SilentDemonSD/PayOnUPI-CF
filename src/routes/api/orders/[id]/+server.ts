import { json } from '@sveltejs/kit';
import { Container } from '#lib/server/container.ts';
import { ApiResponse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, url }) => {
	try {
		const container = await Container.from(url.origin);
		const view = await container.payments.refresh(params.id, Date.now(), true);
		return view ? ApiResponse.ok(view) : json({ error: 'not_found' }, { status: 404, headers: ApiResponse.headers });
	} catch (error) {
		return ApiResponse.failure(error);
	}
};
