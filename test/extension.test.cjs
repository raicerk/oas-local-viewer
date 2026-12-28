const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');

const extensionPath = path.resolve(__dirname, '..', 'dist', 'extension.js');
const extensionSource = fs.readFileSync(extensionPath, 'utf8');

test('incluye los avisos legales de los módulos compilados', () => {
    const notices = fs.readFileSync(path.join(__dirname, '..', 'dist', 'THIRD_PARTY_NOTICES.txt'), 'utf8');
    assert.match(notices, /@redocly\/openapi-core@/);
    assert.match(notices, /Copyright 2019 Redocly Inc\./);
    assert.match(notices, /js-yaml@/);
});

function createHarness(t, platform = 'win32') {
    const panels = [];
    const warnings = [];
    const errors = [];
    const externalUrls = [];
    const browserLaunches = [];
    const clipboard = [];
    const watchers = [];
    let command;
    let onChange;
    let uriHandler;
    let warningResponse = () => undefined;
    let informationResponse = () => 'Abrir navegador';
    let browserExitCode = 0;
    const uri = filePath => ({
        scheme: 'file',
        fsPath: path.resolve(filePath),
        toString() { return this.fsPath; }
    });
    const vscode = {
        ViewColumn: { Beside: 2 },
        UIKind: { Desktop: 1 },
        Uri: {
            file: uri,
            parse: value => {
                const parsed = new URL(value);
                return {
                    path: parsed.pathname, query: parsed.search.slice(1),
                    toString: () => parsed.href
                };
            }
        },
        env: {
            uriScheme: 'vscode',
            uiKind: 1,
            asExternalUri: async value => vscode.Uri.parse(`${value.toString()}?windowId%3D1`),
            clipboard: { writeText: async value => { clipboard.push(value); } }
        },
        Range: class { constructor(...args) { this.args = args; } },
        Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
        DiagnosticSeverity: { Error: 0, Warning: 1 },
        RelativePattern: class {
            constructor(base, pattern) { Object.assign(this, { base, pattern }); }
        },
        languages: {
            createDiagnosticCollection: () => ({ clear() {}, set() {}, dispose() {} })
        },
        commands: {
            registerCommand: (_id, callback) => {
                command = callback;
                return { dispose() {} };
            }
        },
        window: {
            activeTextEditor: undefined,
            showWarningMessage: message => { warnings.push(message); return Promise.resolve(warningResponse(message)); },
            showErrorMessage: message => { errors.push(message); return Promise.resolve(undefined); },
            showInformationMessage: message => Promise.resolve(informationResponse(message)),
            registerUriHandler: handler => { uriHandler = handler; return { dispose() {} }; },
            createWebviewPanel: (_type, title, _column, options) => {
                const panel = {
                    title, options, messages: [], revealCount: 0, disposed: false,
                    webview: {
                        cspSource: 'test-resource:',
                        asWebviewUri: value => `test-resource:${value.fsPath}`,
                        onDidReceiveMessage: callback => { panel.onDidReceiveMessage = callback; },
                        postMessage: message => {
                            panel.messages.push(message);
                            panel.onMessage?.({ data: message });
                            return Promise.resolve(true);
                        }
                    },
                    reveal: () => { panel.revealCount++; },
                    onDidDispose: callback => { panel.onDispose = callback; },
                    dispose: () => { panel.disposed = true; panel.onDispose(); }
                };
                panels.push(panel);
                return panel;
            }
        },
        workspace: {
            isTrusted: true,
            workspaceFolders: undefined,
            textDocuments: [],
            createFileSystemWatcher: pattern => {
                const watcher = {
                    pattern, disposed: false,
                    onDidChange(callback) { this.change = callback; },
                    onDidCreate(callback) { this.create = callback; },
                    onDidDelete(callback) { this.delete = callback; },
                    dispose() { this.disposed = true; }
                };
                watchers.push(watcher);
                return watcher;
            },
            onDidChangeTextDocument: callback => {
                onChange = callback;
                return { dispose() {} };
            }
        }
    };
    const realRequire = createRequire(extensionPath);
    const testRequire = id => {
        if (id === 'vscode') { return vscode; }
        if (id === 'child_process') {
            return {
                spawn: (executable, args) => {
                    browserLaunches.push({ executable, args });
                    externalUrls.push(args[args.length - 1]);
                    const child = new EventEmitter();
                    queueMicrotask(() => child.emit('exit', browserExitCode, null));
                    return child;
                }
            };
        }
        return realRequire(id);
    };
    testRequire.resolve = realRequire.resolve.bind(realRequire);
    const module = { exports: {} };
    const wrapper = vm.runInThisContext(
        `(function(require, module, exports, process) { ${extensionSource}\n})`,
        { filename: extensionPath }
    );
    const testProcess = Object.create(process);
    Object.defineProperty(testProcess, 'platform', { value: platform });
    testProcess.env = { ...process.env, SystemRoot: 'C:\\Windows' };
    wrapper(testRequire, module, module.exports, testProcess);
    module.exports.activate({ subscriptions: [], extension: { id: 'raicerk.oas-local-preview' } });
    t.after(() => panels.filter(panel => !panel.disposed).forEach(panel => panel.dispose()));
    return {
        panels, warnings, errors, externalUrls, browserLaunches, clipboard,
        setWarningResponse: callback => { warningResponse = callback; },
        setInformationResponse: callback => { informationResponse = callback; },
        setBrowserExitCode: value => { browserExitCode = value; },
        setRemoteName: value => { vscode.env.remoteName = value; },
        receiveUri: value => uriHandler.handleUri(vscode.Uri.parse(value)),
        setEditor: document => { vscode.window.activeTextEditor = document ? { document } : undefined; },
        setOpenDocuments: documents => { vscode.workspace.textDocuments = documents; },
        open: () => command(),
        change: document => onChange({ document }),
        activeWatcherCount: () => watchers.filter(watcher => !watcher.disposed).length,
        changeFile: file => watchers.filter(watcher =>
            !watcher.disposed && path.resolve(watcher.pattern.base, watcher.pattern.pattern) === path.resolve(file)
        ).forEach(watcher => watcher.change())
    };
}

function document(name, content) {
    const fileName = path.resolve(__dirname, name);
    return {
        uri: { scheme: 'file', fsPath: fileName, toString: () => fileName },
        fileName,
        lineCount: 1,
        lineAt: () => ({ range: { end: {} } }),
        offsetAt: () => content.length,
        getText: () => content,
        setText: value => { content = value; }
    };
}

function spec(title) {
    return `openapi: 3.0.3\ninfo:\n  title: ${title}\n  version: 1.0.0\npaths: {}\n`;
}

function startWebview(panel) {
    const match = panel.webview.html.match(/<script nonce="[^"]+">\s*([\s\S]*?)<\/script>/);
    assert.ok(match);
    const element = () => ({
        style: {}, children: [], value: '',
        set textContent(value) { this.value = value; this.children = []; },
        get textContent() { return this.value + this.children.map(child => child.textContent).join(''); },
        appendChild(child) { this.children.push(child); },
        replaceChildren() { this.children = []; this.value = ''; }
    });
    const banner = element();
    const summary = element();
    const rows = element();
    banner.appendChild(summary);
    banner.appendChild(rows);
    const unavailable = element();
    const status = element();
    const container = { style: {}, contains: () => false };
    const specs = [];
    const ui = { specActions: { updateJsonSpec: value => specs.push(value) }, initOAuth() {} };
    function SwaggerUIBundle(options) {
        specs.push(options.spec);
        return ui;
    }
    SwaggerUIBundle.presets = { apis: {} };
    vm.runInNewContext(match[1], {
        document: {
            getElementById: id => ({
                'error-banner': banner, 'issue-summary': summary, 'issue-rows': rows,
                'preview-unavailable': unavailable, 'validation-status': status, 'swagger-ui': container
            })[id],
            createElement: element,
            hasFocus: () => false
        },
        window: { addEventListener: (_event, handler) => { panel.onMessage = handler; } },
        acquireVsCodeApi: () => ({ postMessage: message => panel.onDidReceiveMessage(message) }),
        SwaggerUIBundle
    });
    return { banner, summary, rows, unavailable, status, container, specs };
}

async function waitFor(predicate) {
    const deadline = Date.now() + 10000;
    while (!predicate()) {
        if (Date.now() > deadline) {
            assert.fail('Timed out waiting for preview update');
        }
        await new Promise(resolve => setTimeout(resolve, 20));
    }
}

test('advierte cuando no hay editor activo', t => {
    const h = createHarness(t);
    h.open();
    assert.equal(h.panels.length, 0);
    assert.match(h.warnings[0], /Abre un archivo YAML/);
});

test('OAuth2 valida el retorno y solo entrega un código al intento autorizado', async t => {
    const h = createHarness(t);
    h.setEditor(document('oauth.yaml', spec('OAuth')));
    h.open();
    const [panel] = h.panels;
    startWebview(panel);
    await waitFor(() => panel.messages.some(message => message.type === 'updateSpec'));
    let dialogs = 0;
    h.setInformationResponse(() => ++dialogs === 1 ? 'Copiar URL' : 'Abrir navegador');
    panel.onDidReceiveMessage({
        type: 'oauthStart', requestId: '1', documentGeneration: 1,
        authorizationUrl: `https://auth.example.test/authorize?response_type=code&state=old&code_challenge_method=S256&code_challenge=${'A'.repeat(43)}`
    });
    await waitFor(() => h.externalUrls.length === 1);
    assert.equal(path.basename(h.browserLaunches[0].executable).toLowerCase(), 'rundll32.exe');
    assert.equal(h.browserLaunches[0].args[0], 'url.dll,FileProtocolHandler');
    const authorization = new URL(h.externalUrls[0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    assert.equal(redirect, 'vscode://raicerk.oas-local-preview/oauth2/callback?windowId%3D1');
    assert.deepEqual(h.clipboard, [redirect]);
    assert.ok(state && state !== 'old' && state.length >= 32);
    h.receiveUri(`${redirect}&state=incorrect&code=synthetic-code`);
    h.receiveUri(`${redirect}&state=${state}&state=${state}&code=synthetic-code`);
    assert.equal(panel.messages.filter(message => message.type === 'oauthResult').length, 0);
    assert.equal(h.warnings.length, 2);
    h.receiveUri(`${redirect}&state=${state}&code=synthetic-code`);
    await waitFor(() => panel.messages.some(message => message.type === 'oauthResult'));
    const result = panel.messages.find(message => message.type === 'oauthResult');
    assert.equal(result.code, 'synthetic-code');
    assert.equal(result.redirectUri, redirect);
    assert.equal(result.requestId, '1');
    h.receiveUri(`${redirect}&state=${state}&code=replayed`);
    assert.equal(panel.messages.filter(message => message.type === 'oauthResult').length, 1);
});

test('OAuth2 rechaza flujos inseguros y cancela el intento al cambiar de documento', async t => {
    const h = createHarness(t);
    h.setEditor(document('first-oauth.yaml', spec('OAuth')));
    h.open();
    const [panel] = h.panels;
    startWebview(panel);
    await waitFor(() => panel.messages.some(message => message.type === 'updateSpec'));
    panel.onDidReceiveMessage({
        type: 'oauthStart', requestId: '1', documentGeneration: 1,
        authorizationUrl: 'http://auth.example.test/authorize?response_type=code'
    });
    await waitFor(() => panel.messages.some(message => message.type === 'oauthError'));
    assert.equal(h.externalUrls.length, 0);
    panel.onDidReceiveMessage({
        type: 'oauthStart', requestId: '2', documentGeneration: 1,
        authorizationUrl: `https://auth.example.test/authorize?response_type=code&code_challenge_method=S256&code_challenge=${'A'.repeat(43)}`
    });
    await waitFor(() => h.externalUrls.length === 1);
    const authorization = new URL(h.externalUrls[0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    h.setEditor(document('second-oauth.yaml', spec('Other')));
    h.open();
    h.receiveUri(`${redirect}&state=${state}&code=synthetic-code`);
    assert.equal(panel.messages.filter(message => message.type === 'oauthResult').length, 0);
    assert.ok(panel.messages.some(message => message.type === 'oauthError' && message.requestId === '2'));
});

test('OAuth2 informa una cancelación o un error del proveedor sin enviar un código', async t => {
    const h = createHarness(t);
    h.setEditor(document('oauth-errors.yaml', spec('OAuth')));
    h.open();
    const [panel] = h.panels;
    startWebview(panel);
    await waitFor(() => panel.messages.some(message => message.type === 'updateSpec'));
    const authorizationUrl = `https://auth.example.test/authorize?response_type=code&code_challenge_method=S256&code_challenge=${'A'.repeat(43)}`;
    h.setInformationResponse(() => undefined);
    panel.onDidReceiveMessage({ type: 'oauthStart', requestId: '1', documentGeneration: 1, authorizationUrl });
    await waitFor(() => panel.messages.some(message => message.type === 'oauthError' && message.requestId === '1'));
    assert.equal(h.externalUrls.length, 0);
    h.setInformationResponse(() => 'Abrir navegador');
    panel.onDidReceiveMessage({ type: 'oauthStart', requestId: '2', documentGeneration: 1, authorizationUrl });
    await waitFor(() => h.externalUrls.length === 1);
    const authorization = new URL(h.externalUrls[0]);
    const redirect = authorization.searchParams.get('redirect_uri');
    const state = authorization.searchParams.get('state');
    h.receiveUri(`${redirect}&state=${state}&error=access_denied`);
    await waitFor(() => panel.messages.some(message => message.type === 'oauthError' && message.requestId === '2'));
    assert.match(panel.messages.find(message => message.type === 'oauthError' && message.requestId === '2').message, /access_denied/);
    h.receiveUri(`${redirect}&state=${state}&code=synthetic-code`);
    assert.equal(panel.messages.filter(message => message.type === 'oauthResult').length, 0);
});

test('OAuth2 abre la URL exacta en macOS e informa fallos y entornos remotos', async t => {
    const h = createHarness(t, 'darwin');
    h.setEditor(document('oauth-mac.yaml', spec('OAuth')));
    h.open();
    const [panel] = h.panels;
    startWebview(panel);
    await waitFor(() => panel.messages.some(message => message.type === 'updateSpec'));
    const authorizationUrl = `https://auth.example.test/authorize?response_type=code&code_challenge_method=S256&code_challenge=${'A'.repeat(43)}`;
    h.setBrowserExitCode(1);
    panel.onDidReceiveMessage({ type: 'oauthStart', requestId: '1', documentGeneration: 1, authorizationUrl });
    await waitFor(() => panel.messages.some(message => message.type === 'oauthError' && message.requestId === '1'));
    assert.equal(h.browserLaunches[0].executable, '/usr/bin/open');
    assert.equal(new URL(h.externalUrls[0]).searchParams.get('redirect_uri'),
        'vscode://raicerk.oas-local-preview/oauth2/callback?windowId%3D1');
    h.setRemoteName('ssh-remote');
    panel.onDidReceiveMessage({ type: 'oauthStart', requestId: '2', documentGeneration: 1, authorizationUrl });
    await waitFor(() => panel.messages.some(message => message.type === 'oauthError' && message.requestId === '2'));
    assert.match(panel.messages.find(message => message.type === 'oauthError' && message.requestId === '2').message, /escritorio local/);
    assert.equal(h.browserLaunches.length, 1);
});

test('solicita permiso por cada URL completa, incluso del mismo dominio', async t => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async input => {
        calls.push(String(input));
        return new Response('type: string\n');
    };
    t.after(() => { globalThis.fetch = originalFetch; });
    const h = createHarness(t);
    h.setWarningResponse(message => message.includes('/allowed.yaml?version=1') ? 'Permitir' : undefined);
    const doc = document('api.yaml', `openapi: 3.1.0
info:
  title: API
  version: 1.0.0
paths: {}
components:
  schemas:
    Allowed:
      $ref: 'https://example.test/allowed.yaml?version=1'
    Denied:
      $ref: 'https://example.test/denied.yaml?version=2'
`);
    h.setEditor(doc);
    h.open();
    const view = startWebview(h.panels[0]);
    await waitFor(() => view.banner.style.display === 'block');
    assert.ok(h.warnings.some(message => message.includes('https://example.test/allowed.yaml?version=1')));
    assert.ok(h.warnings.some(message => message.includes('https://example.test/denied.yaml?version=2')));
    assert.deepEqual(calls, ['https://example.test/allowed.yaml?version=1']);
    assert.match(view.banner.textContent, /no autorizado/);
    assert.doesNotMatch(view.banner.textContent, /version=2/);
});

for (const { source, invalid } of [
    { source: 'editor', invalid: false },
    { source: 'disco', invalid: false },
    { source: 'editor', invalid: true }
]) {
    test(`descarta una validación pendiente cuando cambia una referencia en ${source}${invalid ? ' a contenido inválido' : ''}`, async t => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oas-pending-ref-'));
        const reference = path.join(directory, 'pet.yaml');
        const initial = "type: object\nproperties:\n  oldName:\n    type: string\n  remote:\n    $ref: 'https://example.test/remote.yaml'\n";
        const updated = invalid ? 'type: invalid\n' :
            "type: object\nproperties:\n  newName:\n    type: string\n  remote:\n    $ref: 'https://example.test/remote.yaml'\n";
        fs.writeFileSync(reference, initial);
        const originalFetch = globalThis.fetch;
        let releaseFetch;
        let fetchStarted = false;
        const responseReady = new Promise(resolve => { releaseFetch = resolve; });
        globalThis.fetch = async () => {
            fetchStarted = true;
            await responseReady;
            return new Response('type: string\n');
        };
        t.after(() => {
            releaseFetch();
            globalThis.fetch = originalFetch;
            fs.rmSync(directory, { recursive: true, force: true });
        });

        const h = createHarness(t);
        h.setWarningResponse(() => 'Permitir');
        const root = document(path.join(directory, 'api.yaml'), `openapi: 3.1.0
info:
  title: API
  version: 1.0.0
paths: {}
components:
  schemas:
    Pet:
      $ref: './pet.yaml'
`);
        const referenced = document(reference, initial);
        if (source === 'editor') {
            h.setOpenDocuments([referenced]);
        }
        h.setEditor(root);
        h.open();
        const view = startWebview(h.panels[0]);
        await waitFor(() => fetchStarted);

        if (source === 'editor') {
            referenced.setText(updated);
            h.change(referenced);
        } else {
            fs.writeFileSync(reference, updated);
            h.changeFile(reference);
        }
        releaseFetch();
        if (invalid) {
            await waitFor(() => view.banner.style.display === 'block');
            assert.equal(view.container.style.display, 'none');
            assert.equal(view.specs.length, 0);
        } else {
            await waitFor(() => view.specs.length > 0);
            assert.match(JSON.stringify(view.specs[0]), /newName/);
            assert.doesNotMatch(JSON.stringify(view.specs[0]), /oldName/);
            if (source === 'editor') {
                root.setText(spec('Sin referencias'));
                h.change(root);
                await waitFor(() => view.specs.at(-1).info.title === 'Sin referencias');
                assert.equal(h.activeWatcherCount(), 0);
            }
        }
    });
}

test('limita el documento grande sin leerlo y se recupera al reducirlo', async t => {
    const h = createHarness(t);
    const doc = document('api.yaml', spec('Recuperado'));
    const read = doc.getText;
    doc.offsetAt = () => 5 * 1024 * 1024 + 1;
    doc.getText = () => { throw new Error('No debe leer un documento demasiado grande'); };
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);
    await waitFor(() => view.banner.style.display === 'block');
    assert.match(view.banner.textContent, /límite de 5 MiB/);
    doc.getText = read;
    doc.offsetAt = () => read().length;
    h.change(doc);
    await waitFor(() => view.specs.length === 1);
    assert.equal(view.specs[0].info.title, 'Recuperado');
});

test('protege el script y anuncia errores de forma accesible', t => {
    const h = createHarness(t);
    h.setEditor(document('api.yaml', spec('API')));
    h.open();
    const html = h.panels[0].webview.html;
    const nonce = html.match(/<script nonce="([^"]+)">/);
    const scriptPolicy = html.match(/script-src ([^;]+);/);
    assert.ok(nonce);
    assert.ok(scriptPolicy);
    assert.ok(scriptPolicy[1].includes(`'nonce-${nonce[1]}'`));
    assert.doesNotMatch(scriptPolicy[1], /'unsafe-inline'/);
    assert.match(html, /id="error-banner" role="alert" aria-live="assertive" tabindex="-1"/);
});

test('actualiza cambios sin guardar, muestra errores y se recupera', async t => {
    const h = createHarness(t);
    const doc = document('api.yaml', spec('Inicial'));
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    assert.equal(panel.title, 'Swagger: api.yaml');
    assert.equal(panel.options.enableScripts, true);
    const view = startWebview(panel);
    await waitFor(() => view.specs.length === 1);
    assert.equal(view.specs[0].info.title, 'Inicial');

    doc.setText('info: [');
    h.change(doc);
    await waitFor(() => view.banner.style.display === 'block');
    assert.match(view.banner.textContent, /Error de sintaxis YAML/);
    assert.equal(view.container.style.display, 'none');

    doc.setText(spec('Corregido'));
    h.change(doc);
    await waitFor(() => view.specs.at(-1).info.title === 'Corregido');
    assert.equal(view.banner.style.display, 'none');
    assert.equal(view.container.style.display, '');
});

test('muestra todos los diagnósticos con archivo, línea y código', async t => {
    const h = createHarness(t);
    const doc = document('api.yaml', `openapi: 3.0.3
info:
  title: Mascotas
paths:
  /pets:
    get:
      summary: Lista
  /cats:
    get:
      summary: Lista
`);
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);
    await waitFor(() => view.rows.children.length === 3);
    const message = panel.messages.at(-1);
    assert.equal(message.type, 'validationError');
    assert.equal(message.issues.length, 3);
    assert.equal(message.issues[0].file, 'api.yaml');
    assert.equal(message.issues[0].line, 2);
    assert.ok(message.issues[0].code);
    assert.match(view.summary.textContent, /3 errores/);
    assert.equal(view.container.style.display, 'none');
});

test('no inventa una línea cuando el analizador no la proporciona', async t => {
    const h = createHarness(t);
    h.setEditor(document('api.json', '{"openapi":'));
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);
    await waitFor(() => view.rows.children.length === 1);
    assert.equal(panel.messages.at(-1).issues[0].line, null);
    assert.equal(view.rows.children[0].children[2].textContent, '—');
});

test('espera al webview, reutiliza el panel y sigue solo el documento seleccionado', async t => {
    const h = createHarness(t);
    const first = document('first.yaml', spec('Primero'));
    const second = document('second.yaml', spec('Segundo'));
    h.setEditor(first);
    h.open();
    const [panel] = h.panels;
    h.setEditor(second);
    h.open();
    second.setText(spec('Más reciente'));
    h.change(second);
    assert.equal(panel.messages.length, 0);
    assert.equal(panel.title, 'Swagger: second.yaml');
    assert.equal(panel.revealCount, 1);
    const view = startWebview(panel);
    await waitFor(() => view.specs.length === 1);
    assert.equal(view.specs[0].info.title, 'Más reciente');
    h.change(first);
    second.setText(spec('Actualizado'));
    h.change(second);
    await waitFor(() => view.specs.at(-1).info.title === 'Actualizado');
    assert.equal(view.specs.length, 2);
});

test('oculta la vista anterior al cambiar a un documento inválido', async t => {
    const h = createHarness(t);
    h.setEditor(document('first.yaml', spec('Primero')));
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);
    await waitFor(() => view.specs.length === 1);
    h.setEditor(document('second.json', '{"openapi":'));
    h.open();
    assert.equal(view.container.style.display, 'none');
    await waitFor(() => view.banner.textContent.includes('Error de sintaxis JSON'));
    assert.equal(view.container.style.display, 'none');
});

test('ignora mensajes antiguos y deja de actualizar paneles cerrados', async t => {
    const h = createHarness(t);
    const doc = document('api.yaml', spec('Inicial'));
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);
    await waitFor(() => panel.messages.length === 1);
    doc.setText('info: [');
    h.change(doc);
    await waitFor(() => panel.messages.length === 2);
    doc.setText(spec('Reciente'));
    h.change(doc);
    await waitFor(() => panel.messages.length === 3);
    panel.onMessage({ data: panel.messages[1] });
    panel.onMessage({ data: panel.messages[0] });
    assert.equal(view.banner.style.display, 'none');
    assert.equal(view.specs.at(-1).info.title, 'Reciente');
    const reloaded = startWebview(panel);
    await waitFor(() => reloaded.specs.length === 1);
    panel.onMessage({ data: panel.messages[1] });
    assert.equal(reloaded.banner.style.display, 'none');
    assert.equal(reloaded.specs[0].info.title, 'Reciente');
    const count = panel.messages.length;
    panel.dispose();
    h.change(doc);
    h.open();
    const reopened = h.panels[1];
    startWebview(panel);
    const newView = startWebview(reopened);
    await waitFor(() => newView.specs.length === 1);
    assert.equal(panel.messages.length, count);
    assert.equal(newView.specs[0].info.title, 'Reciente');
});

test('notifica fallos de entrega vigentes, pero no los reemplazados', async t => {
    for (const result of [
        () => Promise.resolve(false),
        () => Promise.reject(new Error('falló el envío')),
        () => { throw new Error('falló el envío'); }
    ]) {
        const h = createHarness(t);
        h.setEditor(document('api.yaml', spec('API')));
        h.open();
        const [panel] = h.panels;
        panel.webview.postMessage = result;
        startWebview(panel);
        await waitFor(() => h.errors.length === 1);
        assert.match(h.errors[0], /No se pudo actualizar la vista previa/);
    }
    const h = createHarness(t);
    const doc = document('api.yaml', spec('Primero'));
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    let rejectOld;
    panel.webview.postMessage = () => new Promise((_resolve, reject) => { rejectOld = reject; });
    startWebview(panel);
    await waitFor(() => !!rejectOld);
    panel.webview.postMessage = () => Promise.resolve(true);
    doc.setText(spec('Segundo'));
    h.change(doc);
    rejectOld(new Error('falló el envío anterior'));
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.deepEqual(h.errors, []);
});
