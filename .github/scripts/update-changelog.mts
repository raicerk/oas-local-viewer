import { readFileSync, writeFileSync } from 'node:fs';
import { nextVersion, releaseMessages } from './release-version.mts';

export function updateChangelog(content: string, version: string, messages: readonly string[]): string {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`Versión no admitida: ${version}`);
  }
  const heading = /^# Cambios\r?\n/.exec(content);
  if (!heading) {
    throw new Error('El changelog debe comenzar con "# Cambios".');
  }
  if (new RegExp(`^##\\s+\\[?${version.replace(/\./g, '\\.')}\\]?(?:\\s|$)`, 'm').test(content)) {
    throw new Error(`El changelog ya contiene la versión ${version}.`);
  }
  if (!messages.length) {
    throw new Error('No hay commits nuevos para documentar.');
  }
  const newline = heading[0].endsWith('\r\n') ? '\r\n' : '\n';
  const entries = messages.map(message => {
    const subject = message.split(/\r?\n/, 1)[0].trim();
    if (!subject || /[\u0000-\u001f\u007f]/.test(subject)) {
      throw new Error('El asunto de un commit está vacío o contiene caracteres de control.');
    }
    return `- ${subject.replace(/[\\`*_{}[\]<>~]/g, '\\$&')}`;
  });
  const remaining = content.slice(heading[0].length).replace(/^(?:\r?\n)+/, '');
  return `${heading[0]}${newline}## ${version}${newline}${newline}${entries.join(newline)}${newline}${newline}${remaining}`;
}

if (import.meta.main) {
  const version = process.argv[2];
  if (!version || process.argv.length !== 3) {
    throw new Error('Indica exactamente una versión para el changelog.');
  }
  const { version: current }: { version: string } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
  );
  const messages = releaseMessages(current);
  if (version !== nextVersion(current, messages)) {
    throw new Error('La versión indicada no coincide con la calculada para los commits.');
  }
  const file = 'CHANGELOG.md';
  const content = readFileSync(file, 'utf8');
  writeFileSync(file, updateChangelog(content, version, messages), 'utf8');
}
