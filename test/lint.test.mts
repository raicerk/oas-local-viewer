import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const eslint = new ESLint();
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('ESLint checks TypeScript files, including MTS', async () => {
    for (const file of ['extension.ts', 'openapi.mts']) {
        const [result] = await eslint.lintText('const value: any = 1;', {
            filePath: path.join(root, 'src', file)
        });
        assert.ok(result.messages.some(message => message.ruleId === '@typescript-eslint/no-explicit-any'), file);
    }
});

test('ESLint checks TypeScript release scripts', async () => {
    const [result] = await eslint.lintText('if (true) run();', {
        filePath: path.join(root, '.github', 'scripts', 'release-version.mts')
    });
    assert.ok(result.messages.some(message => message.ruleId === 'curly'));
});

test('ESLint discovers MTS files and release scripts when linting directories', async () => {
    const results = await eslint.lintFiles([path.join(root, 'src'), path.join(root, '.github')]);
    const files = new Set(results.map(result => result.filePath));
    assert.ok(files.has(path.join(root, 'src', 'openapi.mts')));
    assert.ok(files.has(path.join(root, '.github', 'scripts', 'release-version.mts')));
});
