import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function nextVersion(current: string, messages: readonly string[]): string {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(current);
  if (!match) {
    throw new Error(`Versión no admitida: ${current}`);
  }
  if (!messages.length) {
    throw new Error('No hay commits nuevos para publicar.');
  }

  let level = 0;
  for (const message of messages) {
    const header = message.split(/\r?\n/, 1)[0];
    if (/^[\w-]+(?:\([^\r\n)]*\))?!:/.test(header) ||
        /^BREAKING[ -]CHANGE:/m.test(message)) {
      level = 2;
      break;
    }
    if (/^feat(?:\([^\r\n)]*\))?:/i.test(header)) {
      level = 1;
    }
  }
  const [, major, minor, patch] = match.map(Number);
  if (level === 2) {
    return `${major + 1}.0.0`;
  }
  if (level === 1) {
    return `${major}.${minor + 1}.0`;
  }
  return `${major}.${minor}.${patch + 1}`;
}

export function releaseMessages(current: string): string[] {
  const tags = execFileSync('git', ['tag', '--merged', 'HEAD', '--list', 'v*', '--sort=-version:refname'], { encoding: 'utf8' })
    .split(/\r?\n/).filter((tag) => /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag));
  if (tags.length && tags[0] !== `v${current}`) {
    throw new Error(`La última etiqueta ${tags[0]} no coincide con la versión ${current}.`);
  }
  const range = tags.length ? `${tags[0]}..HEAD` : 'HEAD';
  return execFileSync('git', ['log', '--format=%B%x00', range], { encoding: 'utf8' })
    .split('\0').map((message) => message.trim()).filter(Boolean);
}

if (import.meta.main) {
  const { version: current }: { version: string } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
  );
  const messages = releaseMessages(current);
  process.stdout.write(nextVersion(current, messages));
}
