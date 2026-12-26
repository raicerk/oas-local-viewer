/// <reference lib="dom" />

import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { chromium, Browser, Frame } from 'playwright-core';
import * as vscode from 'vscode';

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

        await replaceText('info: [');
        await frame.locator('#error-banner').waitFor({ state: 'visible', timeout: 5000 });
        assert.match(await frame.locator('#error-banner').innerText(), /Error de sintaxis YAML/);
        assert.strictEqual(await frame.locator('#error-banner').getAttribute('role'), 'alert');

        await replaceText(spec('Recovered API'));
        await frame.locator('#error-banner').waitFor({ state: 'hidden', timeout: 5000 });
        await frame.waitForFunction(title => document.querySelector('.info .title')?.textContent?.includes(title), 'Recovered API', { timeout: 5000 });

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
                data: { type: 'validationError', message: 'error anterior', revision: 1 }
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

    test('sends entered credentials and clears them when switching documents', async () => {
        const port = process.env.OAS_TEST_DEBUG_PORT;
        assert.ok(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const requests: { method: string; authorization: string | undefined }[] = [];
        for (const context of browser.contexts()) {
            await context.route('https://api.example.test/**', async route => {
                const request = route.request();
                requests.push({ method: request.method(), authorization: request.headers().authorization });
                await route.fulfill({
                    status: 200,
                    headers: {
                        'access-control-allow-origin': '*',
                        'access-control-allow-methods': 'GET, OPTIONS',
                        'access-control-allow-headers': 'authorization, content-type',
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
`);
        textDocument = await vscode.workspace.openTextDocument(file);
        await vscode.window.showTextDocument(textDocument, vscode.ViewColumn.One);
        await vscode.commands.executeCommand('oasPreview.open');
        const frame = await waitForSwagger();
        await frame.locator('.auth-wrapper .authorize').click();
        await frame.locator('.dialog-ux input').first().fill('synthetic-test-token');
        await frame.locator('.dialog-ux .auth-btn-wrapper .authorize').click();
        await frame.locator('.dialog-ux .btn-done').click();
        await frame.locator('.opblock-summary').click();
        await frame.locator('.try-out__btn').click();
        await frame.locator('.execute').click();
        const deadline = Date.now() + 5000;
        while (!requests.some(request => request.method === 'GET') && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        assert.ok(requests.some(request =>
            request.method === 'GET' && request.authorization === 'Bearer synthetic-test-token'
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
    });
});
