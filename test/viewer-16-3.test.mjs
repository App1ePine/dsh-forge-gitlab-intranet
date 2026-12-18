import assert from 'node:assert/strict'
import test from 'node:test'

import {
  VIEWER_ASSIGNED_QUERY, VIEWER_LIST_QUERIES, VIEWER_REVIEWED_QUERY, VIEWER_PAGE,
  countViewerLists, readInvolvedList, readViewerList,
} from '../lib/viewer.js'

const origin = 'http://gitlab.internal'
const HEAD = 'b'.repeat(40)

function row(iid, { author = 'alice', reviewers = [], updatedAt = '2026-01-01T00:00:00Z' } = {}) {
  return {
    iid: String(iid),
    title: `MR ${iid}`,
    webUrl: `${origin}/team/app/-/merge_requests/${iid}`,
    draft: false,
    updatedAt,
    createdAt: '2026-01-01T00:00:00Z',
    diffHeadSha: HEAD,
    approved: false,
    author: author === null ? null : { username: author, avatarUrl: '/uploads/author.png', bot: false },
    project: { fullPath: 'team/app' },
    headPipeline: { status: 'SUCCESS' },
    reviewers: {
      nodes: reviewers.map(([username, reviewState]) => ({
        username,
        mergeRequestInteraction: reviewState === null ? null : { reviewState },
      })),
    },
  }
}

const scope = {
  host: 'gitlab.internal',
  repository: { owner: 'team', name: 'app' },
  state: 'open',
  order: 'updated',
  author: null,
  limit: 2,
}

function page(nodes, { count = nodes.length, next = null } = {}) {
  return { count, pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes }
}

function userPage(field, value) {
  return { ok: true, body: { currentUser: { username: 'me', [field]: value } } }
}

test('viewer queries avoid GraphQL arguments GitLab 16.3 lacks', () => {
  for (const query of [...Object.values(VIEWER_LIST_QUERIES), VIEWER_REVIEWED_QUERY, VIEWER_ASSIGNED_QUERY]) {
    assert.equal(query.includes('reviewStates'), false, 'reviewStates was introduced in GitLab 17.0')
    assert.equal(/\bnot\s*:\s*\{/.test(query), false, 'author/reviewer negated params are not available in 16.3')
    assert.equal(query.includes('after: $after'), true)
    assert.equal(query.includes('pageInfo { hasNextPage endCursor }'), true)
  }
})

test('review-requested pages are read in full, filtered by the current user state, then limited', async () => {
  const awaiting1 = row(1, { reviewers: [['me', 'UNREVIEWED']] })
  const alreadyReviewed = row(2, { reviewers: [['me', 'APPROVED']] })
  const awaiting2 = row(3, { reviewers: [['me', 'REVIEW_STARTED']] })
  const requests = []
  const api = {
    async graphql(_host, query, variables) {
      requests.push({ query, variables })
      assert.equal(query.includes('reviewRequestedMergeRequests'), true)
      return userPage('list', variables.after === null
        ? page([awaiting1, alreadyReviewed], { count: 3, next: 'cursor-1' })
        : page([awaiting2], { count: 3 }))
    },
  }
  const result = await readViewerList(api, 'review-requested', { ...scope, limit: 1 }, origin, new AbortController().signal)
  assert.equal('code' in result, false)
  assert.equal(result.viewer, 'me')
  assert.equal(result.total, 2)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].ref.number, 1)
  assert.deepEqual(result.items[0].viewerRequest, { team: null })
  assert.equal(requests.length, 2)
  assert.equal(requests[0].variables.first, VIEWER_PAGE)
  assert.equal(requests[0].variables.after, null)
  assert.equal(requests[1].variables.after, 'cursor-1')
})

test('authored list keeps the connection count without local review-state filtering', async () => {
  const mine = row(5, { author: 'me', reviewers: [] })
  const api = {
    async graphql(_host, query) {
      assert.equal(query.includes('authoredMergeRequests'), true)
      return userPage('list', page([mine], { count: 7 }))
    },
  }
  const result = await readViewerList(api, 'authored', scope, origin, new AbortController().signal)
  assert.equal('code' in result, false)
  assert.equal(result.total, 7)
  assert.deepEqual(result.items.map(item => item.ref.number), [5])
})

test('involved applies reviewed/assigned exclusions locally and merges by order', async () => {
  const reviewedNewer = row(10, { reviewers: [['me', 'REVIEWED']], updatedAt: '2026-02-02T00:00:00Z' })
  const awaiting = row(11, { reviewers: [['me', 'UNREVIEWED']] })
  const reviewedButAuthored = row(12, { author: 'me', reviewers: [['me', 'APPROVED']] })
  const assignedOnly = row(13, { updatedAt: '2026-03-03T00:00:00Z' })
  const assignedAndReviewer = row(14, { reviewers: [['me', 'REVIEWED']] })
  const assignedButAuthored = row(15, { author: 'me' })
  const api = {
    async graphql(_host, query) {
      if (query.includes('reviewed: reviewRequestedMergeRequests')) {
        return userPage('reviewed', page([reviewedNewer, awaiting, reviewedButAuthored]))
      }
      if (query.includes('assigned: assignedMergeRequests')) {
        return userPage('assigned', page([assignedOnly, assignedAndReviewer, assignedButAuthored]))
      }
      throw new Error('unexpected query')
    },
  }
  const result = await readInvolvedList(api, scope, 'me', origin, new AbortController().signal)
  assert.equal('code' in result, false)
  assert.equal(result.total, 2)
  assert.deepEqual(result.items.map(item => item.ref.number), [13, 10])
})

test('counts for 16.3 are derived from unfiltered connections with the same local filters', async () => {
  const reviewed = [
    row(20, { reviewers: [['me', 'UNREVIEWED']] }),
    row(21, { reviewers: [['me', 'UNREVIEWED']] }),
    row(22, { reviewers: [['me', 'REVIEWED']] }),
    row(23, { author: 'me', reviewers: [['me', 'APPROVED']] }),
  ]
  const assigned = [
    row(24),
    row(25, { reviewers: [['me', 'REVIEWED']] }),
    row(26, { author: 'me' }),
  ]
  const api = {
    async graphql(_host, query) {
      if (query.includes('authored: authoredMergeRequests(state: opened)')) {
        return { ok: true, body: { currentUser: { username: 'me', authored: { count: 9 } } } }
      }
      if (query.includes('reviewed: reviewRequestedMergeRequests')) return userPage('reviewed', page(reviewed))
      if (query.includes('assigned: assignedMergeRequests')) return userPage('assigned', page(assigned))
      throw new Error('unexpected query')
    },
  }
  const result = await countViewerLists(api, 'gitlab.internal', 'me', new AbortController().signal)
  assert.equal('code' in result, false)
  assert.equal(result.viewer, 'me')
  assert.deepEqual(Object.fromEntries(result.counts), {
    'review-requested': 2,
    'authored': 9,
    'involved': 2,
  })
})
