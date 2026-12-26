const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const vm = require('node:vm');

const extensionPath = path.resolve(__dirname, '..', 'dist', 'extension.js');
const extensionSource = fs.readFileSync(extensionPath, 'utf8');

test('incluye los avisos legales de los módulos compilados', () => {
    const notices = fs.readFileSync(path.join(__dirname, '..', 'dist', 'THIRD_PARTY_NOTICES.txt'), 'utf8');
    assert.match(notices, /@redocly\/openapi-core@/);
    assert.match(notices, /Copyright 2019 Redocly Inc\./);
    assert.match(notices, /js-yaml@/);
});

function createHarness(t) {
    const panels = [];
    const warnings = [];
    const errors = [];
    let command;
    let onChange;
    const uri = filePath => ({
        scheme: 'file',
        fsPath: path.resolve(filePath),
        toString() { return this.fsPath; }
    });
    const vscode = {
        ViewColumn: { Beside: 2 },
        Uri: { file: uri },
        Range: class { constructor(...args) { this.args = args; } },
        Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
        DiagnosticSeverity: { Error: 0, Warning: 1 },
        RelativePattern: class {},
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
            showWarningMessage: message => { warnings.push(message); return Promise.resolve(undefined); },
            showErrorMessage: message => { errors.push(message); return Promise.resolve(undefined); },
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
            createFileSystemWatcher: () => ({
                onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {}
            }),
            onDidChangeTextDocument: callback => {
                onChange = callback;
                return { dispose() {} };
            }
        }
    };
    const realRequire = createRequire(extensionPath);
    const testRequire = id => id === 'vscode' ? vscode : realRequire(id);
    testRequire.resolve = realRequire.resolve.bind(realRequire);
    const module = { exports: {} };
    const wrapper = vm.runInThisContext(
        `(function(require, module, exports) { ${extensionSource}\n})`,
        { filename: extensionPath }
    );
    wrapper(testRequire, module, module.exports);
    module.exports.activate({ subscriptions: [] });
    t.after(() => panels.filter(panel => !panel.disposed).forEach(panel => panel.dispose()));
    return {
        panels, warnings, errors,
        setEditor: document => { vscode.window.activeTextEditor = document ? { document } : undefined; },
        open: () => command(),
        change: document => onChange({ document })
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
    const banner = { style: {}, textContent: '' };
    const container = { style: {} };
    const specs = [];
    const ui = { specActions: { updateJsonSpec: value => specs.push(value) } };
    function SwaggerUIBundle(options) {
        specs.push(options.spec);
        return ui;
    }
    SwaggerUIBundle.presets = { apis: {} };
    vm.runInNewContext(match[1], {
        document: { getElementById: id => id === 'error-banner' ? banner : container },
        window: { addEventListener: (_event, handler) => { panel.onMessage = handler; } },
        acquireVsCodeApi: () => ({ postMessage: message => panel.onDidReceiveMessage(message) }),
        SwaggerUIBundle
    });
    return { banner, container, specs };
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
    assert.match(html, /id="error-banner" role="alert" aria-live="assertive"/);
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
