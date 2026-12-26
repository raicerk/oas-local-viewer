import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import type { ValidationOptions } from '../openapi.mjs' with { 'resolution-mode': 'import' };

suite('OpenAPI validation', () => {
    let directory: string;
    let workspace: string;
    let rootFile: string;
    let originalFetch: typeof fetch;

    setup(async () => {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-validation-test-'));
        workspace = path.join(directory, 'workspace');
        await fs.mkdir(workspace);
        rootFile = path.join(workspace, 'openapi.yaml');
        originalFetch = globalThis.fetch;
    });

    teardown(async () => {
        globalThis.fetch = originalFetch;
        await fs.rm(directory, { recursive: true, maxRetries: 10, retryDelay: 200 });
    });

    function source(version: string, reference?: string): string {
        return `openapi: ${version}
info:
  title: Test API
  version: 1.0.0
paths: {}
${reference ? `components:\n  schemas:\n    Pet:\n      $ref: '${reference}'\n` : ''}`;
    }

    async function validate(text: string, overrides: Partial<ValidationOptions> = {}) {
        const { validateOpenApi } = await import('../openapi.mjs');
        return validateOpenApi({
            text,
            documentPath: rootFile,
            json: false,
            workspaceRoots: [workspace],
            trusted: true,
            signal: new AbortController().signal,
            readLocal: (_requested, canonical) => fs.readFile(canonical, 'utf8'),
            approveOrigin: async () => false,
            remoteCache: new Map(),
            ...overrides
        });
    }

    test('validates OpenAPI 3.0 and 3.1 in YAML and JSON', async () => {
        for (const version of ['3.0.3', '3.1.0']) {
            const result = await validate(source(version));
            assert.deepStrictEqual(result.issues, []);
            assert.ok(result.spec);
        }
        const json = JSON.stringify({ openapi: '3.1.0', info: { title: 'JSON', version: '1' }, paths: {} });
        const result = await validate(json, { json: true, documentPath: path.join(workspace, 'openapi.json') });
        assert.deepStrictEqual(result.issues, []);
        assert.ok(result.spec);
    });

    test('reports invalid syntax, versions and OpenAPI structure', async () => {
        for (const [text, json, expected] of [
            ['info: [', false, /sintaxis YAML/],
            ['{"openapi":"3.1.0",}', true, /sintaxis JSON/],
            [source('3.2.0'), false, /3\.0\.x o 3\.1\.x/],
            ['openapi: 3.1.0\ninfo:\n  title: Missing version\npaths: {}', false, /version/i]
        ] as const) {
            const result = await validate(text, { json });
            assert.ok(result.issues.some(problem => expected.test(problem.message)), JSON.stringify(result.issues));
            assert.strictEqual(result.spec, undefined);
        }
    });

    test('limits the main document by UTF-8 bytes before parsing', async () => {
        const { maxDocumentBytes } = await import('../openapi.mjs');
        const atLimit = await validate(' '.repeat(maxDocumentBytes), { json: true });
        assert.ok(atLimit.issues.some(problem => /sintaxis JSON/.test(problem.message)));
        const overLimit = await validate('é'.repeat(maxDocumentBytes / 2 + 1), { json: true });
        assert.ok(overLimit.issues.some(problem => /límite de 5 MiB/.test(problem.message)));
        assert.strictEqual(overLimit.spec, undefined);
    });

    test('bundles local references and rejects paths outside the workspace', async () => {
        await fs.writeFile(path.join(workspace, 'pet.yaml'), 'type: object\nproperties:\n  name:\n    type: string\n');
        await fs.writeFile(path.join(directory, 'outside.yaml'), 'type: string\n');
        const allowed = await validate(source('3.1.0', './pet.yaml'));
        assert.deepStrictEqual(allowed.issues, []);
        assert.ok(allowed.spec);
        assert.ok(allowed.localFiles.has(path.join(workspace, 'pet.yaml')));
        assert.doesNotMatch(JSON.stringify(allowed.spec), /\.\/pet\.yaml/);

        const blocked = await validate(source('3.1.0', '../outside.yaml'));
        assert.ok(blocked.issues.some(problem => /fuera del espacio de trabajo/.test(problem.message)));
        assert.strictEqual(blocked.spec, undefined);
    });

    test('blocks symbolic links outside the workspace and untrusted references', async () => {
        await fs.writeFile(path.join(directory, 'outside.yaml'), 'type: string\n');
        await fs.symlink(directory, path.join(workspace, 'outside-link'), 'junction');
        const linked = await validate(source('3.1.0', './outside-link/outside.yaml'));
        assert.ok(linked.issues.some(problem => /fuera del espacio de trabajo/.test(problem.message)));
        assert.strictEqual(linked.spec, undefined);

        await fs.writeFile(path.join(workspace, 'pet.yaml'), 'type: string\n');
        const untrusted = await validate(source('3.0.3', './pet.yaml'), { trusted: false });
        assert.ok(untrusted.issues.some(problem => /Confía en el espacio de trabajo/.test(problem.message)));
    });

    test('uses the current unsaved contents of a referenced file', async () => {
        await fs.writeFile(path.join(workspace, 'pet.yaml'), 'type: object\n');
        const result = await validate(source('3.1.0', './pet.yaml'), {
            readLocal: async () => 'type: object\nproperties:\n  unsaved:\n    type: string\n'
        });
        assert.deepStrictEqual(result.issues, []);
        assert.match(JSON.stringify(result.spec), /unsaved/);
    });

    test('tracks a missing local reference so it can be revalidated when created', async () => {
        const missing = path.join(workspace, 'missing.yaml');
        const result = await validate(source('3.1.0', './missing.yaml'));
        assert.ok(result.issues.length);
        assert.ok(result.localFiles.has(missing));
        await fs.writeFile(missing, 'type: string\n');
        assert.ok((await validate(source('3.1.0', './missing.yaml'))).spec);
    });

    test('accepts schema identifiers when the document has no references', async () => {
        const text = `${source('3.1.0')}components:\n  schemas:\n    Pet:\n      $id: 'https://example.test/schema'\n      type: object\n`;
        const result = await validate(text);
        assert.deepStrictEqual(result.issues, []);
        assert.ok(result.spec);
    });

    test('rejects references with schema identifiers before loading any resources', async () => {
        let fetched = false;
        let prompted = false;
        globalThis.fetch = async () => { fetched = true; throw new Error('Unexpected request'); };
        const text = `${source('3.1.0')}components:
  schemas:
    Pet:
      $id: 'https://example.test/schemas/pet'
      properties:
        name:
          $ref: 'name.yaml'
`;
        const result = await validate(text, {
            approveOrigin: async () => { prompted = true; return true; }
        });
        assert.strictEqual(result.spec, undefined);
        assert.ok(result.issues.some(problem => /\$id/.test(problem.message)));
        assert.strictEqual(fetched, false);
        assert.strictEqual(prompted, false);
    });

    test('rejects identifiers in referenced files before resolving their references', async () => {
        await fs.writeFile(path.join(workspace, 'pet.yaml'), `$id: 'https://example.test/pet'
type: object
properties:
  name:
    $ref: 'name.yaml'
`);
        let fetched = false;
        globalThis.fetch = async () => { fetched = true; throw new Error('Unexpected request'); };
        const result = await validate(source('3.1.0', './pet.yaml'), {
            approveOrigin: async () => true
        });
        assert.strictEqual(result.spec, undefined);
        assert.ok(result.issues.some(problem => /\$id/.test(problem.message)));
        assert.strictEqual(fetched, false);
    });

    test('reports unsupported dynamic references instead of silently rendering them', async () => {
        for (const keyword of ['$dynamicRef', '$recursiveRef']) {
            const text = `${source('3.1.0')}components:\n  schemas:\n    Pet:\n      ${keyword}: '#node'\n`;
            const result = await validate(text);
            assert.strictEqual(result.spec, undefined);
            assert.ok(result.issues.some(problem => problem.message.includes(keyword)));
        }
    });

    test('treats identifiers inside example values as data', async () => {
        const text = `${source('3.1.0')}components:
  examples:
    Example:
      value:
        $id: 'https://example.test/data'
        $ref: 'ordinary example data'
  schemas:
    Pet:
      type: object
      examples:
        - $id: 'example identifier'
`;
        const result = await validate(text);
        assert.deepStrictEqual(result.issues, []);
        assert.ok(result.spec);
    });

    test('checks schemas even when their names match data keywords', async () => {
        const text = `${source('3.1.0')}components:
  schemas:
    Pet:
      type: object
      properties:
        examples:
          $id: 'https://example.test/schema'
          type: string
        other:
          $ref: '#/components/schemas/Pet'
`;
        const result = await validate(text);
        assert.strictEqual(result.spec, undefined);
        assert.ok(result.issues.some(problem => /\$id/.test(problem.message)));
    });

    test('checks YAML aliases again when used in a different schema context', async () => {
        const text = `${source('3.1.0')}components:
  schemas:
    First:
      properties: &shared
        $id: 'https://example.test/schema'
    Second: *shared
    Third:
      $ref: '#/components/schemas/Second'
`;
        const result = await validate(text);
        assert.strictEqual(result.spec, undefined);
        assert.ok(result.issues.some(problem => /\$id/.test(problem.message)));
    });

    test('requires approval for each HTTPS origin, including redirects', async () => {
        const calls: string[] = [];
        const approvals: string[] = [];
        globalThis.fetch = async input => {
            const url = String(input);
            calls.push(url);
            return url.startsWith('https://first.example/')
                ? new Response(null, { status: 302, headers: { location: 'https://second.example/pet.yaml' } })
                : new Response('type: object\nproperties:\n  name:\n    type: string\n');
        };
        const text = source('3.1.0', 'https://first.example/pet.yaml');
        const denied = await validate(text);
        assert.strictEqual(calls.length, 0);
        assert.ok(denied.issues.some(problem => /no autorizado/.test(problem.message)));

        const allowed = await validate(text, {
            approveOrigin: async origin => { approvals.push(origin); return true; }
        });
        assert.deepStrictEqual(approvals, ['https://first.example', 'https://second.example']);
        assert.strictEqual(calls.length, 2);
        assert.deepStrictEqual(allowed.issues, []);
        assert.ok(allowed.spec);
        assert.doesNotMatch(JSON.stringify(allowed.spec), /https:\/\/first\.example/);
    });

    test('rejects HTTP and URL credentials without making a network request', async () => {
        globalThis.fetch = async () => { throw new Error('No network request expected'); };
        for (const reference of ['http://example.test/pet.yaml', 'https://user:password@example.test/pet.yaml']) {
            const result = await validate(source('3.0.3', reference), { approveOrigin: async () => true });
            assert.ok(result.issues.length);
            assert.strictEqual(result.spec, undefined);
        }
    });

    test('rejects non-HTTPS redirects before requesting their destination', async () => {
        const calls: string[] = [];
        globalThis.fetch = async input => {
            calls.push(String(input));
            return new Response(null, { status: 302, headers: { location: 'http://second.example/pet.yaml' } });
        };
        const result = await validate(source('3.1.0', 'https://first.example/pet.yaml'), {
            approveOrigin: async () => true
        });
        assert.ok(result.issues.length);
        assert.deepStrictEqual(calls, ['https://first.example/pet.yaml']);
        assert.strictEqual(result.spec, undefined);
    });

    test('resolves nested references relative to the final redirect URL', async () => {
        const calls: string[] = [];
        globalThis.fetch = async input => {
            const url = String(input);
            calls.push(url);
            if (url === 'https://first.example/pet.yaml') {
                return new Response(null, { status: 302, headers: { location: 'https://second.example/nested/pet.yaml' } });
            }
            if (url === 'https://second.example/nested/pet.yaml') {
                return new Response("type: object\nproperties:\n  name:\n    $ref: './name.yaml'\n");
            }
            if (url === 'https://second.example/nested/name.yaml') {
                return new Response('type: string\n');
            }
            throw new Error(`Unexpected request: ${url}`);
        };
        const result = await validate(source('3.1.0', 'https://first.example/pet.yaml'), {
            approveOrigin: async () => true
        });
        assert.deepStrictEqual(result.issues, []);
        assert.ok(result.spec);
        assert.deepStrictEqual(calls, [
            'https://first.example/pet.yaml',
            'https://second.example/nested/pet.yaml',
            'https://second.example/nested/name.yaml'
        ]);
    });

    test('does not continue loading after cancellation while waiting for approval', async () => {
        const controller = new AbortController();
        let fetched = false;
        globalThis.fetch = async () => { fetched = true; throw new Error('Unexpected request'); };
        await assert.rejects(validate(source('3.1.0', 'https://first.example/pet.yaml'), {
            signal: controller.signal,
            approveOrigin: async () => { controller.abort(); return true; }
        }));
        assert.strictEqual(fetched, false);
    });
});
