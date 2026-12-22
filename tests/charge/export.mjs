/* Export Kibana synthétique d’au moins `mio` Mio : copies de l’exemple, identifiants rendus uniques par copie. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXEMPLE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'examples',
  'kibana',
  'supervision_web.ndjson'
);

export function exportKibana(mio) {
  const lines = readFileSync(EXEMPLE, 'utf8').trimEnd().split('\n');
  const ids = lines
    .map(l => JSON.parse(l).id)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const out = [];
  for (let size = 0, k = 0; size < mio * 1048576; k++)
    for (const line of lines) {
      const l = ids.reduce((s, id) => s.split(id).join(`${id}-c${k}`), line);
      out.push(l);
      size += Buffer.byteLength(l) + 1;
    }
  return `${out.join('\n')}\n`;
}
