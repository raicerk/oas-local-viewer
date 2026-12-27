import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextVersion } from '../.github/scripts/release-version.mts';

test('elige el incremento convencional más importante', () => {
  assert.equal(nextVersion('0.2.3', ['fix: corregir', 'feat(ui): agregar']), '0.3.0');
  assert.equal(nextVersion('1.2.3', ['feat!: cambio incompatible']), '2.0.0');
  assert.equal(nextVersion('1.2.3', ['fix: cambio\n\nBREAKING CHANGE: incompatible']), '2.0.0');
});

test('otros commits generan parche y rechaza entrada inválida', () => {
  assert.equal(nextVersion('0.2.3', ['docs: actualizar']), '0.2.4');
  assert.equal(nextVersion('0.2.3', ['mensaje libre']), '0.2.4');
  assert.throws(() => nextVersion('1.2.3-beta', ['fix: ejemplo']));
  assert.throws(() => nextVersion('1.2.3', []));
});

test('el script de publicación calcula la versión desde una etiqueta y commits reales', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'oas-release-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
  const script = fileURLToPath(new URL('../.github/scripts/release-version.mts', import.meta.url));
  const { version }: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  git('init', '-q');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    'commit', '--allow-empty', '-qm', 'chore: versión inicial');
  git('tag', `v${version}`);
  assert.throws(() => execFileSync(process.execPath, [script], { cwd: directory, stdio: 'pipe' }));
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
    'commit', '--allow-empty', '-qm', 'feat: nueva funcionalidad');

  const [major, minor] = version.split('.').map(Number);
  const result = execFileSync(process.execPath, [script], { cwd: directory, encoding: 'utf8' });
  assert.equal(result, `${major}.${minor + 1}.0`);
});
