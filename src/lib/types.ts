export type OrderState = 'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'MISMATCH';

export type Launch =
	| { kind: 'cashfree'; session: string; mode: 'sandbox' | 'production'; reopens: boolean }
	| { kind: 'redirect'; url: string; reopens: boolean }
	| { kind: 'form'; action: string; fields: Record<string, string>; reopens: boolean };

export type PublicConfig = {
	payee: string;
	photo: string | null;
	contact: string | null;
	siteKey: string;
	processor: string;
	needsEmail: boolean;
};

export type InvoiceView = {
	processor: string;
	orderId: string;
	amountPaise: number;
	payerName: string;
	note: string | null;
	method: string | null;
	reference: string | null;
	paidAt: string | null;
};

export type OrderView = {
	orderId: string;
	state: OrderState;
	amountPaise: number;
	reason: string | null;
	reference: string | null;
	paidAt: string | null;
};
