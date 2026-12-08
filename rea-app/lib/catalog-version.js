import { createHash } from 'node:crypto';

export function catalogVersion(source) {
  return createHash('sha256').update(JSON.stringify([source.name, source.columns, source.rows])).digest('hex');
}
