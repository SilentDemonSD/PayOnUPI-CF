import { copyFileSync, renameSync, writeFileSync } from 'node:fs';
import { OpenPosts } from './open-posts.js';

export class ShieldedAdapter {
	static wrap(adapter) {
		return {
			...adapter,
			async adapt(builder) {
				await adapter.adapt(builder);
				const worker = `${builder.getBuildDirectory('cloudflare')}/worker`;
				renameSync(`${worker}/index.js`, `${worker}/app.js`);
				copyFileSync('open-posts.js', `${worker}/open-posts.js`);
				writeFileSync(
					`${worker}/index.js`,
					"import app from './app.js';\nimport { OpenPosts } from './open-posts.js';\nexport default { ...app, fetch: (request, env, context) => app.fetch(OpenPosts.admit(request), env, context) };\n"
				);
			},
			vite: (options) => {
				const provided = adapter.vite(options);
				return { ...provided, getRequest: (input) => OpenPosts.admit(provided.getRequest(input)) };
			}
		};
	}
}
