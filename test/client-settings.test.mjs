import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

let loaded
const context = {
  window: { __ModuleLoader__: { load(definition) { loaded = definition } } },
  URL,
}
vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), context, { filename: 'client.js' })
const ReactStub = { createElement() { return null }, useEffect() {}, useState() {} }
const plugin = loaded.factory(name => {
  assert.equal(name, 'react')
  return ReactStub
})
const { parseHostInput, rowsFromConfig, configOps } = plugin.__test
const plain = value => JSON.parse(JSON.stringify(value))

test('host input accepts host:port and full HTTP(S) URLs', () => {
  assert.deepEqual(plain(parseHostInput('gitlab.internal', 'auto')), { host: 'gitlab.internal', protocol: 'auto' })
  assert.deepEqual(plain(parseHostInput('http://GitLab.Internal:8080/', 'auto')), {
    host: 'gitlab.internal:8080', protocol: 'http',
  })
  assert.deepEqual(plain(parseHostInput('https://gitlab.example.com', 'http')), {
    host: 'gitlab.example.com', protocol: 'https',
  })
  assert.equal(parseHostInput('', 'auto'), undefined)
  assert.equal(parseHostInput('ftp://gitlab.example.com', 'auto'), null)
  assert.equal(parseHostInput('http://gitlab.example.com/gitlab', 'auto'), null)
  assert.equal(parseHostInput('http://user:pass@gitlab.example.com', 'auto'), null)
  assert.equal(parseHostInput('not a host', 'auto'), null)
})

test('config rows keep explicit protocols, default to auto, and normalise host case', () => {
  assert.deepEqual(plain(rowsFromConfig({
    hosts: ['GitLab.Internal:8080', 'gitlab.internal:8080', 'secure.example.com', 'bad host'],
    hostProtocols: { 'gitlab.internal:8080': 'http', 'SECURE.EXAMPLE.COM': 'https' },
  })), [
    { host: 'gitlab.internal:8080', protocol: 'http' },
    { host: 'secure.example.com', protocol: 'https' },
  ])
  assert.deepEqual(plain(rowsFromConfig(undefined)), [])
  assert.deepEqual(plain(rowsFromConfig({ hosts: ['plain.example.com'], hostProtocols: { 'plain.example.com': 'ftp' } })), [
    { host: 'plain.example.com', protocol: 'auto' },
  ])
})

test('saving writes hosts and protocols together and drops removed hosts', () => {
  const ops = configOps([
    { host: 'http.example.com', protocol: 'http' },
    { host: 'auto.example.com', protocol: 'auto' },
    { host: 'https.example.com', protocol: 'https' },
  ])
  assert.deepEqual(plain(ops), [
    { op: 'set', path: ['hosts'], value: ['http.example.com', 'auto.example.com', 'https.example.com'] },
    { op: 'set', path: ['hostProtocols'], value: { 'http.example.com': 'http', 'https.example.com': 'https' } },
  ])
  assert.deepEqual(plain(configOps([{ host: 'https.example.com', protocol: 'https' }])), [
    { op: 'set', path: ['hosts'], value: ['https.example.com'] },
    { op: 'set', path: ['hostProtocols'], value: { 'https.example.com': 'https' } },
  ])
})
