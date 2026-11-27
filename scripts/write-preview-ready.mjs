import { promises as fs } from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist');
const indexPath = path.join(distDir, 'index.html');
const markerPath = path.join(distDir, '.lgb-preview-ready.json');
const tempPath = `${markerPath}.${process.pid}.tmp`;

const stat = await fs.stat(indexPath);
if (!stat.isFile()) throw new Error('dist/index.html is not a file');

const payload = {
  schema: 1,
  built_at: new Date().toISOString(),
  index: {
    mtime_ms: stat.mtimeMs,
    size: stat.size,
  },
};

await fs.writeFile(tempPath, `${JSON.stringify(payload)}\n`, 'utf8');
await fs.rename(tempPath, markerPath);
