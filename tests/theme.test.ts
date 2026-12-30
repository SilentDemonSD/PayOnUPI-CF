import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { Theme } from '../src/lib/Theme';
import { PaymentLedger } from '../src/lib/server/ledger';
import { ThemeStore } from '../src/lib/server/themes';
import { freshDb } from './d1';

const luminance = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((at) => {
		const part = parseInt(hex.slice(at, at + 2), 16) / 255;
		return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('ThemeStore', () => {
	let ledger: PaymentLedger;
	let store: ThemeStore;
	let database: Awaited<ReturnType<typeof freshDb>>;

	beforeAll(async () => {
		database = await freshDb();
	});
	afterAll(() => database.dispose());

	beforeEach(async () => {
		await database.reset();
		ledger = new PaymentLedger(database.db);
		store = new ThemeStore(ledger);
	});

	test('starts orange, then remembers the chosen colour for every visitor', async () => {
		expect(await store.current(0)).toBe('orange');
		expect(await store.choose('blue', 1)).toBe(true);
		expect(await store.current(2)).toBe('blue');
		expect(await new ThemeStore(ledger).current(2)).toBe('blue');
	});

	test('refuses anything that is not one of the ten', async () => {
		for (const bad of ['"><script>', 'constructor', '', null]) expect(await store.choose(bad, 1)).toBe(false);
		await ledger.saveSetting('theme', '"><script>');
		expect(await store.current(1)).toBe('orange');
	});

	test('another server picks up a change within ten seconds, the dashboard at once', async () => {
		const other = new ThemeStore(ledger);
		await other.current(0);
		await store.choose('green', 1);
		expect(await other.current(5)).toBe('orange');
		expect(await other.current(5, true)).toBe('green');
	});

	test('a database problem never breaks a page', async () => {
		const broken = new ThemeStore({ readSetting: async () => Promise.reject(new Error('down')) } as unknown as PaymentLedger);
		expect(await broken.current(0)).toBe('orange');
	});
});

describe('the ten colours', () => {
	test.each(Object.keys(Theme.names))('%s is defined and dark text on it stays readable', async (id) => {
		const css = await readFile('src/lib/styles.css', 'utf8');
		const block = css.slice(css.indexOf(id === 'orange' ? ':root,' : `[data-theme='${id}']`)).split('}')[0] as string;
		const colours = ['--volt', '--volt-top', '--volt-base'].map((name) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(block)?.[1] as string);
		for (const colour of colours) expect((luminance(colour) + 0.05) / (0.006 + 0.05)).toBeGreaterThan(4.5);
	});
});
