import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Config } from '../lib/index.js'
import { createGlabCommands } from '../lib/commands.js'
import { readDescription, withUploadAddresses } from '../lib/description.js'
import { glabRunner } from '../lib/glab.js'
import { GitLabProvider } from '../lib/provider.js'
import { readActivity } from '../lib/activity.js'
import { readCliHosts, SignedInHosts } from '../lib/sign-ins.js'
import { checkOf, snapshotOf } from '../lib/status.js'
import { avatarUrlOf, GitLabOrigins } from '../lib/urls.js'

const signal = () => new AbortController().signal
const SHA = 'a'.repeat(40)
const ref = {
  repository: { forge: 'gitlab', host: 'gitlab.internal:8080', owner: 'team', name: 'app' },
  number: 7,
}

test('hosts defaults to an empty list instead of a hard-coded host', () => {
  const empty = Config({})
  assert.deepEqual(empty.hosts.get(), [])
  assert.deepEqual(empty.hostProtocols.get(), {})
  const configured = Config({
    hosts: ['gitlab.internal:8080'],
    hostProtocols: { 'gitlab.internal:8080': 'http' },
  })
  assert.deepEqual(configured.hosts.get(), ['gitlab.internal:8080'])
  assert.deepEqual(configured.hostProtocols.get(), { 'gitlab.internal:8080': 'http' })
  assert.throws(() => Config({ hosts: ['http://gitlab.internal'] }), /expect string to match regexp/)
  assert.throws(() => Config({ hosts: ['gitlab.internal'], hostProtocols: { 'gitlab.internal': 'ftp' } }))
})

test('explicit HTTP protocol overrides observed HTTPS while reported protocols drive other hosts', () => {
  const origins = new GitLabOrigins({ 'GitLab.Internal:8080': 'http' })
  assert.equal(origins.originOf('gitlab.internal:8080'), 'http://gitlab.internal:8080')
  assert.equal(origins.originOf('unknown.internal'), 'https://unknown.internal')

  origins.observe([
    { host: 'gitlab.internal:8080', protocol: 'https' },
    { host: 'plain.internal', protocol: 'http' },
  ])
  assert.equal(origins.originOf('gitlab.internal:8080'), 'http://gitlab.internal:8080')
  assert.equal(origins.originOf('plain.internal'), 'http://plain.internal')

  assert.throws(() => origins.configure({ 'http://bad': 'http' }), /invalid hostProtocols host/)
  assert.equal(origins.originOf('gitlab.internal:8080'), 'http://gitlab.internal:8080')
})

test('link helpers keep the selected origin and path/port details', () => {
  const origin = 'http://gitlab.internal:8080'
  assert.equal(avatarUrlOf(origin, '/uploads/avatar.png'), `${origin}/uploads/avatar.png`)
  assert.equal(avatarUrlOf(origin, 'https://cdn.internal/avatar.png'), 'https://cdn.internal/avatar.png')
  assert.equal(avatarUrlOf(origin, null), null)

  const upload = '/uploads/0123456789abcdef0123456789abcdef/image.png'
  const rendered = withUploadAddresses(`![image](${upload})`, origin, 'gid://gitlab/Project/42')
  assert.equal(rendered, `![image](${origin}/-/project/42${upload})`)

  const check = checkOf(origin, {
    name: 'test', status: 'SUCCESS', allowFailure: false, stage: { name: 'test' },
    webPath: '/team/app/-/jobs/11', startedAt: null, finishedAt: null,
  }, null)
  assert.equal(check.url, `${origin}/team/app/-/jobs/11`)
})

test('CLI command binding builds HTTP merge-request URLs for configured hosts', () => {
  const origins = new GitLabOrigins({ 'gitlab.internal:8080': 'http' })
  const commands = createGlabCommands(host => origins.originOf(host))

  assert.deepEqual(commands.select({
    kind: 'api-request',
    operands: ['/api/v4/projects/team%2Fapp/merge_requests/7'],
    values: [['--hostname', 'gitlab.internal:8080']],
  }), { url: 'http://gitlab.internal:8080/team/app/-/merge_requests/7' })

  assert.deepEqual(commands.select({
    kind: 'api-request',
    operands: ['http://gitlab.internal:8080/api/v4/projects/team%2Fapp/merge_requests/7'],
    values: [],
  }), { url: 'http://gitlab.internal:8080/team/app/-/merge_requests/7' })

  assert.deepEqual(commands.select({
    kind: 'subcommand',
    operands: ['http://gitlab.internal:8080/team/app/-/merge_requests/7'],
    values: [],
  }), { url: 'http://gitlab.internal:8080/team/app/-/merge_requests/7' })
})

test('snapshot links for checks and reviewers use the configured HTTP origin', () => {
  const job = {
    name: 'test', status: 'SUCCESS', allowFailure: false, stage: { name: 'test' }, webPath: '/team/app/-/jobs/11',
    startedAt: null, finishedAt: null,
  }
  const pageInfo = { hasNextPage: false, endCursor: null }
  const node = {
    iid: '7', title: 'Review me', webUrl: 'http://gitlab.internal:8080/team/app/-/merge_requests/7',
    state: 'opened', draft: false, updatedAt: '2026-01-01T00:00:00Z', mergedAt: null,
    author: { username: 'author' }, sourceBranch: 'feature', targetBranch: 'main',
    diffRefs: { baseSha: SHA, headSha: 'b'.repeat(40) }, diffStatsSummary: { additions: 1, deletions: 0 },
    detailedMergeStatus: 'MERGEABLE', mergeStatusEnum: 'CAN_BE_MERGED', conflicts: false,
    divergedFromTargetBranch: false, rebaseInProgress: false, autoMergeEnabled: false,
    availableAutoMergeStrategies: [], mergeUser: null, squash: false, squashOnMerge: false,
    approved: false,
    userPermissions: { canMerge: false, pushToSourceBranch: false, updateMergeRequest: false },
    approvedBy: { pageInfo, nodes: [{ username: 'approver', avatarUrl: '/uploads/approver.png', bot: false }] },
    reviewers: {
      pageInfo,
      nodes: [{
        username: 'reviewer', avatarUrl: '/uploads/reviewer.png', bot: false,
        mergeRequestInteraction: { reviewState: 'UNREVIEWED' },
      }],
    },
    headPipeline: { id: 'gid://gitlab/Ci::Pipeline/1', status: 'SUCCESS', userPermissions: { updatePipeline: false }, jobs: { pageInfo, nodes: [job] } },
  }
  const snapshot = snapshotOf({
    ref, origin: 'http://gitlab.internal:8080', fastForwardOnly: false, viewer: 'reviewer', node,
    jobs: [job], jobsTruncated: false, closingIssues: [], closingIssuesTruncated: false,
  })
  assert.equal(snapshot.checks[0].url, 'http://gitlab.internal:8080/team/app/-/jobs/11')
  assert.equal(snapshot.reviewers[0].avatarUrl, 'http://gitlab.internal:8080/uploads/reviewer.png')
  assert.equal(snapshot.reviewers[1].avatarUrl, 'http://gitlab.internal:8080/uploads/approver.png')
  assert.equal(snapshot.unresolvedThreads, 0)
  assert.equal(snapshot.closedAt, null)
})

test('description and activity reads apply the HTTP origin to uploads and avatars', async () => {
  const origin = 'http://gitlab.internal:8080'
  const upload = '/uploads/0123456789abcdef0123456789abcdef/image.png'
  const descriptionApi = {
    async graphql() {
      return {
        ok: true,
        body: {
          project: {
            id: 'gid://gitlab/Project/42',
            mergeRequest: {
              description: `![image](${upload})`, createdAt: '2026-01-01T00:00:00Z',
              labels: { count: 0, nodes: [] },
            },
          },
        },
      }
    },
  }
  const description = await readDescription(descriptionApi, ref, origin, signal())
  assert.equal(description.body, `![image](${origin}/-/project/42${upload})`)

  const activityApi = {
    async graphql() {
      return {
        ok: true,
        body: {
          project: {
            id: 'gid://gitlab/Project/42',
            mergeRequest: {
              userPermissions: { createNote: true },
              notes: {
                pageInfo: { hasPreviousPage: false },
                nodes: [{
                  system: false, body: `![image](${upload})`, createdAt: '2026-01-01T00:00:00Z', url: null,
                  author: { username: 'alice', avatarUrl: '/uploads/alice.png', bot: false },
                  position: null, systemNoteMetadata: null,
                }],
              },
            },
          },
        },
      }
    },
    async rest() { return { ok: true, body: [] } },
  }
  const activity = await readActivity(activityApi, ref, origin, signal())
  assert.equal(activity.items[0].body, `![image](${origin}/-/project/42${upload})`)
  assert.equal(activity.items[0].actor.avatarUrl, `${origin}/uploads/alice.png`)
})

test('provider URL methods use the shared per-host origin', () => {
  const limits = {
    maxOutputBytes: 1_000_000, maxReviewThreads: 100, maxCommits: 100, statusBatchSize: 1,
    maxConcurrentRequests: 1, maxCachedVersionBytes: 1_000_000,
  }
  const origins = new GitLabOrigins({ 'gitlab.internal:8080': 'http' })
  const provider = new GitLabProvider(async () => ({ exitCode: 0, stdout: '', stderr: '' }), ['gitlab.internal:8080'], limits, () => {}, origins)
  assert.equal(provider.changeRequestUrl(ref), 'http://gitlab.internal:8080/team/app/-/merge_requests/7')
  assert.equal(provider.fileUrl(ref, SHA, 'docs/read me.md'), `http://gitlab.internal:8080/team/app/-/blob/${SHA}/docs/read%20me.md`)
  assert.equal(provider.repositoryFromRemote('http://gitlab.internal:8080/team/app.git')?.host, 'gitlab.internal:8080')
  assert.equal(provider.changeRequestFromUrl('http://gitlab.internal:8080/team/app/-/merge_requests/7')?.number, 7)

  origins.configure({ 'gitlab.internal:8080': 'https' })
  assert.equal(provider.changeRequestUrl(ref), 'https://gitlab.internal:8080/team/app/-/merge_requests/7')
})

test('glab auth status protocols are parsed, observed, and admit signed-in hosts', async () => {
  const report = JSON.stringify({
    hosts: [
      { host: 'gitlab.internal:8080', state: 'success', api_protocol: 'http', token_source: 'keyring' },
      { host: 'secure.internal', state: 'success', api_protocol: 'https', token_source: 'keyring' },
      { host: 'prefixed.internal', state: 'success', api_protocol: 'http', subfolder: 'gitlab' },
    ],
  })
  const runner = async () => ({ exitCode: 0, stdout: report, stderr: '' })
  const origins = new GitLabOrigins()
  const listed = await readCliHosts(runner, signal())
  assert.deepEqual(listed, [
    { host: 'gitlab.internal:8080', protocol: 'http', signIn: 'verified' },
    { host: 'secure.internal', protocol: 'https', signIn: 'verified' },
  ])

  const hosts = new SignedInHosts(runner, origins)
  assert.equal(await hosts.read(signal()), true)
  assert.deepEqual(hosts.hosts, ['gitlab.internal:8080', 'secure.internal'])
  assert.equal(origins.originOf('gitlab.internal:8080'), 'http://gitlab.internal:8080')
  assert.equal(origins.originOf('secure.internal'), 'https://secure.internal')
})

test('glab runner passes only a known per-host protocol and retains env scrubbing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-gitlab-runner-'))
  const executable = join(dir, 'fake-glab.mjs')
  writeFileSync(executable, [
    '#!/usr/bin/env node',
    "process.stdout.write(JSON.stringify({ protocol: process.env.GLAB_API_PROTOCOL ?? null, host: process.env.GITLAB_HOST ?? null, apiHost: process.env.GITLAB_API_HOST ?? null }))",
    '',
  ].join('\n'))
  chmodSync(executable, 0o755)
  const previousProtocol = process.env.GLAB_API_PROTOCOL
  const previousHost = process.env.GITLAB_HOST
  const previousApiHost = process.env.GITLAB_API_HOST
  delete process.env.GLAB_API_PROTOCOL
  process.env.GITLAB_HOST = 'redirected.invalid'
  process.env.GITLAB_API_HOST = 'redirected.invalid'
  try {
    const runner = glabRunner({
      glabCommand: executable, timeoutMs: 5_000, maxOutputBytes: 10_000,
      protocolOf: host => host === 'gitlab.com' || host === 'gitlab.internal:8080' ? 'http' : undefined,
    })
    const publicAlias = JSON.parse((await runner(['api', '--hostname', 'gitlab.com', 'user'], signal())).stdout)
    assert.deepEqual(publicAlias, { protocol: 'http', host: null, apiHost: 'gitlab.com:80' })
    const known = JSON.parse((await runner(['api', '--hostname', 'gitlab.internal:8080', 'user'], signal())).stdout)
    assert.deepEqual(known, { protocol: 'http', host: null, apiHost: null })
    const unknown = JSON.parse((await runner(['api', '--hostname', 'other.internal', 'user'], signal())).stdout)
    assert.deepEqual(unknown, { protocol: null, host: null, apiHost: null })
    const status = JSON.parse((await runner(['auth', 'status', '--all', '--output', 'json'], signal())).stdout)
    assert.deepEqual(status, { protocol: null, host: null, apiHost: null })
  } finally {
    if (previousProtocol === undefined) delete process.env.GLAB_API_PROTOCOL
    else process.env.GLAB_API_PROTOCOL = previousProtocol
    if (previousHost === undefined) delete process.env.GITLAB_HOST
    else process.env.GITLAB_HOST = previousHost
    if (previousApiHost === undefined) delete process.env.GITLAB_API_HOST
    else process.env.GITLAB_API_HOST = previousApiHost
    rmSync(dir, { recursive: true, force: true })
  }
})

test('provider source no longer constructs links with a hardcoded HTTPS URL', () => {
  const src = new URL('../src/', import.meta.url)
  for (const file of readdirSync(src).filter(name => name.endsWith('.ts'))) {
    const source = readFileSync(new URL(file, src), 'utf8')
    assert.equal(source.includes('https://${host}'), false, `${file} still hardcodes HTTPS`)
  }
})
