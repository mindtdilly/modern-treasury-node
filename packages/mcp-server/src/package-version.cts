import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

let cached: string | undefined;

export function readPackageVersion(): string {
  if (cached) return cached;
  let directory = __dirname;
  while (true) {
    const filename = join(directory, 'package.json');
    let text: string | undefined;
    try {
      text = readFileSync(filename, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (text !== undefined) {
      const pkg = JSON.parse(text);
      if (pkg.name === 'modern-treasury-mcp') {
        if (typeof pkg.version !== 'string' || !pkg.version.trim()) {
          throw new Error(`Missing MCP package version in ${filename}`);
        }
        cached = pkg.version;
        return cached!;
      }
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error('Cannot locate modern-treasury-mcp/package.json');
    directory = parent;
  }
}
