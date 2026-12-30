import type { D1Database } from '@cloudflare/workers-types';
import { readdir, readFile } from 'node:fs/promises';
import { getPlatformProxy } from 'wrangler';

export async function freshDb(): Promise<{ db: D1Database; reset(): Promise<void>; dispose(): Promise<void> }> {
	const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: 'wrangler.toml', persist: false });
	const db = proxy.env.DB;
	const files = (await readdir('migrations')).sort();
	const sql = await Promise.all(files.map((file) => readFile(`migrations/${file}`, 'utf8')));
	const statements = sql.join('\n').split(';').map((statement) => statement.trim()).filter(Boolean);
	await db.batch(statements.map((statement) => db.prepare(statement)));
	return {
		db,
		reset: async () => {
			await db.batch(['payments', 'orders', 'links', 'login_attempts', 'settings'].map((table) => db.prepare(`DELETE FROM ${table}`)));
		},
		dispose: () => proxy.dispose()
	};
}
