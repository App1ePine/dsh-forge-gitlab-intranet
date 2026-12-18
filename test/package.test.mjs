import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const runtime = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')

test('published bundle manifest exposes the host plugin and its browser settings module', () => {
  assert.equal(pkg.name, 'dsh-forge-gitlab-intranet')
  assert.equal(pkg.exports['.'], './lib/index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.equal(pkg.engines.dsh, '^0.3.0-rc.3')
  assert.equal(pkg.files.includes('client.js'), true)
})

test('runtime bundle is self-contained for offline pnpm installation', () => {
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.peerDependencies, undefined)
  const imports = [...runtime.matchAll(/^import\s+[\s\S]*?\sfrom\s+["']([^"']+)["'];$/gm)].map(match => match[1])
  assert.equal(imports.length > 0, true)
  assert.deepEqual(imports.filter(name => !name.startsWith('node:')), [])
})

test('bundle patch has no baked-in host and targets the plugin row configuration page', () => {
  assert.equal(patch.includes('gitlab.com'), false)
  assert.equal(/\bhosts\s*:/.test(patch), false)
  assert.equal(patch.includes('hostProtocols'), false)
  assert.equal(patch.includes("id: forge-gitlab-intranet"), true)
  assert.equal(patch.includes("name: '@deepseek-ai/dsh-forge-gitlab'"), true)
  assert.equal(patch.includes('disabled: true'), true)
  assert.equal(client.includes(`id: '${pkg.name}'`), true)
  assert.equal(client.includes(`'${pkg.name}#forge-gitlab-intranet'`), true)
})
