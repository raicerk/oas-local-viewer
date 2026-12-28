import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

function checksum(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function writeChecksum(file: string): void {
  writeFileSync(`${file}.sha256`, `${checksum(file)}\n`, { encoding: 'utf8', flag: 'wx' });
}

export function verifyChecksum(file: string): void {
  const expected = readFileSync(`${file}.sha256`, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    throw new Error('El archivo de suma de comprobación no es válido.');
  }
  if (checksum(file) !== expected) {
    throw new Error('El VSIX no coincide con la suma de comprobación.');
  }
}

if (import.meta.main) {
  const [action, file] = process.argv.slice(2);
  if (process.argv.length !== 4 || !file || (action !== 'write' && action !== 'verify')) {
    throw new Error('Indica write o verify y la ruta exacta del VSIX.');
  }
  if (action === 'write') {
    writeChecksum(file);
  } else {
    verifyChecksum(file);
    console.log('La suma de comprobación del VSIX coincide.');
  }
}
