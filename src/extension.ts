import * as vscode from 'vscode';
import * as path from 'path';
import * as yaml from 'js-yaml';

// Obtiene la ruta real en disco de los assets de swagger-ui-dist
const swaggerUiDistPath = path.dirname(require.resolve('swagger-ui-dist/package.json'));

export function activate(context: vscode.ExtensionContext) {
    let currentPanel: vscode.WebviewPanel | undefined = undefined;
    let activeDoc: vscode.TextDocument | undefined = undefined;
    let webviewReady = false;

    const disposable = vscode.commands.registerCommand('oasPreview.open', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('Abre un archivo YAML de OpenAPI primero.');
            return;
        }

        activeDoc = editor.document;

        if (currentPanel) {
            currentPanel.reveal(vscode.ViewColumn.Beside);
            if (webviewReady) {
                sendSpecToWebview(currentPanel, activeDoc.getText());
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
                    sendSpecToWebview(panel, activeDoc.getText());
                }
            }, null, context.subscriptions);

            panel.webview.html = getWebviewContent(
                panel.webview,
                cssUri,
                bundleJsUri
            );

            panel.onDidDispose(() => {
                currentPanel = undefined;
                webviewReady = false;
            }, null, context.subscriptions);
        }
    });

    // Escucha cambios en tiempo real mientras editas el archivo YAML
    const changeSubscription = vscode.workspace.onDidChangeTextDocument(event => {
        if (currentPanel && webviewReady && activeDoc && event.document.uri.toString() === activeDoc.uri.toString()) {
            sendSpecToWebview(currentPanel, event.document.getText());
        }
    });

    context.subscriptions.push(disposable, changeSubscription);
}

function sendSpecToWebview(panel: vscode.WebviewPanel, yamlContent: string) {
    try {
        const spec = yaml.load(yamlContent);
        panel.webview.postMessage({ type: 'updateSpec', spec });
    } catch (err: any) {
        // Si hay un error de sintaxis YAML mientras escribes, lo notificamos suavemente en el panel
        panel.webview.postMessage({ type: 'yamlError', message: err.message });
    }
}

function getWebviewContent(
    webview: vscode.Webview,
    cssUri: vscode.Uri,
    bundleJsUri: vscode.Uri
): string {
    return `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data: https:; connect-src *;">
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
    <div id="error-banner"></div>
    <div id="swagger-ui"></div>

    <script src="${bundleJsUri}"></script>
    <script>
        let ui = null;
        const errorBanner = document.getElementById('error-banner');

        window.addEventListener('message', event => {
            const message = event.data;

            if (message.type === 'updateSpec' && message.spec) {
                errorBanner.style.display = 'none';
                if (!ui) {
                    ui = SwaggerUIBundle({
                        spec: message.spec,
                        dom_id: '#swagger-ui',
                        deepLinking: false,
                        presets: [
                            SwaggerUIBundle.presets.apis
                        ]
                    });
                } else {
                    // Actualiza la especificación sin perder el estado ni recargar toda la página
                    ui.specActions.updateJsonSpec(message.spec);
                }
            } else if (message.type === 'yamlError') {
                errorBanner.textContent = 'Error de sintaxis YAML: ' + message.message;
                errorBanner.style.display = 'block';
            }
        });
        acquireVsCodeApi().postMessage({ type: 'ready' });
    </script>
</body>
</html>`;
}

export function deactivate() {}