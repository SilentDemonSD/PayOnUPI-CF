import { expect, test } from 'vitest';
import { ApiResponse } from '../src/lib/server/http';

function streamed(chunks: number, size: number): { request: Request; pulled: () => number } {
	let pulled = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (pulled === chunks) return controller.close();
			pulled++;
			controller.enqueue(new Uint8Array(size).fill(97));
		}
	});
	return { request: new Request('https://x.test', { method: 'POST', body, duplex: 'half' } as RequestInit), pulled: () => pulled };
}

test('reads a small body without a declared length', async () => {
	expect(await ApiResponse.boundedText(streamed(2, 10).request, 100)).toBe('a'.repeat(20));
});

test('stops reading an oversized body that declares no length', async () => {
	const big = streamed(1000, 1024);
	expect(await ApiResponse.boundedText(big.request, 4096)).toBeNull();
	expect(big.pulled()).toBeLessThan(20);
});
