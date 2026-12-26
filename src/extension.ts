import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs/promises';
import { randomBytes } from 'crypto';
import type { ValidationIssue } from './openapi.mjs' with { 'resolution-mode': 'import' };

// Obtiene la ruta real en disco de los assets de swagger-ui-dist
const swaggerUiDistPath = path.dirname(require.resolve('swagger-ui-dist/package.json'));

export function activate(context: vscode.ExtensionContext) {
    let currentPanel: vscode.WebviewPanel | undefined = undefined;
    let activeDoc: vscode.TextDocument | undefined = undefined;
    let webviewReady = false;
    let revision = 0;
    let documentGeneration = 0;
    let validation: AbortController | undefined;
    let pendingValidation: NodeJS.Timeout | undefined;
    let localFiles = new Set<string>();
    let referenceWatchers: vscode.FileSystemWatcher[] = [];
    const approvals = new Map<string, Promise<boolean>>();
    const remoteCache = new Map<string, { body: string; finalUrl: string }>();
    const diagnostics = vscode.languages.createDiagnosticCollection('oas-local-preview');

    function sendMessage(
        panel: vscode.WebviewPanel,
        message: { type: 'updateSpec'; spec: object; revision: number; documentGeneration: number }
            | { type: 'validationError'; message: string; revision: number }
    ) {
        const reportFailure = (error?: unknown) => {
            if (currentPanel === panel && revision === message.revision) {
                const detail = error instanceof Error ? error.message : error === undefined ? '' : String(error);
                void vscode.window.showErrorMessage(
                    `No se pudo actualizar la vista previa de OpenAPI${detail ? `: ${detail}` : '.'}`
                );
            }
        };
        try {
            void panel.webview.postMessage(message).then(delivered => {
                if (!delivered) {
                    reportFailure();
                }
            }, reportFailure);
        } catch (error: unknown) {
            reportFailure(error);
        }
    }

    function clearWatchers() {
        referenceWatchers.forEach(watcher => watcher.dispose());
        referenceWatchers = [];
        localFiles.clear();
    }

    function sameFile(first: string, second: string): boolean {
        return path.relative(path.resolve(first), path.resolve(second)) === '';
    }

    function publishDiagnostics(document: vscode.TextDocument, issues: ValidationIssue[]) {
        diagnostics.clear();
        const byUri = new Map<string, { uri: vscode.Uri; diagnostics: vscode.Diagnostic[] }>();
        for (const problem of issues) {
            const isRemote = /^https:/i.test(problem.file);
            const uri = isRemote || document.uri.scheme !== 'file' || sameFile(problem.file, document.uri.fsPath)
                ? document.uri : vscode.Uri.file(problem.file);
            const range = isRemote
                ? new vscode.Range(0, 0, 0, 1)
                : new vscode.Range(problem.line, problem.column, problem.endLine, problem.endColumn);
            const entry = byUri.get(uri.toString()) ?? { uri, diagnostics: [] };
            const diagnostic = new vscode.Diagnostic(
                range,
                problem.message,
                problem.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning
            );
            diagnostic.source = 'OAS Local Preview';
            entry.diagnostics.push(diagnostic);
            byUri.set(uri.toString(), entry);
        }
        for (const entry of byUri.values()) {
            diagnostics.set(entry.uri, entry.diagnostics);
        }
    }

    function approveOrigin(origin: string): Promise<boolean> {
        let approval = approvals.get(origin);
        if (!approval) {
            approval = Promise.resolve(vscode.window.showWarningMessage(
                `La especificación solicita acceder a ${origin}. El servidor recibirá la ruta y los parámetros de las referencias. Permitir durante esta vista previa?`,
                { modal: true },
                'Permitir'
            )).then(choice => choice === 'Permitir');
            approvals.set(origin, approval);
        }
        return approval;
    }

    function watchReferences(files: Set<string>) {
        clearWatchers();
        localFiles = files;
        for (const file of files) {
            const watcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(path.dirname(file), path.basename(file))
            );
            const refresh = () => {
                if (currentPanel && activeDoc && webviewReady) {
                    scheduleValidation(currentPanel, activeDoc, false);
                }
            };
            watcher.onDidChange(refresh);
            watcher.onDidCreate(refresh);
            watcher.onDidDelete(refresh);
            referenceWatchers.push(watcher);
        }
    }

    function scheduleValidation(panel: vscode.WebviewPanel, document: vscode.TextDocument, immediate: boolean) {
        const currentRevision = ++revision;
        const currentDocumentGeneration = documentGeneration;
        validation?.abort();
        if (pendingValidation) {
            clearTimeout(pendingValidation);
        }
        const controller = new AbortController();
        validation = controller;
        const isCurrent = () => currentPanel === panel && activeDoc === document &&
            revision === currentRevision && !controller.signal.aborted;
        pendingValidation = setTimeout(() => {
            pendingValidation = undefined;
            void (async () => {
                try {
                    const { validateOpenApi, maxDocumentBytes } = await import('./openapi.mjs');
                    if (!isCurrent()) {
                        return;
                    }
                    const length = document.offsetAt(document.lineAt(document.lineCount - 1).range.end);
                    if (length > maxDocumentBytes) {
                        const message = 'El documento OpenAPI supera el límite de 5 MiB.';
                        clearWatchers();
                        publishDiagnostics(document, [{
                            file: document.uri.fsPath,
                            line: 0,
                            column: 0,
                            endLine: 0,
                            endColumn: 1,
                            severity: 'error',
                            message
                        }]);
                        sendMessage(panel, { type: 'validationError', message, revision: currentRevision });
                        return;
                    }
                    const text = document.getText();
                    const file = document.uri.scheme === 'file' ? document.uri.fsPath : undefined;
                    const folders = vscode.workspace.workspaceFolders;
                    const roots = folders?.length
                        ? folders.filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath)
                        : file ? [path.dirname(file)] : [];
                    const result = await validateOpenApi({
                        text,
                        documentPath: file,
                        json: path.extname(document.fileName).toLowerCase() === '.json',
                        workspaceRoots: roots,
                        trusted: vscode.workspace.isTrusted,
                        signal: controller.signal,
                        readLocal: async (requested, canonical) => {
                            const openDocument = vscode.workspace.textDocuments.find(candidate =>
                                candidate.uri.scheme === 'file' &&
                                (sameFile(candidate.uri.fsPath, requested) || sameFile(candidate.uri.fsPath, canonical))
                            );
                            return openDocument ? openDocument.getText() : fs.readFile(canonical, 'utf8');
                        },
                        approveOrigin: async origin => {
                            controller.signal.throwIfAborted();
                            return approveOrigin(origin);
                        },
                        remoteCache
                    });
                    if (!isCurrent()) {
                        return;
                    }
                    watchReferences(result.localFiles);
                    publishDiagnostics(document, result.issues);
                    if (result.spec) {
                        sendMessage(panel, {
                            type: 'updateSpec', spec: result.spec, revision: currentRevision,
                            documentGeneration: currentDocumentGeneration
                        });
                    } else {
                        const message = result.issues[0]?.message ?? 'No se pudo validar la especificación.';
                        sendMessage(panel, { type: 'validationError', message, revision: currentRevision });
                    }
                } catch (error: unknown) {
                    if (!isCurrent()) {
                        return;
                    }
                    const message = `No se pudo validar OpenAPI: ${error instanceof Error ? error.message : String(error)}`;
                    publishDiagnostics(document, [{
                        file: document.uri.fsPath,
                        line: 0,
                        column: 0,
                        endLine: 0,
                        endColumn: 1,
                        severity: 'error',
                        message
                    }]);
                    sendMessage(panel, { type: 'validationError', message, revision: currentRevision });
                }
            })();
        }, immediate ? 0 : 200);
    }

    const disposable = vscode.commands.registerCommand('oasPreview.open', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('Abre un archivo YAML o JSON de OpenAPI primero.');
            return;
        }

        validation?.abort();
        clearWatchers();
        diagnostics.clear();
        approvals.clear();
        remoteCache.clear();
        if (activeDoc?.uri.toString() !== editor.document.uri.toString()) {
            documentGeneration++;
        }
        activeDoc = editor.document;

        if (currentPanel) {
            currentPanel.title = `Swagger: ${path.basename(editor.document.fileName)}`;
            currentPanel.reveal(vscode.ViewColumn.Beside);
            if (webviewReady) {
                sendMessage(currentPanel, { type: 'validationError', message: 'Validando OpenAPI...', revision: ++revision });
                scheduleValidation(currentPanel, activeDoc, true);
            }
        } else {
            currentPanel = vscode.window.createWebviewPanel(
                'oasPreview',
                `Swagger: ${path.basename(editor.document.fileName)}`,
                vscode.ViewColumn.Beside,
                {
                    enableScripts: true,
                    retainContextWhenHidden: true,
                    localResourceRoots: [vscode.Uri.file(swaggerUiDistPath)]
                }
            );

            // Convertimos las rutas locales a URIs seguras que el Webview permite cargar
            const cssUri = currentPanel.webview.asWebviewUri(
                vscode.Uri.file(path.join(swaggerUiDistPath, 'swagger-ui.css'))
            );
            const bundleJsUri = currentPanel.webview.asWebviewUri(
                vscode.Uri.file(path.join(swaggerUiDistPath, 'swagger-ui-bundle.js'))
            );

            const panel = currentPanel;
            panel.webview.onDidReceiveMessage(message => {
                if (message?.type === 'ready' && currentPanel === panel && activeDoc) {
                    webviewReady = true;
                    scheduleValidation(panel, activeDoc, true);
                }
            }, null, context.subscriptions);

            panel.webview.html = getWebviewContent(
                panel.webview,
                cssUri,
                bundleJsUri
            );

            panel.onDidDispose(() => {
                if (currentPanel === panel) {
                    currentPanel = undefined;
                    activeDoc = undefined;
                    webviewReady = false;
                    validation?.abort();
                    if (pendingValidation) {
                        clearTimeout(pendingValidation);
                    }
                    clearWatchers();
                    diagnostics.clear();
                    approvals.clear();
                    remoteCache.clear();
                }
            }, null, context.subscriptions);
        }
    });

    const changeSubscription = vscode.workspace.onDidChangeTextDocument(event => {
        if (currentPanel && webviewReady && activeDoc &&
            (event.document.uri.toString() === activeDoc.uri.toString() ||
                (event.document.uri.scheme === 'file' &&
                    [...localFiles].some(file => sameFile(file, event.document.uri.fsPath))))) {
            scheduleValidation(currentPanel, activeDoc, false);
        }
    });

    context.subscriptions.push(disposable, changeSubscription, diagnostics);
}

function getWebviewContent(
    webview: vscode.Webview,
    cssUri: vscode.Uri,
    bundleJsUri: vscode.Uri
): string {
    const nonce = randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; img-src ${webview.cspSource} data: https:; connect-src *;">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="stylesheet" type="text/css" href="${cssUri}">
    <style>
        /* Fondo claro para que el texto oscuro por defecto de Swagger UI sea siempre legible */
        body { margin: 0; padding: 0; background-color: #fafafa; color: #3b4151; }
        #error-banner {
            display: none;
            background: #ffeef0;
            color: #b31d28;
            padding: 8px 16px;
            font-family: monospace;
            font-size: 12px;
            border-bottom: 1px solid #fdaeb7;
            position: sticky;
            top: 0;
            z-index: 9999;
        }
    </style>
</head>
<body>
    <div id="error-banner" role="alert" aria-live="assertive"></div>
    <div id="swagger-ui"></div>

    <script src="${bundleJsUri}"></script>
    <script nonce="${nonce}">
        let ui = null;
        let currentDocumentGeneration = null;
        let lastRevision = 0;
        const errorBanner = document.getElementById('error-banner');
        const swaggerContainer = document.getElementById('swagger-ui');

        window.addEventListener('message', event => {
            const message = event.data;
            if (!message || (message.type !== 'updateSpec' && message.type !== 'validationError') ||
                !Number.isSafeInteger(message.revision) || message.revision <= lastRevision) {
                return;
            }
            lastRevision = message.revision;

            if (message.type === 'updateSpec' && message.spec && Number.isSafeInteger(message.documentGeneration)) {
                errorBanner.style.display = 'none';
                swaggerContainer.style.display = '';
                if (!ui || currentDocumentGeneration !== message.documentGeneration) {
                    ui = SwaggerUIBundle({
                        spec: message.spec,
                        dom_id: '#swagger-ui',
                        deepLinking: false,
                        persistAuthorization: false,
                        presets: [
                            SwaggerUIBundle.presets.apis
                        ]
                    });
                    currentDocumentGeneration = message.documentGeneration;
                } else {
                    // Actualiza la especificación sin perder el estado ni recargar toda la página
                    ui.specActions.updateJsonSpec(message.spec);
                }
            } else if (message.type === 'validationError') {
                errorBanner.textContent = message.message;
                errorBanner.style.display = 'block';
                swaggerContainer.style.display = 'none';
            }
        });
        acquireVsCodeApi().postMessage({ type: 'ready' });
    </script>
</body>
</html>`;
}

export function deactivate() {}