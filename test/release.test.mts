import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextVersion } from '../.github/scripts/release-version.mts';
import { updateChangelog } from '../.github/scripts/update-changelog.mts';
import { verifyChecksum, writeChecksum } from '../.github/scripts/release-artifact.mts';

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

test('genera una entrada por versión y conserva el historial sin interpretar Markdown del commit', () => {
  const content = '# Cambios\r\n\r\n## 0.2.0\r\n\r\n- Anterior\r\n';
  const result = updateChangelog(content, '0.3.0', [
    'feat: nueva funcionalidad\n\nDetalles internos',
    'fix: <script> [ejemplo] ~~tachado~~'
  ]);
  assert.equal(result, '# Cambios\r\n\r\n## 0.3.0\r\n\r\n- feat: nueva funcionalidad\r\n' +
    '- fix: \\<script\\> \\[ejemplo\\] \\~\\~tachado\\~\\~\r\n\r\n## 0.2.0\r\n\r\n- Anterior\r\n');
  assert.throws(() => updateChangelog(result, '0.3.0', ['fix: duplicado']));
  assert.throws(() => updateChangelog(content, '0.3.0-beta', ['fix: ejemplo']));
  assert.throws(() => updateChangelog(content, '0.3.0', []));
  assert.throws(() => updateChangelog('Sin encabezado', '0.3.0', ['fix: ejemplo']));
  assert.throws(() => updateChangelog(content, '0.3.0', ['fix: control\u0001']));
});

test('comprueba el VSIX conservado para recuperar una publicación parcial', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'oas-release-artifact-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'release.vsix');
  writeFileSync(file, 'VSIX original');
  writeChecksum(file);
  assert.doesNotThrow(() => verifyChecksum(file));
  assert.throws(() => writeChecksum(file), { code: 'EEXIST' });
  writeFileSync(file, 'VSIX distinto');
  assert.throws(() => verifyChecksum(file), /no coincide/);
  writeFileSync(`${file}.sha256`, 'suma inválida');
  assert.throws(() => verifyChecksum(file), /no es válido/);
  assert.throws(() => verifyChecksum(path.join(directory, 'missing.vsix')), { code: 'ENOENT' });
});

test('los scripts generan la versión y el changelog desde una etiqueta y commits reales', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'oas-release-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, stdio: 'pipe' });
  const script = fileURLToPath(new URL('../.github/scripts/release-version.mts', import.meta.url));
  const changelogScript = fileURLToPath(new URL('../.github/scripts/update-changelog.mts', import.meta.url));
  const changelog = path.join(directory, 'CHANGELOG.md');
  const { version }: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  writeFileSync(changelog, '# Cambios\n\n## Anterior\n\n- Contenido anterior\n');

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
  assert.throws(() => execFileSync(process.execPath, [changelogScript, '999.0.0'], { cwd: directory, stdio: 'pipe' }));
  assert.equal(readFileSync(changelog, 'utf8'), '# Cambios\n\n## Anterior\n\n- Contenido anterior\n');
  execFileSync(process.execPath, [changelogScript, result], { cwd: directory, stdio: 'pipe' });
  const generated = readFileSync(changelog, 'utf8');
  assert.equal(generated, `# Cambios\n\n## ${result}\n\n- feat: nueva funcionalidad\n\n## Anterior\n\n- Contenido anterior\n`);
  assert.throws(() => execFileSync(process.execPath, [changelogScript, result], { cwd: directory, stdio: 'pipe' }));
  assert.equal(readFileSync(changelog, 'utf8'), generated);
});
