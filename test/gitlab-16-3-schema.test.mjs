import assert from 'node:assert/strict'
import test from 'node:test'

import { REVIEWERS_QUERY } from '../lib/overview.js'
import { PERMISSIONS_QUERY } from '../lib/review.js'
import { JOBS_QUERY, statusQuery } from '../lib/status.js'

test('core read operations only request fields available in GitLab 16.3', () => {
  const status = statusQuery(1)
  for (const laterField of ['closedAt', 'squashReadOnly', 'resolvableDiscussionsCount', 'resolvedDiscussionsCount']) {
    assert.equal(new RegExp(`\\b${laterField}\\b`).test(status), false, `${laterField} is newer than 16.3`)
  }
  assert.equal(/\\breviewStates\\b/.test(status), false)
  assert.equal(/\bnot\s*:\s*\{/.test(status), false)

  assert.equal(REVIEWERS_QUERY.includes('allowsMultipleReviewers'), false)
  assert.equal(PERMISSIONS_QUERY.includes('adminNote resolveNote'), true)
  assert.equal(PERMISSIONS_QUERY.includes('resolvable userPermissions'), false)
  assert.equal(JOBS_QUERY.includes('after: $cursor, retried: false'), true)
})
