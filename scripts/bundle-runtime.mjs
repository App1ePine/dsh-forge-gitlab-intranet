/**
 * Produce the Host runtime entry with every runtime dependency inlined.
 *
 * DSH installs plugins with pnpm. An air-gapped machine cannot resolve the
 * package's dependency graph from the registry, so lib/index.js must be
 * self-contained; package.json intentionally has no runtime dependencies.
 */
import { build } from 'esbuild'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: resolve(root, 'lib/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  packages: 'bundle',
  logLevel: 'warning',
})
