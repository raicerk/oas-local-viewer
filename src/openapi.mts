import * as fs from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as yaml from 'js-yaml';
import { redactDiagnosticUrls } from './diagnosticText.js';
import {
    BaseResolver,
    Source,
    createConfig,
    lintFromString,
    bundleFromString,
    getLineColLocation,
    type Document,
    type NormalizedProblem,
    type ResolveError,
    type YamlParseError
} from '@redocly/openapi-core';

const maxReferenceBytes = 5 * 1024 * 1024;
const maxReferenceCount = 200;
const maxTotalReferenceBytes = 50 * 1024 * 1024;
export const maxDocumentBytes = 5 * 1024 * 1024;
const config = createConfig({ extends: ['spec'] });

class ReferenceAccessError extends Error {}

class ReferenceBudget {
    private count = 0;
    private bytes = 0;
    private error: ReferenceAccessError | undefined;

    addReference(): void {
        if (this.error) {
            throw this.error;
        }
        if (this.count >= maxReferenceCount) {
            this.error = new ReferenceAccessError('La especificación supera el límite de 200 referencias externas.');
            throw this.error;
        }
        this.count++;
    }

    addBytes(bytes: number): void {
        if (this.error) {
            throw this.error;
        }
        if (this.bytes + bytes > maxTotalReferenceBytes) {
            this.error = new ReferenceAccessError('Las referencias externas superan el límite acumulado de 50 MiB.');
            throw this.error;
        }
        this.bytes += bytes;
    }
}

export interface ValidationIssue {
    file: string;
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
    message: string;
    severity: 'error' | 'warn';
    hasLocation: boolean;
    code?: string;
}

export interface CachedRemoteReference {
    body: string;
    finalUrl: string;
    byteLength: number;
}

export interface ValidationOptions {
    text: string;
    documentPath: string | undefined;
    json: boolean;
    workspaceRoots: readonly string[];
    trusted: boolean;
    signal: AbortSignal;
    onLocalReference: (file: string) => void;
    readOpenDocument: (requestedPath: string, canonicalPath: string) => Promise<string | undefined>;
    approveReference: (url: string) => Promise<boolean>;
    remoteCache: Map<string, CachedRemoteReference>;
}

export interface ValidationResult {
    spec?: object;
    issues: ValidationIssue[];
    localFiles: Set<string>;
}

function isWithin(root: string, file: string): boolean {
    const relative = path.relative(root, file);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function isUrl(value: string): boolean {
    return !path.isAbsolute(value) && /^[a-z][a-z0-9+.-]*:/i.test(value);
}

function assertActive(signal: AbortSignal): void {
    signal.throwIfAborted();
}

async function readLocalFile(file: string, signal: AbortSignal, budget: ReferenceBudget): Promise<string> {
    const handle = await fs.open(file, 'r');
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > maxReferenceBytes) {
            throw new Error('La referencia local debe ser un archivo de hasta 5 MiB.');
        }
        const chunks: Buffer[] = [];
        let size = 0;
        while (true) {
            assertActive(signal);
            const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxReferenceBytes + 1 - size));
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
            assertActive(signal);
            if (bytesRead === 0) {
                break;
            }
            size += bytesRead;
            if (size > maxReferenceBytes) {
                throw new Error('La referencia local supera el límite de 5 MiB.');
            }
            budget.addBytes(bytesRead);
            chunks.push(buffer.subarray(0, bytesRead));
        }
        return Buffer.concat(chunks, size).toString('utf8');
    } finally {
        await handle.close();
    }
}

function parseReference(value: string): URL | undefined {
    if (!isUrl(value)) {
        return undefined;
    }
    return new URL(value);
}

function sourcePath(ref: string): string {
    const url = parseReference(ref);
    if (!url) {
        return path.resolve(ref);
    }
    if (url.protocol !== 'file:') {
        throw new ReferenceAccessError(`Solo se permiten referencias remotas HTTPS: ${url.protocol}`);
    }
    return path.resolve(fileURLToPath(url));
}

class RestrictedResolver extends BaseResolver {
    readonly localFiles = new Set<string>();
    private readonly realRoots = new Map<string, Promise<string>>();
    private readonly budget = new ReferenceBudget();

    constructor(
        private readonly options: ValidationOptions,
        private readonly roots: readonly string[]
    ) {
        super();
    }

    private trackLocalReference(file: string): void {
        if (!this.localFiles.has(file)) {
            this.localFiles.add(file);
            this.options.onLocalReference(file);
        }
    }

    private async isAllowedCanonical(requested: string, canonical: string): Promise<boolean> {
        const roots = [
            ...this.roots.filter(root => isWithin(root, requested)),
            ...this.roots.filter(root => !isWithin(root, requested))
        ];
        let failedRoot: string | undefined;
        for (const root of roots) {
            assertActive(this.options.signal);
            let pending = this.realRoots.get(root);
            if (!pending) {
                pending = fs.realpath(root);
                this.realRoots.set(root, pending);
            }
            try {
                const resolved = await pending;
                assertActive(this.options.signal);
                if (isWithin(resolved, canonical)) {
                    return true;
                }
            } catch (error: unknown) {
                assertActive(this.options.signal);
                failedRoot ??= `${root}: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
        if (failedRoot) {
            throw new Error(`No se pudo comprobar el espacio de trabajo: ${failedRoot}`);
        }
        return false;
    }

    override resolveExternalRef(base: string | null, ref: string): string {
        const absolute = super.resolveExternalRef(base, ref);
        const url = parseReference(absolute);
        if (url?.protocol === 'https:') {
            if (url.username || url.password) {
                throw new ReferenceAccessError('Las referencias HTTPS no pueden incluir credenciales en la URL.');
            }
            return url.href;
        }

        const file = sourcePath(absolute);
        if (base && parseReference(base)?.protocol === 'https:') {
            throw new ReferenceAccessError('Una referencia remota no puede acceder a archivos locales.');
        }
        if (!this.options.documentPath || !this.roots.some(root => isWithin(root, file))) {
            throw new ReferenceAccessError('La referencia local está fuera del espacio de trabajo permitido.');
        }
        return file;
    }

    override async resolveDocument<T = unknown>(
        base: string | null,
        ref: string,
        isRoot = false
    ): Promise<Document<T> | ResolveError | YamlParseError> {
        assertActive(this.options.signal);
        const absolute = this.resolveExternalRef(base, ref);
        const cached = this.cache.get(absolute);
        if (cached) {
            return cached as Promise<Document<T> | ResolveError>;
        }
        this.budget.addReference();
        const pending = this.loadExternalRef(absolute).then(source => this.parseDocument(source, isRoot) as Document<T>);
        this.cache.set(absolute, pending);
        return pending;
    }

    override parseDocument(source: Source, isRoot = false): Document {
        const url = parseReference(source.absoluteRef);
        const filename = url ? url.pathname : source.absoluteRef;
        if (path.extname(filename).toLowerCase() === '.json') {
            JSON.parse(source.body);
        }
        const document = super.parseDocument(source, isRoot);
        const unsupported = unsupportedSchemaReferences(document.parsed, true);
        if (unsupported) {
            throw new ReferenceAccessError(unsupported);
        }
        return document;
    }

    override async loadExternalRef(absoluteRef: string): Promise<Source> {
        assertActive(this.options.signal);
        if (!this.options.trusted) {
            throw new Error('Confía en el espacio de trabajo para cargar referencias externas.');
        }
        const url = parseReference(absoluteRef);
        if (url?.protocol === 'https:') {
            const result = await this.loadRemote(url);
            return new Source(result.finalUrl, result.body, 'application/yaml');
        }

        const requested = sourcePath(absoluteRef);
        this.trackLocalReference(requested);
        const canonical = await fs.realpath(requested);
        assertActive(this.options.signal);
        if (!await this.isAllowedCanonical(requested, canonical)) {
            throw new Error('La referencia local apunta fuera del espacio de trabajo permitido.');
        }
        this.trackLocalReference(canonical);
        const stat = await fs.stat(canonical);
        if (!stat.isFile()) {
            throw new Error('La referencia local debe ser un archivo de hasta 5 MiB.');
        }
        const openDocument = await this.options.readOpenDocument(requested, canonical);
        assertActive(this.options.signal);
        const body = openDocument === undefined
            ? await readLocalFile(canonical, this.options.signal, this.budget)
            : openDocument;
        assertActive(this.options.signal);
        const bodyBytes = Buffer.byteLength(body, 'utf8');
        if (bodyBytes > maxReferenceBytes) {
            throw new Error('La referencia local supera el límite de 5 MiB.');
        }
        if (openDocument !== undefined) {
            this.budget.addBytes(bodyBytes);
        }
        return new Source(absoluteRef, body);
    }

    private async loadRemote(initial: URL): Promise<CachedRemoteReference> {
        const cached = this.options.remoteCache.get(initial.href);
        if (cached !== undefined) {
            this.budget.addBytes(cached.byteLength);
            this.options.remoteCache.delete(initial.href);
            this.options.remoteCache.set(initial.href, cached);
            return cached;
        }
        let url = initial;
        for (let redirects = 0; redirects <= 5; redirects++) {
            assertActive(this.options.signal);
            if (url.protocol !== 'https:' || url.username || url.password) {
                throw new Error('Solo se permiten referencias HTTPS sin credenciales en la URL.');
            }
            if (!await this.options.approveReference(url.href)) {
                throw new Error(`Acceso no autorizado a ${url.href}.`);
            }
            assertActive(this.options.signal);
            const response = await fetch(url, {
                redirect: 'manual',
                credentials: 'omit',
                signal: AbortSignal.any([this.options.signal, AbortSignal.timeout(10000)]),
                headers: { accept: 'application/json, application/yaml, text/yaml, text/plain' }
            });
            if ([301, 302, 303, 307, 308].includes(response.status)) {
                const location = response.headers.get('location');
                if (!location) {
                    throw new Error(`Redirección sin destino desde ${url.origin}.`);
                }
                await response.body?.cancel();
                url = new URL(location, url);
                continue;
            }
            if (!response.ok || !response.body) {
                throw new Error(`No se pudo leer la referencia de ${url.origin} (HTTP ${response.status}).`);
            }
            const reader = response.body.getReader();
            const chunks: Uint8Array[] = [];
            let size = 0;
            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) {
                        break;
                    }
                    size += value.byteLength;
                    if (size > maxReferenceBytes) {
                        throw new Error('La referencia remota supera el límite de 5 MiB.');
                    }
                    this.budget.addBytes(value.byteLength);
                    chunks.push(value);
                }
            } finally {
                await reader.cancel();
            }
            assertActive(this.options.signal);
            const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
            const result = { body, finalUrl: url.href, byteLength: size };
            let cachedBytes = [...this.options.remoteCache.values()].reduce((total, item) => total + item.byteLength, 0);
            while (this.options.remoteCache.size >= maxReferenceCount || cachedBytes + size > maxTotalReferenceBytes) {
                const oldest = this.options.remoteCache.entries().next().value;
                if (!oldest) {
                    throw new Error('No se pudo liberar espacio en la caché de referencias.');
                }
                this.options.remoteCache.delete(oldest[0]);
                cachedBytes -= oldest[1].byteLength;
            }
            this.options.remoteCache.set(initial.href, result);
            return result;
        }
        throw new Error('La referencia remota excede el límite de redirecciones.');
    }
}

function issue(file: string, message: string, line?: number, column?: number, code?: string): ValidationIssue {
    const startLine = line ?? 0;
    const startColumn = column ?? 0;
    return {
        file, line: startLine, column: startColumn, endLine: startLine, endColumn: startColumn + 1,
        message: redactDiagnosticUrls(message), severity: 'error', hasLocation: line !== undefined, code
    };
}

function mapProblems(problems: NormalizedProblem[]): ValidationIssue[] {
    return problems.map(problem => {
        const location = getLineColLocation(problem.location[0]);
        const start = location.start;
        const end = location.end ?? start;
        return {
            file: location.source.absoluteRef,
            line: Math.max(0, start.line - 1),
            column: Math.max(0, start.col - 1),
            endLine: Math.max(0, end.line - 1),
            endColumn: Math.max(0, end.col - 1),
            message: redactDiagnosticUrls(problem.message),
            severity: problem.severity,
            hasLocation: true,
            code: problem.ruleId
        };
    });
}

const namedMaps = new Set([
    'properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions',
    'schemas', 'parameters', 'responses', 'headers', 'callbacks', 'pathItems',
    'requestBodies', 'securitySchemes', 'links', 'content', 'encoding', 'paths'
]);

function findSpecProperty(
    value: unknown,
    matches: (key: string, value: unknown, parent: object) => string | undefined,
    seen = new WeakMap<object, Set<string>>(),
    mode: 'object' | 'namedMap' | 'examples' | 'example' = 'object'
): string | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }
    const modes = seen.get(value) ?? new Set<string>();
    if (modes.has(mode)) {
        return undefined;
    }
    modes.add(mode);
    seen.set(value, modes);
    if (Array.isArray(value)) {
        for (const item of value) {
            const problem = findSpecProperty(item, matches, seen);
            if (problem) {
                return problem;
            }
        }
        return undefined;
    }
    for (const [key, child] of Object.entries(value)) {
        if (mode === 'namedMap' || mode === 'examples') {
            const problem = findSpecProperty(child, matches, seen, mode === 'examples' ? 'example' : 'object');
            if (problem) {
                return problem;
            }
            continue;
        }
        const matched = matches(key, child, value);
        if (matched) {
            return matched;
        }
        if (key === 'example' || key === 'default' || key === 'enum' || key === 'const' ||
            (mode === 'example' && key === 'value') || key.startsWith('x-')) {
            continue;
        }
        if (key === 'examples' && child && typeof child === 'object') {
            if (!Array.isArray(child)) {
                const problem = findSpecProperty(child, matches, seen, 'examples');
                if (problem) {
                    return problem;
                }
            }
            continue;
        }
        const problem = findSpecProperty(child, matches, seen, namedMaps.has(key) ? 'namedMap' : 'object');
        if (problem) {
            return problem;
        }
    }
    return undefined;
}

function unsupportedSchemaReferences(value: unknown, externalDocument: boolean): string | undefined {
    const dynamic = findSpecProperty(value, key =>
        key === '$dynamicRef' || key === '$recursiveRef' ? key : undefined
    );
    if (dynamic) {
        return `La resolución de ${dynamic} de JSON Schema aún no es compatible de forma segura.`;
    }
    const hasId = findSpecProperty(value, key => key === '$id' ? key : undefined);
    const scopedReference = hasId && findSpecProperty(value, (key, _child, parent) =>
        key === '$id' && findSpecProperty(parent, reference =>
            reference === '$ref' || reference === 'externalValue' ? reference : undefined
        ) ? key : undefined
    );
    const nonPointerReference = hasId && findSpecProperty(value, (key, child) =>
        key === 'externalValue' ||
        (key === '$ref' && (typeof child !== 'string' || !child.startsWith('#/'))) ? key : undefined
    );
    if (hasId && (externalDocument || scopedReference || nonPointerReference)) {
        return 'Las referencias en documentos con $id de JSON Schema aún no son compatibles de forma segura.';
    }
    return undefined;
}

function findUnbundledReference(value: unknown): string | undefined {
    return findSpecProperty(value, (key, child) => {
        if (key === '$ref' && typeof child === 'string' && !child.startsWith('#')) {
            return 'No se pudo incorporar de forma segura una referencia externa.';
        }
        if (key === 'externalValue' && typeof child === 'string') {
            return 'No se pudo incorporar de forma segura un ejemplo externo.';
        }
        return undefined;
    });
}

export async function validateOpenApi(options: ValidationOptions): Promise<ValidationResult> {
    const file = options.documentPath ?? path.join(process.cwd(), 'untitled-openapi.yaml');
    if (Buffer.byteLength(options.text, 'utf8') > maxDocumentBytes) {
        return {
            issues: [issue(file, 'El documento OpenAPI supera el límite de 5 MiB.')],
            localFiles: new Set()
        };
    }
    let parsed: unknown;
    try {
        parsed = options.json ? JSON.parse(options.text) : yaml.load(options.text);
    } catch (error: unknown) {
        const mark = error instanceof yaml.YAMLException ? error.mark : undefined;
        return {
            issues: [issue(file, `Error de sintaxis ${options.json ? 'JSON' : 'YAML'}: ${error instanceof Error ? error.message : String(error)}`, mark?.line, mark?.column, options.json ? 'sintaxis-json' : 'sintaxis-yaml')],
            localFiles: new Set()
        };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        !('openapi' in parsed) || typeof parsed.openapi !== 'string' ||
        !/^3\.(0|1)\.(0|[1-9]\d*)$/.test(parsed.openapi)) {
        return {
            issues: [issue(file, 'Se requiere una versión OpenAPI 3.0.x o 3.1.x en el campo openapi.')],
            localFiles: new Set()
        };
    }

    const unsupported = unsupportedSchemaReferences(parsed, false);
    if (unsupported) {
        return { issues: [issue(file, unsupported)], localFiles: new Set() };
    }
    assertActive(options.signal);
    const roots = options.workspaceRoots.map(root => path.resolve(root));
    const resolver = new RestrictedResolver(options, roots);
    const optionsForCore = {
        source: options.text,
        absoluteRef: file,
        config: await config,
        externalRefResolver: resolver
    };
    let issues: ValidationIssue[];
    try {
        issues = mapProblems(await lintFromString(optionsForCore));
    } catch (error: unknown) {
        if (!(error instanceof ReferenceAccessError)) {
            throw error;
        }
        return { issues: [issue(file, error.message)], localFiles: resolver.localFiles };
    }
    assertActive(options.signal);
    if (issues.some(problem => problem.severity === 'error')) {
        return { issues, localFiles: resolver.localFiles };
    }
    let bundled: Awaited<ReturnType<typeof bundleFromString>>;
    try {
        bundled = await bundleFromString(optionsForCore);
    } catch (error: unknown) {
        if (!(error instanceof ReferenceAccessError)) {
            throw error;
        }
        return { issues: [issue(file, error.message)], localFiles: resolver.localFiles };
    }
    assertActive(options.signal);
    const bundleIssues = mapProblems(bundled.problems);
    issues.push(...bundleIssues);
    if (issues.some(problem => problem.severity === 'error')) {
        return { issues, localFiles: resolver.localFiles };
    }
    const spec = bundled.bundle.parsed;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
        issues.push(issue(file, 'El documento agrupado de OpenAPI no es un objeto válido.'));
        return { issues, localFiles: resolver.localFiles };
    }
    const unsafeReference = findUnbundledReference(spec);
    if (unsafeReference) {
        issues.push(issue(file, unsafeReference));
        return { issues, localFiles: resolver.localFiles };
    }
    return { spec, issues, localFiles: resolver.localFiles };
}
