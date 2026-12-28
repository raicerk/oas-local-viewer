export function redactDiagnosticUrls(message: string): string {
    return message.replace(/\bhttps?:\/\/[^\s"'<>]+/gi, value => {
        const withoutCredentials = value.replace(/^(https?:\/\/)[^/?#]*@/i, '$1');
        const query = withoutCredentials.indexOf('?');
        const fragment = withoutCredentials.indexOf('#');
        const end = [query, fragment].filter(index => index >= 0);
        if (!end.length) {
            return withoutCredentials;
        }
        return `${withoutCredentials.slice(0, Math.min(...end))}` +
            `${query >= 0 ? '?[parámetros ocultos]' : ''}${fragment >= 0 ? '#[fragmento oculto]' : ''}`;
    });
}
