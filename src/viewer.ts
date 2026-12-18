/** Lists and counts of the signed-in user's open merge requests through GraphQL. */

import type {
  ChangeRequestState, ChangeRequestSummary, ForgeFailure, ForgeViewerFilter, ForgeViewerList, ForgeViewerOrder, ForgeViewerQuery,
} from '@deepseek-ai/dsh-experimental-forge'
import { z } from 'zod'
import type { GitLabApi } from './api.ts'
import { reviewDecision, reviewOf, rollup } from './status.ts'
import { avatarUrlOf, isSegment, location, repositoryOf } from './urls.ts'

/** The lists the provider reads on every host it serves. */
export const VIEWER_FILTERS: ReadonlySet<ForgeViewerFilter> = new Set(['review-requested', 'authored', 'involved'])

/** Most merge requests one list read returns, GitLab's connection page maximum. */
export const VIEWER_PAGE = 100

/** The lists GitLab reads from one connection of the signed-in user; `involved` joins two. */
export type SingleListFilter = Exclude<ForgeViewerFilter, 'involved'>

/** Host, project, and limit of one list read. */
export type ViewerScope = Omit<ForgeViewerQuery, 'filter'>

/** The size of every list with the user GitLab counted them for. */
export interface ViewerCounts {
  /** Username of the signed-in user GitLab answered as. */
  readonly viewer: string
  /** Number of open merge requests in each list. */
  readonly counts: ReadonlyMap<ForgeViewerFilter, number>
}

/** Arguments that select the open merge requests of a connection. */
const OPEN = 'state: opened'

/** GitLab's name of each state; its `closed` already leaves out the merged merge requests. */
const STATES: Readonly<Record<ChangeRequestState, string>> = { open: 'opened', merged: 'merged', closed: 'closed' }

/** GitLab's name of each list order. */
const SORTS: Readonly<Record<ForgeViewerOrder, string>> = { updated: 'UPDATED_DESC', newest: 'CREATED_DESC', oldest: 'CREATED_ASC' }

/**
 * The page of one connection: `$first` merge requests in `$state`, in `$sort` order, in `$project` or in every
 * project, after `$after`. The minimum supported GitLab release supports these arguments, but not the `reviewStates`
 * filter or the author/reviewer forms of `not` added later; this provider therefore filters those using each row's
 * reviewer state.
 */
const PAGE = 'state: $state, sort: $sort, first: $first, projectPath: $project, after: $after'

/** The page arguments of a connection that can also be narrowed to the merge requests `$author` wrote, or to every author for null. */
const AUTHOR_PAGE = `${PAGE}, authorUsername: $author`

/** The variables of {@link PAGE}. */
const PAGE_VARIABLES = '$first: Int!, $after: String, $project: String, $state: MergeRequestState!, $sort: MergeRequestSort!'

/** Merge request fields one list row takes; the reviewers decide the review outcome and name the signed-in user's own review state. */
const ROW_FRAGMENT = `fragment ViewerRow on MergeRequest {
  iid title webUrl draft updatedAt createdAt diffHeadSha approved
  author { username avatarUrl bot }
  project { fullPath }
  headPipeline { status }
  reviewers(first: ${VIEWER_PAGE}) { nodes { username mergeRequestInteraction { reviewState } } }
}`

const ROWS = '{ count pageInfo { hasNextPage endCursor } nodes { ...ViewerRow } }'

/**
 * One page of a list read from one connection. `reviewStates` is deliberately not used so the same query works on
 * GitLab 16.3 and newer. `review-requested` also takes the nullable string `author`; the connection of `authored`
 * has no author to narrow to.
 */
export const VIEWER_LIST_QUERIES: Readonly<Record<SingleListFilter, string>> = {
  'review-requested': `query(${PAGE_VARIABLES}, $author: String) {
  currentUser { username list: reviewRequestedMergeRequests(${AUTHOR_PAGE}) ${ROWS} }
}
${ROW_FRAGMENT}`,
  'authored': `query(${PAGE_VARIABLES}) {
  currentUser { username list: authoredMergeRequests(${PAGE}) ${ROWS} }
}
${ROW_FRAGMENT}`,
}

/** One page of the review-requested connection used to find merge requests the user has already reviewed. */
export const VIEWER_REVIEWED_QUERY = `query(${PAGE_VARIABLES}, $author: String) {
  currentUser { username reviewed: reviewRequestedMergeRequests(${AUTHOR_PAGE}) ${ROWS} }
}
${ROW_FRAGMENT}`

/** One page of the assigned connection used to find merge requests assigned to the user but neither authored nor reviewed by them. */
export const VIEWER_ASSIGNED_QUERY = `query(${PAGE_VARIABLES}, $author: String) {
  currentUser { username assigned: assignedMergeRequests(${AUTHOR_PAGE}) ${ROWS} }
}
${ROW_FRAGMENT}`

/** The size of the authored list; variable-free because only the open state is counted here. */
export const VIEWER_AUTHORED_COUNT_QUERY = `query {
  currentUser { username authored: authoredMergeRequests(${OPEN}) { count } }
}`

/** The signed-in user's username. */
export const VIEWER_NAME_QUERY = 'query { currentUser { username } }'

const pageInfoSchema = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable().optional() })

const rowSchema = z.object({
  iid: z.string(),
  title: z.string(),
  webUrl: z.string(),
  draft: z.boolean(),
  updatedAt: z.string(),
  createdAt: z.string(),
  diffHeadSha: z.string().nullable(),
  approved: z.boolean(),
  author: z.object({ username: z.string(), avatarUrl: z.string().nullable(), bot: z.boolean() }).nullable(),
  project: z.object({ fullPath: z.string() }),
  headPipeline: z.object({ status: z.string() }).nullable(),
  reviewers: z.object({
    nodes: z.array(z.object({
      username: z.string(),
      mergeRequestInteraction: z.object({ reviewState: z.string().nullable() }).nullable(),
    })),
  }),
})

type ViewerRow = z.infer<typeof rowSchema>

const sizeSchema = z.object({ count: z.number().int().nonnegative() })
const pageSchema = sizeSchema.extend({ pageInfo: pageInfoSchema, nodes: z.array(rowSchema) })
const userSchema = z.object({ username: z.string() })

const nameSchema = z.object({ currentUser: userSchema.nullable() })
const listSchema = z.object({ currentUser: userSchema.extend({ list: pageSchema }).nullable() })
const authoredCountSchema = z.object({ currentUser: userSchema.extend({ authored: sizeSchema }).nullable() })

/** A merge request number as GitLab spells it, short enough to be a safe integer. */
const IID = /^[1-9]\d{0,14}$/

/** A page of rows with its connection count and continuation cursor. */
interface ConnectionPage {
  readonly count: number
  readonly pageInfo: z.infer<typeof pageInfoSchema>
  readonly nodes: readonly ViewerRow[]
}

/** A fully read connection and the user GitLab answered as. */
interface ConnectionRows {
  readonly viewer: string
  readonly count: number
  readonly nodes: readonly ViewerRow[]
}

/**
 * Read every page of one connection. The GraphQL connection arguments are limited to the supported baseline;
 * callers apply the review-state and negated-author/reviewer filters to the returned rows. The query must
 * select the connection under `field` with the variables of {@link PAGE_VARIABLES} (plus `$author` when it uses
 * {@link AUTHOR_PAGE}).
 * @param api - GitLab reads.
 * @param host - host to read on.
 * @param query - GraphQL document with the connection under `field`.
 * @param field - alias of the connection (`list`, `reviewed`, or `assigned`).
 * @param variables - page variables without `first` or `after`.
 * @param signal - cancellation of the read.
 * @returns all rows and their connection count, or why GitLab did not provide them.
 */
async function readConnectionRows(
  api: GitLabApi, host: string, query: string, field: string,
  variables: Readonly<Record<string, unknown>>, signal: AbortSignal,
): Promise<ConnectionRows | ForgeFailure> {
  let after: string | null = null
  let viewer: string | undefined
  let count: number | undefined
  const nodes: ViewerRow[] = []
  const cursors = new Set<string>()
  for (;;) {
    const read = await api.graphql(host, query, { ...variables, first: VIEWER_PAGE, after }, signal)
    if (!read.ok) return read.failure
    const root = read.body as { readonly currentUser?: unknown } | null | undefined
    const current = root !== null && typeof root === 'object' ? root.currentUser : null
    if (current === null || current === undefined) {
      return { code: 'unauthenticated', message: `GitLab named no signed-in user on ${host}` }
    }
    const named = userSchema.safeParse(current)
    const page = pageSchema.safeParse((current as Record<string, unknown>)[field])
    if (!named.success || !page.success) return { code: 'unavailable', message: 'unexpected GitLab response to the merge request list' }
    if (viewer !== undefined && viewer !== named.data.username) {
      return { code: 'unavailable', message: 'GitLab changed the signed-in user while reading the merge request list' }
    }
    viewer = named.data.username
    count = page.data.count
    nodes.push(...page.data.nodes)
    if (!page.data.pageInfo.hasNextPage) break
    const next = page.data.pageInfo.endCursor
    if (next === null || next === undefined || next === '' || cursors.has(next)) {
      return { code: 'unavailable', message: 'GitLab list pagination did not advance' }
    }
    cursors.add(next)
    after = next
  }
  // The loop parses one page, so viewer and count are always set here.
  return { viewer: viewer as string, count: count as number, nodes }
}

/** The reviewer a row reports for one login; comparisons ignore case as GitLab logins do. */
function reviewerIn(row: ViewerRow, login: string): ViewerRow['reviewers']['nodes'][number] | undefined {
  const wanted = login.toLowerCase()
  return row.reviewers.nodes.find(reviewer => reviewer.username.toLowerCase() === wanted)
}

/** Whether the user still awaits a review of the row. */
function awaitsViewer(row: ViewerRow, viewer: string): boolean {
  const reviewer = reviewerIn(row, viewer)
  return reviewer !== undefined && reviewOf(reviewer).requested
}

/** Whether the user already gave a review on the row. */
function reviewedBy(row: ViewerRow, viewer: string): boolean {
  const reviewer = reviewerIn(row, viewer)
  return reviewer !== undefined && reviewOf(reviewer).verdict !== null
}

/** Whether the row's author is someone other than the user. */
function otherAuthor(row: ViewerRow, viewer: string): boolean {
  return row.author?.username.toLowerCase() !== viewer.toLowerCase()
}

/**
 * Read the `review-requested` or the `authored` list. The baseline GitLab has no `reviewStates` filter, so the
 * review requested connection is read in full and rows whose user review state is not awaiting are filtered out here.
 * @param api - GitLab reads.
 * @param filter - the list.
 * @param scope - host, project, state, order, author, and a limit the caller already bounded by {@link VIEWER_PAGE}.
 * @param origin - base URL of the host, with its HTTP or HTTPS protocol.
 * @param signal - cancellation of the read.
 * @returns the list, or why GitLab did not provide it; `not-found`, without a request, for a project path GitLab cannot hold.
 */
export async function readViewerList(
  api: GitLabApi, filter: SingleListFilter, scope: ViewerScope, origin: string, signal: AbortSignal,
): Promise<ForgeViewerList | ForgeFailure> {
  const project = projectPathOf(scope.repository)
  if (project === undefined) return UNSEARCHABLE
  if (filter === 'review-requested') {
    const all = await readConnectionRows(
      api, scope.host, VIEWER_LIST_QUERIES['review-requested'], 'list',
      { project, state: STATES[scope.state], sort: SORTS[scope.order], author: scope.author }, signal,
    )
    if ('code' in all) return all
    const matching = all.nodes.filter(row => awaitsViewer(row, all.viewer))
    return {
      viewer: all.viewer,
      items: matching.flatMap(row => summaryOf(scope, row, all.viewer, true, origin) ?? []).slice(0, scope.limit),
      total: matching.length,
    }
  }
  const user = await readAsUser(api, scope.host, VIEWER_LIST_QUERIES['authored'], {
    first: scope.limit, after: null, project, state: STATES[scope.state], sort: SORTS[scope.order],
  }, listSchema, 'merge request list', signal)
  if ('code' in user) return user
  if (scope.author !== null && scope.author.toLowerCase() !== user.username.toLowerCase()) {
    return { viewer: user.username, items: [], total: 0 }
  }
  return {
    viewer: user.username,
    items: user.list.nodes.flatMap(row => summaryOf(scope, row, user.username, false, origin) ?? []),
    total: user.list.count,
  }
}

/** Compare two list rows in a list order. */
const BY_ORDER: Readonly<Record<ForgeViewerOrder, (left: ChangeRequestSummary, right: ChangeRequestSummary) => number>> = {
  updated: (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
  newest: (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
  oldest: (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
}

/**
 * Read the `involved` list, which the baseline GitLab has no single query for: the open merge requests the user reviewed
 * but did not author, and the ones assigned to the user who neither authored nor reviews them. The baseline
 * connections are read in full and filtered here because the baseline GitLab lacks the `reviewStates` and
 * reviewer/author `not` filters of newer versions.
 * @param api - GitLab reads.
 * @param scope - host, project, state, order, author, and a limit the caller already bounded by {@link VIEWER_PAGE}.
 * @param me - username of the signed-in user, which the filters exclude as author and as reviewer. A list whose
 * `viewer` is another username was selected for the wrong user and must be read again with that username.
 * @param origin - base URL of the host, with its HTTP or HTTPS protocol.
 * @param signal - cancellation of the read.
 * @returns the list, or why GitLab did not provide it; `not-found`, without a request, for a project path GitLab cannot hold.
 */
export async function readInvolvedList(
  api: GitLabApi, scope: ViewerScope, me: string, origin: string, signal: AbortSignal,
): Promise<ForgeViewerList | ForgeFailure> {
  const project = projectPathOf(scope.repository)
  if (project === undefined) return UNSEARCHABLE
  const variables = { project, state: STATES[scope.state], sort: SORTS[scope.order], author: scope.author }
  const [reviewed, assigned] = await Promise.all([
    readConnectionRows(api, scope.host, VIEWER_REVIEWED_QUERY, 'reviewed', variables, signal),
    readConnectionRows(api, scope.host, VIEWER_ASSIGNED_QUERY, 'assigned', variables, signal),
  ])
  if ('code' in reviewed) return reviewed
  if ('code' in assigned) return assigned
  if (reviewed.viewer !== assigned.viewer) {
    return { code: 'unavailable', message: 'GitLab named different users while reading the involved list' }
  }
  const reviewedRows = reviewed.nodes.filter(row => otherAuthor(row, me) && reviewedBy(row, me))
  const assignedRows = assigned.nodes.filter(row => otherAuthor(row, me) && reviewerIn(row, me) === undefined)
  const items = [...reviewedRows, ...assignedRows].flatMap(row => summaryOf(scope, row, reviewed.viewer, false, origin) ?? [])
  items.sort(BY_ORDER[scope.order])
  return { viewer: reviewed.viewer, items: items.slice(0, scope.limit), total: reviewedRows.length + assignedRows.length }
}

/**
 * Count every list on one host, in every project. The baseline GitLab has no filtered counts, so the two review
 * connections are read in full and the same local filters as the list reads decide the counts.
 * @param api - GitLab reads.
 * @param host - host to count on.
 * @param me - username of the signed-in user, as {@link readInvolvedList} takes it; counts whose `viewer` is another
 * username must be read again with that username.
 * @param signal - cancellation of the read.
 * @returns the size of each list with the user GitLab answered as, or why GitLab did not provide them.
 */
export async function countViewerLists(
  api: GitLabApi, host: string, me: string, signal: AbortSignal,
): Promise<ViewerCounts | ForgeFailure> {
  const variables = { project: null, state: STATES.open, sort: SORTS.updated, author: null }
  const [authored, reviewed, assigned] = await Promise.all([
    readAsUser(api, host, VIEWER_AUTHORED_COUNT_QUERY, {}, authoredCountSchema, 'merge request count', signal),
    readConnectionRows(api, host, VIEWER_REVIEWED_QUERY, 'reviewed', variables, signal),
    readConnectionRows(api, host, VIEWER_ASSIGNED_QUERY, 'assigned', variables, signal),
  ])
  if ('code' in authored) return authored
  if ('code' in reviewed) return reviewed
  if ('code' in assigned) return assigned
  if (reviewed.viewer !== assigned.viewer) {
    return { code: 'unavailable', message: 'GitLab named different users while counting merge requests' }
  }
  const awaited = reviewed.nodes.filter(row => awaitsViewer(row, me)).length
  const involvedReviewed = reviewed.nodes.filter(row => otherAuthor(row, me) && reviewedBy(row, me)).length
  const involvedAssigned = assigned.nodes.filter(row => otherAuthor(row, me) && reviewerIn(row, me) === undefined).length
  return {
    viewer: authored.username,
    counts: new Map<ForgeViewerFilter, number>([
      ['review-requested', awaited],
      ['authored', authored.authored.count],
      ['involved', involvedReviewed + involvedAssigned],
    ]),
  }
}

/**
 * Read the username of the signed-in user.
 * @param api - GitLab reads.
 * @param host - host to read on.
 * @param signal - cancellation of the read.
 * @returns the username, or why GitLab did not name one.
 */
export async function readViewerName(api: GitLabApi, host: string, signal: AbortSignal): Promise<string | ForgeFailure> {
  const user = await readAsUser(api, host, VIEWER_NAME_QUERY, {}, nameSchema, 'user read', signal)
  return 'code' in user ? user : user.username
}

const UNSEARCHABLE: ForgeFailure = { code: 'not-found', message: 'the project path cannot be searched' }

/**
 * The `projectPath` argument of a list read.
 * @param repository - one project to read in, or null for every project.
 * @returns the project's full path, null for every project, or undefined for a path with a segment GitLab does not permit.
 */
function projectPathOf(repository: ForgeViewerQuery['repository']): string | null | undefined {
  if (repository === null) return null
  const { owner, name } = repository
  return owner.split('/').every(isSegment) && isSegment(name) ? `${owner}/${name}` : undefined
}

/**
 * Run one query and read `currentUser` from its answer.
 * @param api - GitLab reads.
 * @param host - host to read on.
 * @param query - GraphQL document that selects `currentUser`.
 * @param variables - query variables.
 * @param schema - the answer's `data`.
 * @param subject - what the query reads, for the failure of an answer `schema` does not accept.
 * @param signal - cancellation of the read.
 * @returns the user's fields; `unauthenticated` when GitLab answers without a user, as it does for a request whose
 * credentials it did not take; or the failure of the read.
 */
async function readAsUser<User>(
  api: GitLabApi, host: string, query: string, variables: Readonly<Record<string, unknown>>,
  schema: z.ZodType<{ readonly currentUser: User | null }>, subject: string, signal: AbortSignal,
): Promise<User | ForgeFailure> {
  const read = await api.graphql(host, query, variables, signal)
  if (!read.ok) return read.failure
  const parsed = schema.safeParse(read.body)
  if (!parsed.success) return { code: 'unavailable', message: `unexpected GitLab response to the ${subject}` }
  return parsed.data.currentUser ?? { code: 'unauthenticated', message: `GitLab named no signed-in user on ${host}` }
}

/**
 * Map one merge request of a list. GitLab has no team review requests and records no commit with a review, so a request
 * never names a team and a review never names a commit; the row reads no merge status, so an approval GitLab demands
 * reads as no review decision.
 * @param scope - the read the list was read for, which names the host and the state every row is in.
 * @param row - the merge request fields.
 * @param viewer - username of the signed-in user.
 * @param awaited - whether the list holds only merge requests that await the user's review, which then all name a
 * request, also past the reviewers the row reads.
 * @param origin - base URL of the host, with its HTTP or HTTPS protocol, for linked avatars.
 * @returns the summary, or undefined for a project path or number this provider cannot address and for a merge request
 * without commits, which has no head.
 */
function summaryOf(
  { host, state }: Pick<ViewerScope, 'host' | 'state'>, row: ViewerRow, viewer: string, awaited: boolean,
  origin: string,
): ChangeRequestSummary | undefined {
  const place = location(host, row.project.fullPath.split('/'))
  if (place === undefined || !IID.test(row.iid) || row.diffHeadSha === null) return undefined
  const { author } = row
  const reviewer = reviewerIn(row, viewer)
  const review = reviewer === undefined ? undefined : reviewOf(reviewer)
  return {
    ref: { repository: repositoryOf(place), number: Number(row.iid) },
    state,
    url: row.webUrl,
    title: row.title,
    draft: row.draft,
    author: author === null ? null : { login: author.username, avatarUrl: avatarUrlOf(origin, author.avatarUrl), bot: author.bot },
    headSha: row.diffHeadSha,
    checksRollup: rollup(row.headPipeline?.status ?? null),
    reviewDecision: reviewDecision(row, null),
    viewerReview: review?.verdict == null ? null : { verdict: review.verdict, reviewedSha: null },
    viewerRequest: awaited || review?.requested === true ? { team: null } : null,
    updatedAt: row.updatedAt,
    createdAt: row.createdAt,
  }
}
