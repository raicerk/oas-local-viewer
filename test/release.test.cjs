'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nextVersion } = require('../.github/scripts/release-version.cjs');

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
