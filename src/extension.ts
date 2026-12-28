import * as vscode from 'vscode';
import * as path from 'path';
import { randomBytes } from 'crypto';
import { createOAuthBridge } from './oauth';
import { redactDiagnosticUrls } from './diagnosticText';
import type { CachedRemoteReference, ValidationIssue } from './openapi.mjs' with { 'resolution-mode': 'import' };

// Obtiene la ruta real en disco de los assets de swagger-ui-dist
const swaggerUiDistPath = path.dirname(require.resolve('swagger-ui-dist/package.json'));

interface PreviewIssue {
    file: string;
    line: number | null;
    code: string;
    message: string;
    severity: 'error' | 'warn';
}

export function activate(context: vscode.ExtensionContext) {
    let currentPanel: vscode.WebviewPanel | undefined = undefined;
    let activeDoc: vscode.TextDocument | undefined = undefined;
    let webviewReady = false;
    let revision = 0;
    let documentGeneration = 0;
    let validation: AbortController | undefined;
    let pendingValidation: NodeJS.Timeout | undefined;
    const localFiles = new Set<string>();
    const referenceWatchers = new Map<string, vscode.FileSystemWatcher>();
    const approvals = new Map<string, Promise<boolean>>();
    const remoteCache = new Map<string, CachedRemoteReference>();
    const diagnostics = vscode.languages.createDiagnosticCollection('oas-local-preview');
    const oauth = createOAuthBridge(
        context,
        (panel, generation) => currentPanel === panel && documentGeneration === generation
    );

    function sendMessage(
        panel: vscode.WebviewPanel,
        message: { type: 'updateSpec'; spec: object; issues: PreviewIssue[]; revision: number; documentGeneration: number }
            | { type: 'validationError'; issues: PreviewIssue[]; revision: number }
            | { type: 'validationPending'; revision: number }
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
        referenceWatchers.clear();
        localFiles.clear();
    }

    function sameFile(first: string, second: string): boolean {
        return path.relative(path.resolve(first), path.resolve(second)) === '';
    }

    function publishDiagnostics(
        document: vscode.TextDocument,
        issues: ValidationIssue[],
        openReferencePaths = new Map<string, vscode.Uri>()
    ) {
        diagnostics.clear();
        const byUri = new Map<string, { uri: vscode.Uri; diagnostics: vscode.Diagnostic[] }>();
        for (const problem of issues) {
            const isRemote = /^https:/i.test(problem.file);
            const uri = isRemote || document.uri.scheme !== 'file' || sameFile(problem.file, document.uri.fsPath)
                ? document.uri : openReferencePaths.get(path.resolve(problem.file)) ?? vscode.Uri.file(problem.file);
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
            diagnostic.code = problem.code;
            entry.diagnostics.push(diagnostic);
            byUri.set(uri.toString(), entry);
        }
        for (const entry of byUri.values()) {
            diagnostics.set(entry.uri, entry.diagnostics);
        }
    }

    function previewIssues(document: vscode.TextDocument, issues: ValidationIssue[]): PreviewIssue[] {
        return issues.map(problem => {
            let file: string;
            if (/^https:\/\//i.test(problem.file)) {
                const url = new URL(problem.file);
                const hasQuery = Boolean(url.search);
                url.search = '';
                url.hash = '';
                file = `${url.href}${hasQuery ? '?[parámetros ocultos]' : ''}`;
            } else if (document.uri.scheme === 'file') {
                file = path.relative(path.dirname(document.uri.fsPath), problem.file) || path.basename(problem.file);
            } else {
                file = path.basename(problem.file);
            }
            return {
                file,
                line: problem.hasLocation ? problem.line + 1 : null,
                code: problem.code || '—',
                message: problem.message,
                severity: problem.severity
            };
        });
    }

    function generalIssue(document: vscode.TextDocument, message: string): ValidationIssue {
        return {
            file: document.uri.fsPath,
            line: 0,
            column: 0,
            endLine: 0,
            endColumn: 1,
            severity: 'error',
            hasLocation: false,
            message
        };
    }

    function approveReference(url: string): Promise<boolean> {
        let approval = approvals.get(url);
        if (!approval) {
            approval = Promise.resolve(vscode.window.showWarningMessage(
                `La especificación solicita acceder a ${url}. El servidor recibirá esta ruta y sus parámetros. ¿Permitir esta URL durante esta vista previa?`,
                { modal: true },
                'Permitir'
            )).then(choice => choice === 'Permitir');
            approvals.set(url, approval);
        }
        return approval;
    }

    function watchReference(file: string) {
        if (localFiles.has(file)) {
            return;
        }
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(path.dirname(file), path.basename(file))
        );
        localFiles.add(file);
        const refresh = () => {
            if (currentPanel && activeDoc && webviewReady) {
                scheduleValidation(currentPanel, activeDoc, false);
            }
        };
        watcher.onDidChange(refresh);
        watcher.onDidCreate(refresh);
        watcher.onDidDelete(refresh);
        referenceWatchers.set(file, watcher);
    }

    function watchReferences(files: Set<string>) {
        for (const [file, watcher] of referenceWatchers) {
            if (!files.has(file)) {
                watcher.dispose();
                referenceWatchers.delete(file);
                localFiles.delete(file);
            }
        }
        files.forEach(watchReference);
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
                        const issues = [generalIssue(document, message)];
                        publishDiagnostics(document, issues);
                        sendMessage(panel, { type: 'validationError', issues: previewIssues(document, issues), revision: currentRevision });
                        return;
                    }
                    const text = document.getText();
                    const file = document.uri.scheme === 'file' ? document.uri.fsPath : undefined;
                    const folders = vscode.workspace.workspaceFolders;
                    const roots = folders?.length
                        ? folders.filter(folder => folder.uri.scheme === 'file').map(folder => folder.uri.fsPath)
                        : file ? [path.dirname(file)] : [];
                    const openReferencePaths = new Map<string, vscode.Uri>();
                    const result = await validateOpenApi({
                        text,
                        documentPath: file,
                        json: path.extname(document.fileName).toLowerCase() === '.json',
                        workspaceRoots: roots,
                        trusted: vscode.workspace.isTrusted,
                        signal: controller.signal,
                        onLocalReference: reference => {
                            if (isCurrent()) {
                                watchReference(reference);
                            }
                        },
                        readOpenDocument: async (requested, canonical) => {
                            const openDocument = vscode.workspace.textDocuments.find(candidate =>
                                candidate.uri.scheme === 'file' &&
                                (sameFile(candidate.uri.fsPath, requested) || sameFile(candidate.uri.fsPath, canonical))
                            );
                            if (openDocument) {
                                openReferencePaths.set(path.resolve(requested), openDocument.uri);
                            }
                            return openDocument?.getText();
                        },
                        approveReference: async url => {
                            controller.signal.throwIfAborted();
                            return approveReference(url);
                        },
                        remoteCache
                    });
                    if (!isCurrent()) {
                        return;
                    }
                    watchReferences(result.localFiles);
                    publishDiagnostics(document, result.issues, openReferencePaths);
                    if (result.spec) {
                        sendMessage(panel, {
                            type: 'updateSpec', spec: result.spec, issues: previewIssues(document, result.issues), revision: currentRevision,
                            documentGeneration: currentDocumentGeneration
                        });
                    } else {
                        const issues = result.issues.length ? result.issues :
                            [generalIssue(document, 'No se pudo validar la especificación.')];
                        if (!result.issues.length) {
                            publishDiagnostics(document, issues);
                        }
                        sendMessage(panel, { type: 'validationError', issues: previewIssues(document, issues), revision: currentRevision });
                    }
                } catch (error: unknown) {
                    if (!isCurrent()) {
                        return;
                    }
                    const message = redactDiagnosticUrls(`No se pudo validar OpenAPI: ${error instanceof Error ? error.message : String(error)}`);
                    const issues = [generalIssue(document, message)];
                    publishDiagnostics(document, issues);
                    sendMessage(panel, { type: 'validationError', issues: previewIssues(document, issues), revision: currentRevision });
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
        oauth.cancel('Se canceló la autorización porque se volvió a abrir la vista previa.');
        if (activeDoc?.uri.toString() !== editor.document.uri.toString()) {
            documentGeneration++;
        }
        activeDoc = editor.document;

        if (currentPanel) {
            currentPanel.title = `Swagger: ${path.basename(editor.document.fileName)}`;
            currentPanel.reveal(vscode.ViewColumn.Beside);
            if (webviewReady) {
                sendMessage(currentPanel, { type: 'validationPending', revision: ++revision });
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
                } else if (message?.type === 'oauthStart' && currentPanel === panel && webviewReady &&
                    message.documentGeneration === documentGeneration &&
                    typeof message.requestId === 'string' && /^\d{1,20}$/.test(message.requestId) &&
                    typeof message.authorizationUrl === 'string') {
                    void oauth.start(panel, documentGeneration, message.requestId, message.authorizationUrl);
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
                    oauth.cancel();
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
            oauth.cancel('Se canceló la autorización porque cambió la especificación.');
            scheduleValidation(currentPanel, activeDoc, false);
        }
    });

    context.subscriptions.push(disposable, changeSubscription, diagnostics, oauth);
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
    <title>Vista previa de OpenAPI</title>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; img-src ${webview.cspSource} data: https:; connect-src *;">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <link rel="stylesheet" type="text/css" href="${cssUri}">
    <style>
        /* Fondo claro para que el texto oscuro por defecto de Swagger UI sea siempre legible */
        body { margin: 0; padding: 0; background-color: #fafafa; color: #3b4151; }
        .swagger-ui .info .title small pre,
        .swagger-ui .opblock.opblock-get .opblock-summary-method,
        .swagger-ui .opblock.opblock-post .opblock-summary-method,
        .swagger-ui .opblock.opblock-put .opblock-summary-method,
        .swagger-ui .opblock.opblock-delete .opblock-summary-method,
        .swagger-ui .opblock.opblock-patch .opblock-summary-method,
        .swagger-ui .opblock.opblock-deprecated .opblock-summary-method {
            color: #080a0b;
            text-shadow: none;
        }
        .swagger-ui .opblock.opblock-deprecated { opacity: 1; }
        .swagger-ui .btn.authorize,
        .swagger-ui .scheme-container .btn.authorize {
            color: #176d43;
            border-color: #176d43;
        }
        .swagger-ui .btn.authorize svg,
        .swagger-ui .scheme-container .btn.authorize svg { color: #176d43; }
        #error-banner {
            display: none;
            margin: 16px;
            border: 1px solid #c6d1de;
            border-radius: 6px;
            background: #fff;
            color: #263648;
            font: 14px/1.4 Arial, sans-serif;
        }
        #error-banner:focus, #validation-status:focus { outline: 2px solid #005fb8; outline-offset: -2px; }
        .issues-heading {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px 12px;
            padding: 12px 14px;
            border-bottom: 1px solid #c6d1de;
            background: #f4f7fa;
        }
        .issues-heading h2 { margin: 0; font-size: 16px; }
        #issue-summary { font-weight: bold; }
        .issues-table { border-collapse: collapse; table-layout: fixed; width: 100%; }
        .issues-table th, .issues-table td {
            box-sizing: border-box;
            padding: 8px 4px;
            border-bottom: 1px solid #dce3eb;
            text-align: left;
            vertical-align: top;
            overflow-wrap: anywhere;
        }
        .issues-table th { background: #f4f7fa; }
        .issues-table th:nth-child(1) { width: 14%; }
        .issues-table th:nth-child(2) { width: 18%; }
        .issues-table th:nth-child(3) { width: 10%; }
        .issues-table th:nth-child(4) { width: 16%; }
        .issues-table th:nth-child(5) { width: 42%; }
        .issue-error { color: #a71925; font-weight: bold; }
        .issue-warn { color: #795300; font-weight: bold; }
        .issue-error::before, .issue-warn::before { content: '● '; }
        #preview-unavailable { margin: 0; padding: 10px 14px; }
        #validation-status { display: none; padding: 12px 16px; font: 14px Arial, sans-serif; }
        @media (forced-colors: active) {
            #error-banner, .issues-heading, .issues-table th, .issues-table td { border-color: CanvasText; }
            .issue-error, .issue-warn { color: CanvasText; }
        }
    </style>
</head>
<body>
    <section id="error-banner" role="alert" aria-live="assertive" tabindex="-1">
        <div class="issues-heading">
            <h2>Problemas de OpenAPI</h2>
            <span id="issue-summary"></span>
        </div>
        <table class="issues-table" aria-label="Lista de problemas de OpenAPI">
            <thead><tr>
                <th scope="col">Gravedad</th><th scope="col">Archivo</th><th scope="col">Línea</th>
                <th scope="col">Código</th><th scope="col">Mensaje</th>
            </tr></thead>
            <tbody id="issue-rows"></tbody>
        </table>
        <p id="preview-unavailable">La vista de Swagger no está disponible hasta corregir los errores.</p>
    </section>
    <div id="validation-status" role="status" aria-live="polite" tabindex="-1">Validando OpenAPI...</div>
    <div id="swagger-ui"></div>

    <script src="${bundleJsUri}"></script>
    <script nonce="${nonce}">
        let ui = null;
        let currentDocumentGeneration = null;
        let lastRevision = 0;
        let oauthRequestCounter = 0;
        let pendingOAuth = null;
        const vscode = acquireVsCodeApi();
        const errorBanner = document.getElementById('error-banner');
        const issueSummary = document.getElementById('issue-summary');
        const issueRows = document.getElementById('issue-rows');
        const previewUnavailable = document.getElementById('preview-unavailable');
        const validationStatus = document.getElementById('validation-status');
        const swaggerContainer = document.getElementById('swagger-ui');

        function renderIssues(issues, blocking) {
            issueRows.replaceChildren();
            let errors = 0;
            let warnings = 0;
            for (const issue of issues) {
                const row = document.createElement('tr');
                const severity = document.createElement('td');
                const isError = issue.severity === 'error';
                if (isError) errors++; else warnings++;
                severity.className = isError ? 'issue-error' : 'issue-warn';
                severity.textContent = isError ? 'Error' : 'Advertencia';
                row.appendChild(severity);
                for (const value of [issue.file, issue.line === null ? '—' : String(issue.line), issue.code, issue.message]) {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    row.appendChild(cell);
                }
                issueRows.appendChild(row);
            }
            const counts = [];
            if (errors) counts.push(errors + (errors === 1 ? ' error' : ' errores'));
            if (warnings) counts.push(warnings + (warnings === 1 ? ' advertencia' : ' advertencias'));
            issueSummary.textContent = counts.join(' · ');
            previewUnavailable.style.display = blocking ? 'block' : 'none';
            errorBanner.style.display = issues.length ? 'block' : 'none';
        }

        window.addEventListener('message', event => {
            const message = event.data;
            if (message && (message.type === 'oauthResult' || message.type === 'oauthError')) {
                if (!pendingOAuth || pendingOAuth.requestId !== message.requestId) return;
                const pending = pendingOAuth;
                pendingOAuth = null;
                if (message.type === 'oauthError') {
                    pending.data.errCb({ authId: pending.data.auth.name, source: 'auth', level: 'error', message: message.message });
                } else {
                    pending.data.auth.code = message.code;
                    pending.data.callback({ auth: pending.data.auth, redirectUrl: message.redirectUri });
                }
                return;
            }
            if (!message || (message.type !== 'updateSpec' && message.type !== 'validationError' && message.type !== 'validationPending') ||
                (message.type !== 'validationPending' && !Array.isArray(message.issues)) ||
                !Number.isSafeInteger(message.revision) || message.revision <= lastRevision) {
                return;
            }
            lastRevision = message.revision;

            if (message.type === 'updateSpec' && message.spec && Number.isSafeInteger(message.documentGeneration)) {
                validationStatus.style.display = 'none';
                renderIssues(message.issues, false);
                swaggerContainer.style.display = '';
                if (!ui || currentDocumentGeneration !== message.documentGeneration) {
                    pendingOAuth = null;
                    ui = SwaggerUIBundle({
                        spec: message.spec,
                        dom_id: '#swagger-ui',
                        deepLinking: false,
                        persistAuthorization: false,
                        oauth2RedirectUrl: 'https://oauth.invalid/callback',
                        presets: [
                            SwaggerUIBundle.presets.apis
                        ],
                        plugins: [
                            () => ({
                                statePlugins: {
                                    auth: {
                                        wrapActions: {
                                            authPopup: () => (url, data) => {
                                                const requestId = String(++oauthRequestCounter);
                                                pendingOAuth = { requestId, data };
                                                vscode.postMessage({
                                                    type: 'oauthStart', requestId, authorizationUrl: url,
                                                    documentGeneration: currentDocumentGeneration
                                                });
                                            }
                                        }
                                    }
                                },
                                wrapComponents: {
                                    CloseIcon: (Original, system) => props => system.React.createElement(Original, {
                                        ...props, 'aria-hidden': false, role: 'img', 'aria-label': 'Close'
                                    }),
                                    Button: (Original, system) => props => system.React.createElement(
                                        Original,
                                        props['aria-label'] === 'Apply credentials'
                                            ? { ...props, 'aria-label': 'Authorize: apply credentials' }
                                            : props
                                    )
                                },
                                afterLoad() {
                                    const resolveSubtree = this.fn.resolveSubtree;
                                    this.fn.resolveSubtree = (spec, path, options) => resolveSubtree(
                                        spec,
                                        path,
                                        spec.openapi && /^3\\.1\\./.test(spec.openapi)
                                            ? { ...options, baseDoc: 'https://oas-preview.invalid/openapi.json' }
                                            : options
                                    );
                                }
                            })
                        ]
                    });
                    currentDocumentGeneration = message.documentGeneration;
                    ui.initOAuth({ usePkceWithAuthorizationCodeGrant: true });
                } else {
                    // Actualiza la especificación sin perder el estado ni recargar toda la página
                    ui.specActions.updateJsonSpec(message.spec);
                }
            } else if (message.type === 'validationError') {
                const moveFocus = document.hasFocus() && swaggerContainer.contains(document.activeElement);
                validationStatus.style.display = 'none';
                renderIssues(message.issues, true);
                swaggerContainer.style.display = 'none';
                if (moveFocus) {
                    errorBanner.focus();
                }
            } else if (message.type === 'validationPending') {
                const moveFocus = document.hasFocus() && swaggerContainer.contains(document.activeElement);
                errorBanner.style.display = 'none';
                validationStatus.style.display = 'block';
                swaggerContainer.style.display = 'none';
                if (moveFocus) {
                    validationStatus.focus();
                }
            }
        });
        vscode.postMessage({ type: 'ready' });
    </script>
</body>
</html>`;
}

export function deactivate() {}