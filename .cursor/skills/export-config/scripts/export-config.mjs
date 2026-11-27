// Invoke the exporter shipped with this project's engine template.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
await import(pathToFileURL(resolve(process.cwd(), 'scripts/config-export.mjs')).href);
