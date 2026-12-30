import type { AdminSession } from './admin';

export class SecurityHeaders {
	static readonly values: Record<string, string> = {
		'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
		'x-content-type-options': 'nosniff',
		'referrer-policy': 'same-origin',
		'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(self "https://sandbox.cashfree.com" "https://api.cashfree.com" "https://payments.cashfree.com")',
		'cross-origin-opener-policy': 'same-origin-allow-popups'
	};

	static apply(response: Response): Response {
		for (const [name, value] of Object.entries(SecurityHeaders.values)) response.headers.set(name, value);
		return response;
	}
}

export class AdminGuard {
	static readonly area = '/admin';
	static readonly loginRoute = '/admin/login';

	static isPrivate(routeId: string | null): boolean {
		return routeId !== null && (routeId === AdminGuard.area || routeId.startsWith(`${AdminGuard.area}/`));
	}

	static async check(routeId: string | null, cookie: string | undefined, session: AdminSession, nowMs: number): Promise<'allow' | 'login'> {
		if (!AdminGuard.isPrivate(routeId) || routeId === AdminGuard.loginRoute) return 'allow';
		return (await session.isValid(cookie, nowMs)) ? 'allow' : 'login';
	}
}
