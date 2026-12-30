import { json } from '@sveltejs/kit';
import { GatewayError } from './gateways/gateway';
import { InputError } from './input';
import { Rejected } from './payments';

export class ApiResponse {
	static readonly headers = { 'cache-control': 'no-store' };

	static ok(body: unknown): Response {
		return json(body, { headers: ApiResponse.headers });
	}

	static failure(error: unknown): Response {
		if (error instanceof InputError) return json({ error: 'invalid_input', field: error.field }, { status: 400, headers: ApiResponse.headers });
		if (error instanceof Rejected) return json({ error: 'request_rejected' }, { status: 400, headers: ApiResponse.headers });
		if (error instanceof GatewayError) console.error(error.message);
		if (error instanceof GatewayError && error.refused) return json({ error: 'try_again' }, { status: 409, headers: ApiResponse.headers });
		if (error instanceof GatewayError) return json({ error: 'try_again' }, { status: 503, headers: ApiResponse.headers });
		return json({ error: 'try_again' }, { status: 500, headers: ApiResponse.headers });
	}

	static async boundedText(request: Request, maxBytes: number): Promise<string | null> {
		const declared = Number(request.headers.get('content-length') ?? '0');
		if (declared > maxBytes) return null;
		if (!request.body) return '';
		const reader = request.body.getReader();
		const decoder = new TextDecoder();
		let received = 0;
		let text = '';
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return text + decoder.decode();
			received += value.byteLength;
			if (received > maxBytes) {
				await reader.cancel();
				return null;
			}
			text += decoder.decode(value, { stream: true });
		}
	}
}
