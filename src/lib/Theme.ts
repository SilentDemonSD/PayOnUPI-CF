export class Theme {
	static readonly standard = 'orange';
	static readonly names: Readonly<Record<string, string>> = {
		orange: 'Orange',
		red: 'Red',
		gold: 'Gold',
		green: 'Green',
		teal: 'Teal',
		cyan: 'Cyan',
		blue: 'Blue',
		violet: 'Violet',
		magenta: 'Magenta',
		silver: 'Silver'
	};

	static known(id: unknown): id is string {
		return typeof id === 'string' && Object.hasOwn(Theme.names, id);
	}
}
