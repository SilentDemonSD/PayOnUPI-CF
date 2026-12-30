export class Rupees {
	private static readonly formatter = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	private static readonly typed = /^(\d{1,7})(?:\.(\d{1,2}))?$/;
	private static readonly clock = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

	static format(paise: number): string {
		return Rupees.formatter.format(paise / 100);
	}

	static preview(typed: string): string | null {
		const match = Rupees.typed.exec(typed.trim().replaceAll(',', ''));
		if (!match) return null;
		const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
		return paise > 0 ? Rupees.format(paise) : null;
	}

	static when(moment: string | number | null): string {
		if (moment === null) return '';
		const date = new Date(moment);
		return Number.isNaN(date.getTime()) ? '' : Rupees.clock.format(date);
	}
}

export class Method {
	static name(method: string | null | undefined): string {
		const words = (method ?? '').replaceAll('_', ' ').toLowerCase();
		if (words.length <= 3) return words.toUpperCase();
		return words.replace(/\bupi\b/g, 'UPI').replace(/^./, (first) => first.toUpperCase());
	}
}
