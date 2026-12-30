const gatewayPost = /^\/api\/(webhook|return)\//;

export class OpenPosts {
	static matches(method, pathname) {
		return method === 'POST' && gatewayPost.test(pathname);
	}

	static admit(request) {
		if (!OpenPosts.matches(request.method, new URL(request.url).pathname)) return request;
		const headers = new Headers(request.headers);
		headers.set('content-type', 'application/octet-stream');
		return new Request(request, { headers });
	}
}
