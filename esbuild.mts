import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as path from 'node:path';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const esbuildProblemMatcherPlugin: esbuild.Plugin = {
	name: 'esbuild-problem-matcher',

	setup(build) {
		build.onStart(() => {
			console.log('[watch] build started');
		});
		build.onEnd((result) => {
			result.errors.forEach(({ text, location }) => {
				console.error(`✘ [ERROR] ${text}`);
				if (location) {
					console.error(`    ${location.file}:${location.line}:${location.column}:`);
				}
			});
			console.log('[watch] build finished');
		});
	},
};

const thirdPartyNoticesPlugin: esbuild.Plugin = {
	name: 'third-party-notices',
	setup(build) {
		build.onEnd(result => {
			if (result.errors.length) {
				return;
			}
			if (!result.metafile) {
				throw new Error('No se generaron los metadatos de dependencias.');
			}
			const packages = new Map<string, { directory: string; metadata: { license?: string } }>();
			for (const input of Object.keys(result.metafile.inputs)) {
				if (!input.startsWith('node_modules/')) {
					continue;
				}
				let directory = path.dirname(path.resolve(input));
				let found = false;
				while (directory !== process.cwd()) {
					const manifest = path.join(directory, 'package.json');
					if (fs.existsSync(manifest)) {
						const metadata: { name?: string; version?: string; license?: string } =
							JSON.parse(fs.readFileSync(manifest, 'utf8'));
						if (metadata.name && metadata.version) {
							packages.set(`${metadata.name}@${metadata.version}`, { directory, metadata });
							found = true;
							break;
						}
					}
					const parent = path.dirname(directory);
					if (parent === directory) {
						throw new Error(`No se encontró el paquete de ${input}.`);
					}
					directory = parent;
				}
				if (!found) {
					throw new Error(`No se encontró el paquete de ${input}.`);
				}
			}
			const sections = [];
			for (const [name, { directory, metadata }] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
				const files = fs.readdirSync(directory).filter(file => /^(licen[cs]e|notice)(?:\.|$)/i.test(file)).sort();
				let notices;
				if (files.some(file => /^licen[cs]e(?:\.|$)/i.test(file))) {
					notices = files.map(file => `${file}:\n${fs.readFileSync(path.join(directory, file), 'utf8')}`).join('\n\n');
				} else if (name === '@redocly/openapi-core@2.99.0') {
					notices = fs.readFileSync(path.join('licenses', 'redocly-openapi-core-2.99.0.txt'), 'utf8');
					notices += files.map(file => `\n\n${file}:\n${fs.readFileSync(path.join(directory, file), 'utf8')}`).join('');
				} else {
					throw new Error(`No se encontró la licencia de ${name}.`);
				}
				sections.push(`${name} (${metadata.license}):\n\n${notices}`);
			}
			fs.writeFileSync(path.join('dist', 'THIRD_PARTY_NOTICES.txt'), `${sections.join('\n\n---\n\n')}\n`);
		});
	},
};

async function main() {
	const ctx = await esbuild.context({
		entryPoints: [
			'src/extension.ts'
		],
		bundle: true,
		metafile: true,
		format: 'cjs',
		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		platform: 'node',
		outfile: 'dist/extension.js',
		external: ['vscode'],
		logLevel: 'silent',
		plugins: [
			/* add to the end of plugins array */
			esbuildProblemMatcherPlugin,
			thirdPartyNoticesPlugin,
		],
	});
	if (watch) {
		await ctx.watch();
	} else {
		await ctx.rebuild();
		await ctx.dispose();
	}
}

main().catch(e => {
	console.error(e);
	process.exit(1);
});
