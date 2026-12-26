const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const vm = require('node:vm');

const extensionPath = path.resolve(__dirname, '..', 'dist', 'extension.js');
const extensionSource = fs.readFileSync(extensionPath, 'utf8');

function createHarness() {
    const panels = [];
    const warnings = [];
    const errors = [];
    const subscriptions = [];
    let command;
    let onChange;

    const vscode = {
        ViewColumn: { Beside: 2 },
        Uri: { file: filePath => ({ fsPath: filePath }) },
        commands: {
            registerCommand: (_id, callback) => {
                command = callback;
                return { dispose() {} };
            }
        },
        window: {
            activeTextEditor: undefined,
            showWarningMessage: message => warnings.push(message),
            showErrorMessage: message => errors.push(message),
            createWebviewPanel: (_type, title, _column, options) => {
                const panel = {
                    title,
                    options,
                    messages: [],
                    revealCount: 0,
                    webview: {
                        cspSource: 'test-resource:',
                        asWebviewUri: uri => `test-resource:${uri.fsPath}`,
                        onDidReceiveMessage: callback => { panel.onDidReceiveMessage = callback; },
                        postMessage: message => {
                            panel.messages.push(message);
                            if (panel.onMessage) {
                                panel.onMessage({ data: message });
                            }
                            return Promise.resolve(true);
                        }
                    },
                    reveal: () => { panel.revealCount++; },
                    onDidDispose: callback => { panel.onDispose = callback; },
                    dispose: () => panel.onDispose()
                };
                panels.push(panel);
                return panel;
            }
        },
        workspace: {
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
    module.exports.activate({ subscriptions });

    return {
        panels,
        warnings,
        errors,
        setEditor: document => { vscode.window.activeTextEditor = document ? { document } : undefined; },
        open: () => command(),
        change: document => onChange({ document })
    };
}

function document(name, content) {
    return {
        uri: { toString: () => `file:///${name}` },
        fileName: name,
        getText: () => content,
        setText: value => { content = value; }
    };
}

function startWebview(panel) {
    const match = panel.webview.html.match(/<script>\s*([\s\S]*?)<\/script>/);
    assert.ok(match, 'Expected inline webview script');
    const banner = { style: {}, textContent: '' };
    const specs = [];
    const ui = { specActions: { updateJsonSpec: spec => specs.push(spec) } };
    function SwaggerUIBundle(options) {
        specs.push(options.spec);
        return ui;
    }
    SwaggerUIBundle.presets = { apis: {} };
    vm.runInNewContext(match[1], {
        document: { getElementById: () => banner },
        window: { addEventListener: (_event, handler) => { panel.onMessage = handler; } },
        acquireVsCodeApi: () => ({ postMessage: message => panel.onDidReceiveMessage(message) }),
        SwaggerUIBundle
    });
    return { banner, specs };
}

test('advierte cuando no hay editor activo', () => {
    const h = createHarness();
    h.open();
    assert.equal(h.panels.length, 0);
    assert.match(h.warnings[0], /Abre un archivo YAML/);
});

test('abre la vista y actualiza el contenido sin guardar', () => {
    const h = createHarness();
    const doc = document('api.yaml', 'openapi: 3.0.3\ninfo:\n  title: Inicial');
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    assert.equal(panel.title, 'Swagger: api.yaml');
    assert.equal(panel.options.enableScripts, true);
    const view = startWebview(panel);
    assert.equal(view.specs[0].info.title, 'Inicial');

    doc.setText('openapi: 3.0.3\ninfo:\n  title: Editado');
    h.change(doc);
    assert.equal(view.specs.at(-1).info.title, 'Editado');
});

test('muestra errores YAML y se recupera al corregirlos', () => {
    const h = createHarness();
    const doc = document('api.yaml', 'info:\n  title: Correcto');
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);

    doc.setText('info: [');
    h.change(doc);
    assert.equal(panel.messages.at(-1).type, 'yamlError');
    assert.equal(view.banner.style.display, 'block');
    assert.match(view.banner.textContent, /Error de sintaxis YAML/);
    assert.equal(view.specs.length, 1);

    doc.setText('info:\n  title: Corregido');
    h.change(doc);
    assert.equal(view.banner.style.display, 'none');
    assert.equal(view.specs.at(-1).info.title, 'Corregido');
});

test('reutiliza el panel y solo sigue el documento seleccionado', () => {
    const h = createHarness();
    const first = document('first.yaml', 'info:\n  title: Primero');
    const second = document('second.yaml', 'info:\n  title: Segundo');
    h.setEditor(first);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);

    h.setEditor(second);
    h.open();
    assert.equal(h.panels.length, 1);
    assert.equal(panel.revealCount, 1);
    assert.equal(panel.title, 'Swagger: second.yaml');
    assert.equal(view.specs.at(-1).info.title, 'Segundo');

    const count = view.specs.length;
    first.setText('info:\n  title: Ignorado');
    h.change(first);
    assert.equal(view.specs.length, count);
    second.setText('info:\n  title: Actualizado');
    h.change(second);
    assert.equal(view.specs.at(-1).info.title, 'Actualizado');
});

test('deja de actualizar un panel cerrado y crea otro al reabrir', () => {
    const h = createHarness();
    const doc = document('api.yaml', 'info:\n  title: Original');
    h.setEditor(doc);
    h.open();
    const [closed] = h.panels;
    closed.dispose();
    const count = closed.messages.length;
    doc.setText('info:\n  title: Nuevo');
    h.change(doc);
    assert.equal(closed.messages.length, count);

    h.open();
    const reopened = h.panels[1];
    startWebview(closed);
    assert.equal(closed.messages.length, count);
    closed.dispose();
    const view = startWebview(reopened);
    assert.notEqual(reopened, closed);
    assert.equal(view.specs[0].info.title, 'Nuevo');
});

test('espera al webview y envía el documento más reciente', () => {
    const h = createHarness();
    const first = document('first.yaml', 'info:\n  title: Primero');
    const second = document('second.yaml', 'info:\n  title: Segundo');
    h.setEditor(first);
    h.open();
    const [panel] = h.panels;
    first.setText('info:\n  title: Cambiado');
    h.change(first);
    h.setEditor(second);
    h.open();
    assert.equal(panel.title, 'Swagger: second.yaml');
    second.setText('info:\n  title: Más reciente');
    h.change(second);
    assert.equal(panel.messages.length, 0);

    const view = startWebview(panel);
    assert.equal(view.specs.length, 1);
    assert.equal(view.specs[0].info.title, 'Más reciente');
});

test('ignora actualizaciones y errores antiguos entregados fuera de orden', () => {
    const h = createHarness();
    const doc = document('api.yaml', 'info:\n  title: Inicial');
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    const view = startWebview(panel);

    doc.setText('info: [');
    h.change(doc);
    doc.setText('info:\n  title: Reciente');
    h.change(doc);

    panel.onMessage({ data: panel.messages[1] });
    panel.onMessage({ data: panel.messages[0] });
    assert.equal(view.banner.style.display, 'none');
    assert.equal(view.specs.at(-1).info.title, 'Reciente');

    doc.setText('info: [');
    h.change(doc);
    panel.onMessage({ data: panel.messages[2] });
    assert.equal(view.banner.style.display, 'block');

    const reloaded = startWebview(panel);
    panel.onMessage({ data: panel.messages[0] });
    assert.equal(reloaded.banner.style.display, 'block');
    assert.equal(reloaded.specs.length, 0);
});

test('notifica los errores de entrega de la actualización vigente', async () => {
    for (const result of [
        () => Promise.resolve(false),
        () => Promise.reject(new Error('falló el envío')),
        () => { throw new Error('falló el envío'); }
    ]) {
        const h = createHarness();
        h.setEditor(document('api.yaml', 'info:\n  title: API'));
        h.open();
        const [panel] = h.panels;
        panel.webview.postMessage = result;
        startWebview(panel);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(h.errors.length, 1);
        assert.match(h.errors[0], /No se pudo actualizar la vista previa/);
    }
});

test('no notifica errores de entrega de actualizaciones reemplazadas', async () => {
    const h = createHarness();
    const doc = document('api.yaml', 'info:\n  title: Primero');
    h.setEditor(doc);
    h.open();
    const [panel] = h.panels;
    let rejectOld;
    panel.webview.postMessage = () => new Promise((_resolve, reject) => { rejectOld = reject; });
    startWebview(panel);

    panel.webview.postMessage = () => Promise.resolve(true);
    doc.setText('info:\n  title: Segundo');
    h.change(doc);
    rejectOld(new Error('falló el envío anterior'));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(h.errors, []);
});
