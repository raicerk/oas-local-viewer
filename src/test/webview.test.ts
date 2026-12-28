/// <reference lib="dom" />

import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import { chromium, Browser, Frame } from 'playwright-core';
import * as vscode from 'vscode';

declare global {
    interface Window {
        axe: typeof import('axe-core');
        oauthMessages: { type: string; requestId: string; authorizationUrl: string }[];
    }
}

suite('Swagger UI webview', () => {
    let browser: Browser | undefined;
    let directory: string | undefined;
    let textDocument: vscode.TextDocument | undefined;

    teardown(async () => {
        if (textDocument?.isDirty) {
            await textDocument.save();
        }
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        if (browser) {
            await browser.close();
        }
        if (directory) {
            await fs.rm(directory, { recursive: true, maxRetries: 10, retryDelay: 200 });
        }
        browser = undefined;
        directory = undefined;
        textDocument = undefined;
    });

    async function waitForSwagger(): Promise<Frame> {
        assert.ok(browser);
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
            for (const context of browser.contexts()) {
                for (const page of context.pages()) {
                    for (const frame of page.frames()) {
                        if (await frame.locator('.swagger-ui .info .title').count()) {
                            return frame;
                        }
                    }
                }
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        const frames = browser.contexts().flatMap(context =>
            context.pages().flatMap(page => page.frames())
        );
        const details = await Promise.all(frames.map(async frame => {
            const container = frame.locator('#swagger-ui');
            const count = await container.count();
            return `${frame.url()} (container: ${count}, content: ${count ? await container.innerText() : ''})`;
        }));
        throw new Error(`Swagger UI did not render in the VS Code webview. Frames: ${details.join(', ')}`);
    }

    async function replaceText(text: string): Promise<void> {
        assert.ok(textDocument);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(textDocument.uri, new vscode.Range(textDocument.positionAt(0), textDocument.positionAt(textDocument.getText().length)), text);
        assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
    }

    test('checks the rendered preview for accessibility violations', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-a11y-'));
        const file = path.join(directory, 'api.json');
        const response = { responses: { '200': { description: 'OK' } } };
        await fs.writeFile(file, JSON.stringify({
            openapi: '3.0.3',
            info: { title: 'Accessibility API', version: '1.0.0' },
            components: { securitySchemes: { Token: { type: 'http', scheme: 'bearer' } } },
            security: [{ Token: [] }],
            paths: {
                '/example': Object.fromEntries(
                    ['get', 'post', 'put', 'delete', 'patch', 'head', 'options']
                        .map(method => [method, response])
                ),
                '/deprecated': { get: { ...response, deprecated: true } }
            }
        }));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.evaluate(await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8'));
        const checkAccessibility = () => frame.evaluate(async () => {
            const result = await window.axe.run(document, {
                runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }
            });
            return result.violations.map(violation => ({
                id: violation.id,
                nodes: violation.nodes.map(node => ({ target: node.target, html: node.html, summary: node.failureSummary }))
            }));
        });
        assert.deepStrictEqual(await checkAccessibility(), []);
        await frame.locator('.opblock-get .opblock-summary-control').first().click();
        await frame.locator('.opblock-get .responses-wrapper').first().waitFor({ state: 'visible', timeout: 5000 });
        assert.deepStrictEqual(await checkAccessibility(), []);
        await frame.locator('.auth-wrapper .authorize').click();
        await frame.locator('.dialog-ux input').first().waitFor({ state: 'visible', timeout: 5000 });
        assert.deepStrictEqual(await checkAccessibility(), []);
        await frame.getByRole('button', { name: 'Close', exact: true }).first().click();
        await replaceText('info: [');
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.deepStrictEqual(await checkAccessibility(), []);
        try {
            await frame.page().emulateMedia({ forcedColors: 'active' });
            assert.strictEqual(await frame.evaluate(() => matchMedia('(forced-colors: active)').matches), true);
            assert.deepStrictEqual(await checkAccessibility(), []);
        } finally {
            await frame.page().emulateMedia({ forcedColors: null });
        }
    });

    test('renders diagnostic rows safely, preserves warnings and recovers', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-issues-'));
        const file = path.join(directory, 'api.json');
        const spec = { openapi: '3.0.3', info: { title: 'Issues API', version: '1.0.0' }, paths: {} };
        await fs.writeFile(file, JSON.stringify(spec));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.evaluate(value => window.postMessage({
            type: 'updateSpec', revision: 100000, documentGeneration: 1, spec: value,
            issues: [{ severity: 'warn', file: 'referencia.yaml', line: null, code: '—', message: 'Advertencia de ejemplo' }]
        }, '*'), spec);
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await frame.locator('#issue-summary').innerText(), /1 advertencia/);
        assert.match(await frame.locator('#issue-rows').innerText(), /referencia\.yaml\s+—/);
        assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), true);
        assert.strictEqual(await frame.locator('#preview-unavailable').isVisible(), false);
        await frame.evaluate(() => window.postMessage({
            type: 'validationError', revision: 100001,
            issues: [
                { severity: 'error', file: 'api.yaml', line: 12, code: 'sintaxis-yaml', message: '<img src=x onerror=alert(1)>' },
                { severity: 'error', file: 'ref.yaml', line: 25, code: 'spec', message: 'Falta responses' }
            ]
        }, '*'));
        await frame.getByText('Falta responses', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
        assert.strictEqual(await frame.locator('#issue-rows tr').count(), 2);
        assert.match(await frame.locator('#issue-summary').innerText(), /2 errores/);
        assert.match(await frame.locator('#issue-rows').innerText(), /api\.yaml\s+12\s+sintaxis-yaml/);
        assert.strictEqual(await frame.locator('#issue-rows img').count(), 0);
        assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), false);
        assert.strictEqual(await frame.locator('#preview-unavailable').isVisible(), true);
        await frame.evaluate(value => window.postMessage({
            type: 'updateSpec', revision: 100002, documentGeneration: 1, spec: value, issues: []
        }, '*'), spec);
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
        assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), true);
    });

    test('expands diagnostics without internal scrolling or clipping at narrow widths', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-layout-'));
        const file = path.join(directory, 'api.json');
        const spec = { openapi: '3.0.3', info: { title: 'Layout API', version: '1.0.0' }, paths: {} };
        await fs.writeFile(file, JSON.stringify(spec));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        const issues = Array.from({ length: 8 }, (_, index) => ({
            severity: 'warn', file: `schemas/${'f'.repeat(80)}-${index}.yaml`, line: index + 1,
            code: `rule-${'c'.repeat(60)}`, message: `Advertencia ${index}: ${'m'.repeat(120)}`
        }));
        await frame.evaluate(({ value, diagnostics }) => window.postMessage({
            type: 'updateSpec', revision: 100000, documentGeneration: 1, spec: value, issues: diagnostics
        }, '*'), { value: spec, diagnostics: issues });
        await frame.getByText('8 advertencias', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
        assert.strictEqual(await frame.locator('#issue-rows tr').count(), issues.length);
        assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), true);

        for (const width of [680, 320, 240]) {
            const layout = await frame.evaluate(value => {
                document.body.style.width = `${value}px`;
                window.scrollTo(0, 0);
                const banner = document.querySelector<HTMLElement>('#error-banner')!;
                const table = banner.querySelector<HTMLTableElement>('table')!;
                const swagger = document.querySelector<HTMLElement>('#swagger-ui')!;
                const elements = [banner, ...banner.querySelectorAll<HTMLElement>('*')];
                const overflowing = elements.filter(element => element.scrollWidth > element.clientWidth + 1)
                    .map(element => `${element.tagName}.${element.className}`);
                const overflowingVertically = elements.filter(element => element.scrollHeight > element.clientHeight + 1)
                    .map(element => `${element.tagName}.${element.className}`);
                const constrained = elements.filter(element => {
                    const style = getComputedStyle(element);
                    return style.overflowX !== 'visible' || style.overflowY !== 'visible';
                }).map(element => `${element.tagName}.${element.className}`);
                const bannerRect = banner.getBoundingClientRect();
                const tableRect = table.getBoundingClientRect();
                const swaggerRect = swagger.getBoundingClientRect();
                return {
                    overflowing, overflowingVertically, constrained, tableHeight: tableRect.height,
                    tableBottom: tableRect.bottom, bannerBottom: bannerRect.bottom, swaggerTop: swaggerRect.top
                };
            }, width);
            assert.deepStrictEqual(layout.overflowing, [], `Horizontal overflow at ${width}px`);
            assert.deepStrictEqual(layout.overflowingVertically, [], `Vertical overflow at ${width}px`);
            assert.deepStrictEqual(layout.constrained, [], `Clipped or scrollable diagnostics at ${width}px`);
            assert.ok(layout.tableHeight > 240, `Expected a tall table at ${width}px`);
            assert.ok(layout.tableBottom <= layout.bannerBottom, `Table clipped at ${width}px`);
            assert.ok(layout.bannerBottom <= layout.swaggerTop, `Swagger overlaps diagnostics at ${width}px`);
        }

        const scroll = await frame.evaluate(() => {
            const banner = document.querySelector<HTMLElement>('#error-banner')!;
            const before = banner.getBoundingClientRect().top;
            window.scrollTo(0, 200);
            return { distance: window.scrollY, moved: before - banner.getBoundingClientRect().top };
        });
        assert.ok(scroll.distance >= 100, 'The webview must scroll to reach the remaining content');
        assert.ok(Math.abs(scroll.distance - scroll.moved) <= 1, 'The diagnostics must scroll with the document');
        await frame.locator('#swagger-ui .info .title').scrollIntoViewIfNeeded();

        await frame.evaluate(await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8'));
        const violations = await frame.evaluate(async () => {
            const result = await window.axe.run(document, {
                runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }
            });
            return result.violations.map(violation => violation.id);
        });
        assert.deepStrictEqual(violations, []);
    });

    test('renders referenced OpenAPI 3.1 response schemas', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const requests: string[] = [];
        for (const context of browser.contexts()) {
            await context.route(/https:\/\/(?:oas-preview\.invalid|example\.test)\//, async route => {
                requests.push(route.request().url());
                await route.abort();
            });
        }
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-schema-'));
        const file = path.join(directory, 'api.json');
        const spec = (property: string, identifier = false) => JSON.stringify({
            openapi: '3.1.0',
            info: { title: 'Reference API', version: '1.0.0' },
            paths: {
                '/pets': {
                    get: {
                        responses: {
                            '200': {
                                description: 'OK',
                                content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } }
                            }
                        }
                    }
                }
            },
            components: {
                schemas: {
                    Pet: {
                        ...(identifier ? { $id: 'https://example.test/pet' } : {}),
                        type: 'object',
                        properties: {
                            [property]: { type: 'string' },
                            ...(identifier ? {} : { parent: { $ref: '#/components/schemas/Pet' } })
                        }
                    }
                }
            }
        });
        await fs.writeFile(file, spec('petName'));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.locator('.opblock-get .opblock-summary').click();
        const responses = frame.locator('.opblock-get .responses-wrapper');
        await responses.getByText('Schema', { exact: true }).click();
        await frame.waitForFunction(
            () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('petName'),
            undefined, { timeout: 5000 }
        );
        await replaceText(spec('updatedName'));
        await frame.waitForFunction(
            () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('updatedName'),
            undefined, { timeout: 5000 }
        );
        await replaceText(spec('identifiedName', true));
        await frame.waitForFunction(
            () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('identifiedName'),
            undefined, { timeout: 5000 }
        );
        assert.deepStrictEqual(requests, []);
    });

    test('renders and updates specifications and recovers from YAML errors', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port, 'VS Code debugging port is required');
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const identifierRequests: string[] = [];
        for (const context of browser.contexts()) {
            await context.route('https://example.test/**', async route => {
                identifierRequests.push(route.request().url());
                await route.abort();
            });
        }
        const spec = (title: string) => `openapi: 3.0.3
info:
  title: ${title}
  version: 1.0.0
paths:
  /hello:
    get:
      responses:
        '200':
          description: OK
`;
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-test-'));
        const file = path.join(directory, 'api.yaml');
        await fs.writeFile(file, spec('Initial API'));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');

        const frame = await waitForSwagger();
        assert.match(await frame.locator('.info .title').innerText(), /Initial API/);
        assert.match(await frame.locator('.opblock-summary-path').innerText(), /\/hello/);
        const operation = frame.locator('.opblock-get');
        await operation.waitFor({ state: 'visible', timeout: 5000 });
        assert.strictEqual(await operation.evaluate(element => getComputedStyle(element).borderTopColor), 'rgb(97, 175, 254)');

        await replaceText(spec('Updated API'));
        assert.strictEqual(textDocument.isDirty, true);
        await frame.waitForFunction(title => document.querySelector('.info .title')?.textContent?.includes(title), 'Updated API', { timeout: 5000 });

        const summary = operation.locator('.opblock-summary-control');
        await summary.click();
        assert.strictEqual(await frame.evaluate(() => document.hasFocus()), true);
        assert.strictEqual(await summary.evaluate(element => document.activeElement === element), true);
        await replaceText('info: [');
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await frame.locator('#error-banner').innerText(), /Error de sintaxis YAML/);
        assert.strictEqual(await frame.locator('#error-banner').getAttribute('role'), 'alert');
        assert.strictEqual(await frame.locator('#error-banner').evaluate(element => document.activeElement === element), true);

        await replaceText(spec('Recovered API'));
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
        await frame.waitForFunction(title => document.querySelector('.info .title')?.textContent?.includes(title), 'Recovered API', { timeout: 5000 });

        await summary.click();
        await vscode.window.showTextDocument(textDocument, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
        await frame.waitForFunction(() => !document.hasFocus(), undefined, { timeout: 5000 });
        await replaceText('info: [');
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.strictEqual(await frame.evaluate(() => document.hasFocus()), false);
        await replaceText(spec('Recovered API'));
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });

        await textDocument.save();
        const secondFile = path.join(directory, 'second.json');
        const json = (title: string) => JSON.stringify({
            openapi: '3.1.0', info: { title, version: '1.0.0' }, paths: {},
            components: { schemas: { Pet: { $id: 'https://example.test/pet', type: 'string' } } }
        });
        await fs.writeFile(secondFile, json('Second API'));
        textDocument = await vscode.workspace.openTextDocument(secondFile);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        await frame.waitForFunction(title => document.querySelector('.info .title')?.textContent?.includes(title), 'Second API', { timeout: 5000 });
        await frame.waitForTimeout(500);
        assert.deepStrictEqual(identifierRequests, []);
        await frame.evaluate(() => {
            window.dispatchEvent(new MessageEvent('message', {
                data: { type: 'validationError', issues: [], revision: 1 }
            }));
        });
        assert.strictEqual(await frame.locator('#error-banner').isVisible(), false);
        assert.match(await frame.locator('.info .title').innerText(), /Second API/);

        await replaceText(JSON.stringify({ openapi: '3.1.0', info: { title: 'Invalid API' }, paths: {} }));
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), false);
        assert.ok(vscode.languages.getDiagnostics(textDocument.uri).some(item =>
            item.source === 'OAS Local Preview' && item.severity === vscode.DiagnosticSeverity.Error
        ));
        await replaceText(json('Recovered JSON API'));
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
        await frame.waitForFunction(title => document.querySelector('.info .title')?.textContent?.includes(title), 'Recovered JSON API', { timeout: 5000 });
    });

    test('revalidates nested local references after edits, deletion and creation', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-refs-'));
        const root = path.join(directory, 'api.yaml');
        const reference = path.join(directory, 'pet.yaml');
        const nested = path.join(directory, 'name.yaml');
        await fs.writeFile(root, `openapi: 3.1.0
info:
  title: References API
  version: 1.0.0
paths: {}
components:
  schemas:
    Pet:
      $ref: './pet.yaml'
`);
        await fs.writeFile(reference, "type: object\nproperties:\n  name:\n    $ref: './name.yaml'\n");
        await fs.writeFile(nested, 'type: string\n');
        textDocument = await vscode.workspace.openTextDocument(root);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        assert.match(await frame.locator('.info .title').innerText(), /References API/);

        const referencedDocument = await vscode.workspace.openTextDocument(nested);
        const edit = new vscode.WorkspaceEdit();
        edit.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0), 'type: [\n');
        assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await frame.locator('#issue-rows').innerText(), /name\.yaml/);
        assert.ok(vscode.languages.getDiagnostics(referencedDocument.uri).some(item =>
            item.source === 'OAS Local Preview'
        ));

        const fix = new vscode.WorkspaceEdit();
        fix.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0), 'type: string\n');
        assert.strictEqual(await vscode.workspace.applyEdit(fix), true);
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
        await referencedDocument.save();

        await fs.unlink(nested);
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 8000 });
        await fs.writeFile(nested, 'type: string\n');
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 8000 });
    });

    test('revalidates linked references edited through their canonical path', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-link-'));
        const root = path.join(directory, 'api.yaml');
        const target = path.join(directory, 'target');
        const alias = path.join(directory, 'alias');
        const reference = path.join(target, 'pet.yaml');
        await fs.mkdir(target);
        await fs.symlink(target, alias, 'junction');
        await fs.writeFile(reference, 'type: object\nproperties:\n  initialName:\n    type: string\n');
        await fs.writeFile(root, `openapi: 3.1.0
info:
  title: Linked References API
  version: 1.0.0
paths:
  /pet:
    get:
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:
                $ref: './alias/pet.yaml'
`);
        textDocument = await vscode.workspace.openTextDocument(root);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.locator('.opblock-get .opblock-summary').click();
        const responses = frame.locator('.opblock-get .responses-wrapper');
        await responses.getByText('Schema', { exact: true }).click();
        await frame.waitForFunction(
            () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('initialName'),
            undefined, { timeout: 5000 }
        );

        const referencedDocument = await vscode.workspace.openTextDocument(await fs.realpath(reference));
        try {
            const update = new vscode.WorkspaceEdit();
            update.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0),
                'type: object\nproperties:\n  updatedName:\n    type: string\n');
            assert.strictEqual(await vscode.workspace.applyEdit(update), true);
            await frame.waitForFunction(
                () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('updatedName'),
                undefined, { timeout: 5000 }
            );

            const edit = new vscode.WorkspaceEdit();
            edit.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0), 'type: invalid\n');
            assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
            await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
            assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), false);
            assert.ok(vscode.languages.getDiagnostics(referencedDocument.uri).some(item =>
                item.source === 'OAS Local Preview'
            ));

            const fix = new vscode.WorkspaceEdit();
            fix.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0), 'type: integer\n');
            assert.strictEqual(await vscode.workspace.applyEdit(fix), true);
            await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
            assert.strictEqual(await frame.locator('#swagger-ui').isVisible(), true);
            assert.ok(!vscode.languages.getDiagnostics(referencedDocument.uri).some(item =>
                item.source === 'OAS Local Preview'
            ));
        } finally {
            if (referencedDocument.isDirty) {
                await referencedDocument.save();
            }
        }

        await fs.unlink(reference);
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 8000 });
        await fs.writeFile(reference, 'type: integer\n');
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 8000 });
    });

    test('revalidates a local reference changed while remote approval is pending', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-pending-'));
        const root = path.join(directory, 'api.yaml');
        const reference = path.join(directory, 'pet.yaml');
        const contents = (name: string) => `type: object
properties:
  ${name}:
    type: string
  remote:
    $ref: 'https://example.test/remote.yaml'
`;
        await fs.writeFile(reference, contents('oldName'));
        await fs.writeFile(root, `openapi: 3.1.0
info:
  title: Pending References API
  version: 1.0.0
paths:
  /pet:
    get:
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:
                $ref: './pet.yaml'
`);
        const referencedDocument = await vscode.workspace.openTextDocument(reference);
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async input => {
            assert.strictEqual(String(input), 'https://example.test/remote.yaml');
            return new Response('type: string\n');
        };
        const windowApi = vscode.window;
        const warningDescriptor = Object.getOwnPropertyDescriptor(windowApi, 'showWarningMessage');
        assert.ok(warningDescriptor);
        let approvalRequested = false;
        let resolveApproval!: (choice: string | undefined) => void;
        const approval = new Promise<string | undefined>(resolve => { resolveApproval = resolve; });
        Object.defineProperty(windowApi, 'showWarningMessage', {
            ...warningDescriptor,
            value: (message: string) => {
                assert.match(message, /https:\/\/example\.test\/remote\.yaml/);
                approvalRequested = true;
                return approval;
            }
        });
        try {
            textDocument = await vscode.workspace.openTextDocument(root);
            await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
            await vscode.commands.executeCommand('oasPreview.open');
            const deadline = Date.now() + 10000;
            while (!approvalRequested && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            assert.ok(approvalRequested, 'Remote reference approval was not requested');

            const edit = new vscode.WorkspaceEdit();
            edit.replace(referencedDocument.uri, new vscode.Range(0, 0, referencedDocument.lineCount, 0), contents('newName'));
            assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
            resolveApproval('Permitir');

            const frame = await waitForSwagger();
            await frame.locator('.opblock-get .opblock-summary').click();
            const responses = frame.locator('.opblock-get .responses-wrapper');
            await responses.getByText('Schema', { exact: true }).click();
            await frame.waitForFunction(
                () => document.querySelector('.opblock-get .responses-wrapper')?.textContent?.includes('newName'),
                undefined, { timeout: 5000 }
            );
            assert.doesNotMatch(await responses.innerText(), /oldName/);
        } finally {
            resolveApproval(undefined);
            try {
                if (referencedDocument.isDirty) {
                    await referencedDocument.save();
                }
                await vscode.commands.executeCommand('workbench.action.closeAllEditors');
            } finally {
                Object.defineProperty(windowApi, 'showWarningMessage', warningDescriptor);
                globalThis.fetch = originalFetch;
            }
        }
    });

    test('sends bearer and API key credentials and clears them when switching documents', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const requests: { method: string; authorization: string | undefined; apiKey: string | undefined }[] = [];
        for (const context of browser.contexts()) {
            await context.route('https://api.example.test/**', async route => {
                const request = route.request();
                requests.push({
                    method: request.method(),
                    authorization: request.headers().authorization,
                    apiKey: request.headers()['x-api-key']
                });
                await route.fulfill({
                    status: 200,
                    headers: {
                        'access-control-allow-origin': '*',
                        'access-control-allow-methods': 'GET, OPTIONS',
                        'access-control-allow-headers': 'authorization, content-type, x-api-key',
                        'content-type': 'application/json'
                    },
                    body: '{"ok":true}'
                });
            });
        }
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-api-'));
        const file = path.join(directory, 'api.yaml');
        await fs.writeFile(file, `openapi: 3.0.3
info:
  title: Mock API
  version: 1.0.0
servers:
  - url: https://api.example.test
security:
  - BearerAuth: []
    ApiKeyAuth: []
paths:
  /example:
    get:
      responses:
        '200':
          description: OK
components:
  securitySchemes:
    BearerAuth:
      type: http
      scheme: bearer
    ApiKeyAuth:
      type: apiKey
      in: header
      name: x-api-key
`);
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.locator('.auth-wrapper .authorize').click();
        const bearer = frame.locator('.dialog-ux .auth-container').filter({ hasText: 'BearerAuth' });
        const apiKey = frame.locator('.dialog-ux .auth-container').filter({ hasText: 'ApiKeyAuth' });
        await bearer.locator('input').fill('synthetic-test-token');
        await bearer.locator('.auth-btn-wrapper .authorize').click();
        await apiKey.locator('input').fill('synthetic-test-key');
        await apiKey.locator('.auth-btn-wrapper .authorize').click();
        await frame.locator('.dialog-ux .btn-done').first().click();
        await frame.locator('.opblock-summary').click();
        await frame.locator('.try-out__btn').click();
        await frame.locator('.execute').click();
        const deadline = Date.now() + 5000;
        while (!requests.some(request => request.method === 'GET') && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.ok(requests.some(request =>
            request.method === 'GET' && request.authorization === 'Bearer synthetic-test-token' &&
            request.apiKey === 'synthetic-test-key'
        ), JSON.stringify(requests));

        const secondFile = path.join(directory, 'second.yaml');
        await fs.writeFile(secondFile, (await fs.readFile(file, 'utf8')).replace('Mock API', 'Second Mock API'));
        textDocument = await vscode.workspace.openTextDocument(secondFile);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        await frame.waitForFunction(
            () => document.querySelector('.info .title')?.textContent?.includes('Second Mock API'),
            undefined, { timeout: 5000 }
        );
        await frame.locator('.opblock-summary').click();
        await frame.locator('.try-out__btn').click();
        await frame.locator('.execute').click();
        const secondDeadline = Date.now() + 5000;
        while (requests.filter(request => request.method === 'GET').length < 2 && Date.now() < secondDeadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        const gets = requests.filter(request => request.method === 'GET');
        assert.strictEqual(gets.length, 2, JSON.stringify(requests));
        assert.strictEqual(gets[1].authorization, undefined);
        assert.strictEqual(gets[1].apiKey, undefined);
    });

    test('handles OAuth2 client credentials and clears the token when switching documents', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const requests: { url: string; method: string; authorization?: string; body: string | null }[] = [];
        let tokenAttempts = 0;
        for (const context of browser.contexts()) {
            await context.route('https://oauth.example.test/**', async route => {
                const request = route.request();
                requests.push({
                    url: request.url(), method: request.method(),
                    authorization: request.headers().authorization, body: request.postData()
                });
                const isToken = request.url().endsWith('/token') && request.method() === 'POST';
                if (isToken) {
                    tokenAttempts++;
                }
                await route.fulfill({
                    status: isToken && tokenAttempts === 1 ? 401 : 200,
                    headers: {
                        'access-control-allow-origin': '*',
                        'access-control-allow-methods': 'GET, POST, OPTIONS',
                        'access-control-allow-headers': 'authorization, content-type',
                        'content-type': 'application/json'
                    },
                    body: isToken
                        ? tokenAttempts === 1
                            ? '{"error":"invalid_client"}'
                            : '{"access_token":"synthetic-oauth-token","token_type":"Bearer"}'
                        : '{"ok":true}'
                });
            });
        }
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-oauth-'));
        const spec = (title: string) => JSON.stringify({
            openapi: '3.0.3',
            info: { title, version: '1.0.0' },
            servers: [{ url: 'https://oauth.example.test' }],
            security: [{ OAuth: [] }],
            paths: { '/example': { get: { responses: { '200': { description: 'OK' } } } } },
            components: {
                securitySchemes: {
                    OAuth: {
                        type: 'oauth2',
                        flows: { clientCredentials: { tokenUrl: 'https://oauth.example.test/token', scopes: {} } }
                    }
                }
            }
        });
        const file = path.join(directory, 'oauth.json');
        await fs.writeFile(file, spec('OAuth API'));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.locator('.auth-wrapper .authorize').click();
        const dialog = frame.locator('.dialog-ux');
        await dialog.locator('#client_id_clientCredentials').fill('synthetic-client');
        await dialog.locator('#client_secret_clientCredentials').fill('synthetic-secret');
        await dialog.locator('.auth-btn-wrapper .authorize').click();
        await dialog.getByText(/invalid_client/i).first().waitFor({ state: 'visible', timeout: 5000 });
        await dialog.locator('.auth-btn-wrapper .authorize').click();
        await dialog.getByText('Logout', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
        const tokenRequests = requests.filter(request => request.url.endsWith('/token') && request.method === 'POST');
        assert.strictEqual(tokenRequests.length, 2);
        assert.strictEqual(tokenRequests[1].authorization,
            `Basic ${Buffer.from('synthetic-client:synthetic-secret').toString('base64')}`);
        assert.strictEqual(new URLSearchParams(tokenRequests[1].body ?? '').get('grant_type'), 'client_credentials');
        await dialog.locator('.btn-done').first().click();
        await frame.locator('.opblock-summary').click();
        await frame.locator('.try-out__btn').click();
        await frame.locator('.execute').click();
        const firstDeadline = Date.now() + 5000;
        while (!requests.some(request => request.url.endsWith('/example') && request.method === 'GET') &&
            Date.now() < firstDeadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.ok(requests.some(request =>
            request.url.endsWith('/example') && request.authorization === 'Bearer synthetic-oauth-token'
        ));

        const secondFile = path.join(directory, 'second-oauth.json');
        await fs.writeFile(secondFile, spec('Second OAuth API'));
        textDocument = await vscode.workspace.openTextDocument(secondFile);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        await frame.waitForFunction(
            () => document.querySelector('.info .title')?.textContent?.includes('Second OAuth API'),
            undefined, { timeout: 5000 }
        );
        await frame.locator('.opblock-summary').click();
        await frame.locator('.try-out__btn').click();
        await frame.locator('.execute').click();
        const secondDeadline = Date.now() + 5000;
        while (requests.filter(request => request.url.endsWith('/example') && request.method === 'GET').length < 2 &&
            Date.now() < secondDeadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        const apiRequests = requests.filter(request => request.url.endsWith('/example') && request.method === 'GET');
        assert.strictEqual(apiRequests.length, 2);
        assert.strictEqual(apiRequests[1].authorization, undefined);
    });

    test('performs the Swagger authorization-code PKCE exchange with a simulated callback', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oas-preview-pkce-'));
        const file = path.join(directory, 'oauth.json');
        const spec = {
            openapi: '3.0.3',
            info: { title: 'PKCE API', version: '1.0.0' },
            paths: {},
            security: [{ OAuth: [] }],
            components: {
                securitySchemes: {
                    OAuth: {
                        type: 'oauth2',
                        flows: {
                            authorizationCode: {
                                authorizationUrl: 'https://oauth.example.test/authorize',
                                tokenUrl: 'https://oauth.example.test/token',
                                scopes: {}
                            }
                        }
                    }
                }
            }
        };
        await fs.writeFile(file, JSON.stringify(spec));
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        const script = await frame.locator('script[nonce]').textContent();
        assert.ok(script);
        const page = frame.page();
        await frame.evaluate(() => {
            const element = document.createElement('iframe');
            element.id = 'oauth-test-frame';
            element.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:100000;background:white';
            document.body.appendChild(element);
        });
        const child = frame.childFrames().find(item => item.name() === 'oauth-test-frame') ??
            await frame.locator('#oauth-test-frame').elementHandle().then(handle => handle?.contentFrame());
        assert.ok(child);
        try {
            const tokenBodies: string[] = [];
            await page.route('https://oauth.example.test/**', async route => {
                const request = route.request();
                if (request.method() === 'POST') {
                    tokenBodies.push(request.postData() ?? '');
                }
                await route.fulfill({
                    status: 200,
                    headers: {
                        'access-control-allow-origin': '*',
                        'access-control-allow-methods': 'POST, OPTIONS',
                        'access-control-allow-headers': 'authorization, content-type',
                        'content-type': 'application/json'
                    },
                    body: '{"access_token":"synthetic-pkce-token","token_type":"Bearer"}'
                });
            });
            await child.setContent('<!DOCTYPE html><div id="error-banner"></div><div id="issue-summary"></div><div id="issue-rows"></div><div id="preview-unavailable"></div><div id="validation-status"></div><div id="swagger-ui"></div>');
            await child.evaluate(`
                window.oauthMessages = [];
                window.acquireVsCodeApi = () => ({ postMessage: message => window.oauthMessages.push(message) });
            `);
            await child.evaluate(await fs.readFile(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'), 'utf8'));
            await child.evaluate(script);
            await child.evaluate(value => window.postMessage({
                type: 'updateSpec', revision: 1, documentGeneration: 1, spec: value, issues: []
            }, '*'), spec);
            await child.locator('.swagger-ui .info .title').waitFor({ state: 'visible', timeout: 5000 });
            await child.locator('.auth-wrapper .authorize').click();
            await child.locator('#client_id_authorizationCode').fill('synthetic-client');
            await child.locator('.dialog-ux .auth-btn-wrapper .authorize').click();
            try {
                await child.waitForFunction(() => window.oauthMessages.some(message => message.type === 'oauthStart'),
                    undefined, { timeout: 5000 });
            } catch (error) {
                assert.fail(`${String(error)}; dialog: ${await child.locator('.dialog-ux').innerText()}; messages: ${
                    JSON.stringify(await child.evaluate(() => window.oauthMessages))
                }`);
            }
            const start = await child.evaluate(() => window.oauthMessages.find(message => message.type === 'oauthStart'));
            assert.ok(start);
            const authorization = new URL(start.authorizationUrl);
            assert.strictEqual(authorization.searchParams.get('response_type'), 'code');
            assert.strictEqual(authorization.searchParams.get('code_challenge_method'), 'S256');
            await child.evaluate(requestId => window.postMessage({
                type: 'oauthError', requestId, message: 'Synthetic authorization denial'
            }, '*'), start.requestId);
            await child.locator('.dialog-ux').getByText('Synthetic authorization denial')
                .waitFor({ state: 'visible', timeout: 5000 });
            await child.locator('.dialog-ux .auth-btn-wrapper .authorize').click();
            await child.waitForFunction(
                () => window.oauthMessages.filter(message => message.type === 'oauthStart').length === 2,
                undefined, { timeout: 5000 }
            );
            const retry = await child.evaluate(() => window.oauthMessages.filter(message => message.type === 'oauthStart')[1]);
            const retryAuthorization = new URL(retry.authorizationUrl);
            const redirectUri = 'vscode://raicerk.oas-local-preview/oauth2/callback';
            await child.evaluate(({ requestId, redirectUri }) => window.postMessage({
                type: 'oauthResult', requestId, redirectUri, code: 'synthetic-code'
            }, '*'), { requestId: retry.requestId, redirectUri });
            await child.locator('.dialog-ux').getByText('Logout', { exact: true })
                .waitFor({ state: 'visible', timeout: 5000 });
            assert.strictEqual(tokenBodies.length, 1);
            const body = new URLSearchParams(tokenBodies[0]);
            assert.strictEqual(body.get('grant_type'), 'authorization_code');
            assert.strictEqual(body.get('code'), 'synthetic-code');
            assert.strictEqual(body.get('client_id'), 'synthetic-client');
            assert.strictEqual(body.get('redirect_uri'), redirectUri);
            const verifier = body.get('code_verifier');
            assert.ok(verifier);
            assert.strictEqual(createHash('sha256').update(verifier).digest('base64url'),
                retryAuthorization.searchParams.get('code_challenge'));
        } finally {
            await page.unroute('https://oauth.example.test/**');
            await frame.locator('#oauth-test-frame').evaluate(element => element.remove());
        }
        await frame.locator('.auth-wrapper .authorize').click();
        await frame.locator('#client_id_authorizationCode').fill('synthetic-client');
        await frame.locator('.dialog-ux .auth-btn-wrapper .authorize').click();
        // VS Code refuses modal dialogs in extension tests.
        await frame.locator('.dialog-ux').getByText(/No se pudo iniciar OAuth2:.*DialogService/)
            .waitFor({ state: 'visible', timeout: 5000 });
    });
});
