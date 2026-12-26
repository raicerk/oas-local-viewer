import { defineConfig } from '@vscode/test-cli';
import { createServer } from 'node:net';

const port = await new Promise((resolve, reject) => {
	const server = createServer();
	server.once('error', reject);
	server.listen(0, '127.0.0.1', () => {
		const address = server.address();
		if (!address || typeof address === 'string') {
			server.close();
			reject(new Error('Could not allocate a debugging port'));
			return;
		}
		server.close(error => error ? reject(error) : resolve(address.port));
	});
});

export default defineConfig({
	files: 'out/test/**/*.test.js',
	version: process.env.OAS_TEST_VSCODE_VERSION || 'stable',
	launchArgs: [`--remote-debugging-port=${port}`],
	env: { OAS_TEST_DEBUG_PORT: String(port) },
	mocha: { timeout: 30000 },
});
