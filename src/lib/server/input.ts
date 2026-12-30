import { Rupees } from '../format';

export class InputError extends Error {
	constructor(readonly field: string) {
		super(`invalid ${field}`);
	}
}

export class Money {
	static readonly minimumPaise = 100;
	private static readonly pattern = /^(\d{1,7})(?:\.(\d{1,2}))?$/;

	static toPaise(text: string): number {
		const match = Money.pattern.exec(text.trim().replaceAll(',', ''));
		if (!match) throw new InputError('amount');
		return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
	}

	static toRupees(paise: number): number {
		return paise / 100;
	}

	static format(paise: number): string {
		return Rupees.format(paise);
	}
}

export class OrderInput {
	private static readonly phonePattern = /^[6-9]\d{9}$/;
	private static readonly emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
	private static readonly uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
	private static readonly controlCharacters = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g;

	private constructor(
		readonly amountPaise: number | null,
		readonly name: string,
		readonly phone: string,
		readonly email: string | null,
		readonly note: string | null,
		readonly linkToken: string | null,
		readonly turnstileToken: string,
		readonly idempotencyKey: string
	) {}

	static parse(raw: unknown, maxPaise: number): OrderInput {
		if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new InputError('body');
		const fields = raw as Record<string, unknown>;

		const linkToken = OrderInput.optional(fields, 'linkToken', 1024);
		const amountPaise = linkToken === null ? OrderInput.amount(fields, maxPaise) : null;
		const name = OrderInput.clean(OrderInput.required(fields, 'name', 60));
		if (name.length === 0) throw new InputError('name');
		const phone = OrderInput.required(fields, 'phone', 10);
		if (!OrderInput.phonePattern.test(phone)) throw new InputError('phone');
		const email = OrderInput.optional(fields, 'email', 120);
		if (email !== null && !OrderInput.emailPattern.test(email)) throw new InputError('email');
		const rawNote = OrderInput.optional(fields, 'note', 140);
		const note = rawNote === null ? null : OrderInput.clean(rawNote) || null;
		const turnstileToken = OrderInput.required(fields, 'turnstileToken', 2048);
		const idempotencyKey = OrderInput.required(fields, 'idempotencyKey', 36);
		if (!OrderInput.uuidPattern.test(idempotencyKey)) throw new InputError('idempotencyKey');

		return new OrderInput(amountPaise, name, phone, email, note, linkToken, turnstileToken, idempotencyKey);
	}

	private static amount(fields: Record<string, unknown>, maxPaise: number): number {
		const paise = Money.toPaise(OrderInput.required(fields, 'amount', 20));
		if (paise < Money.minimumPaise || paise > maxPaise) throw new InputError('amount');
		return paise;
	}

	private static required(fields: Record<string, unknown>, field: string, maxLength: number): string {
		const value = OrderInput.optional(fields, field, maxLength);
		if (value === null) throw new InputError(field);
		return value;
	}

	private static optional(fields: Record<string, unknown>, field: string, maxLength: number): string | null {
		const value = fields[field];
		if (value === undefined || value === null) return null;
		if (typeof value !== 'string') throw new InputError(field);
		const trimmed = value.trim();
		if (trimmed.length > maxLength) throw new InputError(field);
		return trimmed.length === 0 ? null : trimmed;
	}

	private static clean(text: string): string {
		return text.replace(OrderInput.controlCharacters, '').trim();
	}
}
