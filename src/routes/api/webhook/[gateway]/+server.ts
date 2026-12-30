import { Container } from '#lib/server/container.ts';
import { ApiResponse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ params, request, url }) => {
	try {
		const rawBody = await ApiResponse.boundedText(request, 65_536);
		if (rawBody === null) return new Response(null, { status: 200 });
		const container = await Container.from(url.origin);
		const handled = await container.payments.handleWebhook(params.gateway, rawBody, request.headers, url.searchParams.get('order'), Date.now());
		return new Response(null, { status: handled ? 200 : 503 });
	} catch {
		return new Response(null, { status: 503 });
	}
};
