import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import { spawn } from 'child_process';
import * as path from 'path';

type OAuthPanel = vscode.WebviewPanel;

interface PendingOAuth {
    panel: OAuthPanel;
    requestId: string;
    generation: number;
    state: string;
    redirectUri?: string;
    timeout?: NodeJS.Timeout;
}

function browserCommand(url: string): { executable: string; args: string[] } {
    if (vscode.env.remoteName || vscode.env.uiKind !== vscode.UIKind.Desktop) {
        throw new Error('OAuth2 con redirección solo está disponible en VS Code de escritorio local.');
    }
    if (process.platform === 'win32') {
        if (!process.env.SystemRoot) {
            throw new Error('No se encontró la carpeta del sistema para abrir el navegador.');
        }
        return {
            executable: path.join(process.env.SystemRoot, 'System32', 'rundll32.exe'),
            args: ['url.dll,FileProtocolHandler', url]
        };
    }
    if (process.platform === 'darwin') {
        return { executable: '/usr/bin/open', args: [url] };
    }
    throw new Error('La apertura del navegador para OAuth2 requiere Windows o macOS.');
}

function openBrowser({ executable, args }: { executable: string; args: string[] }): Promise<void> {
    // Preserve the nested redirect_uri encoding when opening the browser.
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: 'ignore', windowsHide: true });
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`El navegador no pudo abrirse (código ${code}, señal ${signal}).`));
            }
        });
    });
}

export function createOAuthBridge(
    context: vscode.ExtensionContext,
    isCurrent: (panel: OAuthPanel, generation: number) => boolean
) {
    let pending: PendingOAuth | undefined;

    async function send(panel: OAuthPanel, message: object): Promise<void> {
        try {
            if (!await panel.webview.postMessage(message)) {
                throw new Error('El panel no recibió la respuesta.');
            }
        } catch (error: unknown) {
            const detail = error instanceof Error ? error.message : String(error);
            void vscode.window.showErrorMessage(`No se pudo comunicar el resultado de OAuth2: ${detail}`);
        }
    }

    function clear(): PendingOAuth | undefined {
        const previous = pending;
        pending = undefined;
        if (previous?.timeout) {
            clearTimeout(previous.timeout);
        }
        return previous;
    }

    function cancel(reason?: string): void {
        const previous = clear();
        if (previous && reason && isCurrent(previous.panel, previous.generation)) {
            void send(previous.panel, { type: 'oauthError', requestId: previous.requestId, message: reason });
        }
    }

    function active(request: PendingOAuth): boolean {
        return pending === request && isCurrent(request.panel, request.generation);
    }

    async function start(panel: OAuthPanel, generation: number, requestId: string, authorizationUrl: string) {
        cancel('Se inició otra autorización OAuth2.');
        const request: PendingOAuth = {
            panel, generation, requestId, state: randomBytes(32).toString('base64url')
        };
        pending = request;
        try {
            if (authorizationUrl.length > 16384) {
                throw new Error('La URL de autorización supera el tamaño permitido.');
            }
            const url = new URL(authorizationUrl);
            if (url.protocol !== 'https:' || url.username || url.password ||
                url.searchParams.getAll('response_type').length !== 1 ||
                url.searchParams.get('response_type') !== 'code' ||
                url.searchParams.getAll('code_challenge_method').length !== 1 ||
                url.searchParams.get('code_challenge_method') !== 'S256' ||
                url.searchParams.getAll('code_challenge').length !== 1 ||
                !/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('code_challenge') ?? '')) {
                throw new Error('Solo se admite authorization code con PKCE y una URL HTTPS sin credenciales.');
            }
            const callback = await vscode.env.asExternalUri(
                vscode.Uri.parse(`${vscode.env.uriScheme}://${context.extension.id}/oauth2/callback`)
            );
            if (!active(request)) {
                return;
            }
            request.redirectUri = callback.toString();
            url.searchParams.set('redirect_uri', request.redirectUri);
            url.searchParams.set('state', request.state);
            const command = browserCommand(url.href);
            let choice: string | undefined;
            do {
                choice = await vscode.window.showInformationMessage(
                    `Registra esta URL de redirección en tu proveedor OAuth2:\n${request.redirectUri}\n\nSe abrirá ${url.origin} en el navegador.`,
                    { modal: true },
                    'Abrir navegador',
                    'Copiar URL'
                );
                if (!active(request)) {
                    return;
                }
                if (choice === 'Copiar URL') {
                    await vscode.env.clipboard.writeText(request.redirectUri);
                }
            } while (choice === 'Copiar URL' && active(request));
            if (!active(request)) {
                return;
            }
            if (choice !== 'Abrir navegador') {
                cancel('Se canceló la autorización OAuth2.');
                return;
            }
            request.timeout = setTimeout(() => {
                if (active(request)) {
                    cancel('La autorización OAuth2 agotó el tiempo de espera.');
                }
            }, 5 * 60 * 1000);
            await openBrowser(command);
        } catch (error: unknown) {
            if (active(request)) {
                const detail = error instanceof Error ? error.message : String(error);
                cancel(`No se pudo iniciar OAuth2: ${detail}`);
            }
        }
    }

    const handler = vscode.window.registerUriHandler({
        handleUri(uri) {
            const request = pending;
            if (!request || !active(request) || !request.redirectUri || uri.path !== '/oauth2/callback') {
                return;
            }
            const params = new URLSearchParams(uri.query);
            const states = params.getAll('state');
            const codes = params.getAll('code');
            const errors = params.getAll('error');
            if (states.length !== 1 || states[0] !== request.state ||
                !((codes.length === 1 && codes[0] && codes[0].length <= 8192 && errors.length === 0) ||
                    (errors.length === 1 && errors[0] && errors[0].length <= 256 && codes.length === 0))) {
                void vscode.window.showWarningMessage('Se rechazó una respuesta OAuth2 inválida o no solicitada.');
                return;
            }
            clear();
            if (errors.length) {
                void send(request.panel, {
                    type: 'oauthError', requestId: request.requestId,
                    message: `El proveedor rechazó la autorización: ${errors[0]}`
                });
            } else {
                void send(request.panel, {
                    type: 'oauthResult', requestId: request.requestId,
                    code: codes[0], redirectUri: request.redirectUri
                });
            }
        }
    });

    return {
        start,
        cancel,
        dispose() {
            clear();
            handler.dispose();
        }
    };
}
