import { Container } from '#lib/server/container.ts';
import { ApiResponse } from '#lib/server/http.ts';
import { InputError, OrderInput } from '#lib/server/input.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, url, getClientAddress }) => {
	try {
		const text = await ApiResponse.boundedText(request, 8192);
		if (text === null) throw new InputError('body');
		let raw: unknown;
		try {
			raw = JSON.parse(text);
		} catch {
			throw new InputError('body');
		}
		const container = await Container.from(url.origin);
		const input = OrderInput.parse(raw, container.maxPaise);
		return ApiResponse.ok(await container.payments.start(input, getClientAddress(), Date.now()));
	} catch (error) {
		return ApiResponse.failure(error);
	}
};
