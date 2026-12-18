/** GitLab implementation of the forge provider contract, read and written through the GitLab CLI on the host. */
import { changeRequestKey } from '@deepseek-ai/dsh-experimental-forge';
import { z } from 'zod';
import { readActivity, withListedCommitNames } from './activity.js';
import { GitLabApi } from './api.js';
import { readCommits } from './commits.js';
import { readDescription } from './description.js';
import { comparePatch, fileTextOf, isCommit, mergeBaseOf, newestVersion, textPatch, versionFileDiffs, versionPatch } from './diff.js';
import { gitLabReviewerCandidates, requestGitLabReviews, rerunGitLabChecks, setGitLabAutoMerge, updateGitLabBranch } from './overview.js';
import { pool } from './pool.js';
import { readReviewThreads } from './review.js';
import { closingIssuesOf, JOB_PAGE, jobsPageSchema, JOBS_QUERY, needsMergeCheck, POLL_JOBS, projectSchema, snapshotOf, statusQuery, statusViewer, } from './status.js';
import { checkedProject, encodedPath, GitLabOrigins, mergeRequestPath, parseMergeRequestUrl, parseRemoteUrl, repositoryOf } from './urls.js';
import { countViewerLists, readInvolvedList, readViewerList, readViewerName, VIEWER_FILTERS, VIEWER_PAGE } from './viewer.js';
import { submitGitLabReview, writeGitLabReview } from './writes.js';
/** Closing issues one snapshot lists, as many as the GitHub provider lists. */
const CLOSING_ISSUES = 25;
/** Open merge requests a head lookup returns. */
const HEAD_LOOKUP = 20;
/** The GraphQL mutation, with the input field it sets, that makes each change of state. */
const STATE_MUTATION = {
    ready: ['mergeRequestSetDraft', 'draft: false'],
    draft: ['mergeRequestSetDraft', 'draft: true'],
    close: ['mergeRequestUpdate', 'state: CLOSED'],
    reopen: ['mergeRequestUpdate', 'state: OPEN'],
};
/** Reads and writes GitLab.com and self-managed GitLab merge requests through a `glab` runner. */
export class GitLabProvider {
    limits;
    probed;
    origins;
    forge = 'gitlab';
    hosts;
    label = 'GitLab';
    changeRequestNoun = 'merge-request';
    viewer;
    served;
    api;
    /** Username of the signed-in user by host, as the latest viewer read on the host named it. */
    viewers = new Map();
    /** Closing issues by merge request; one entry per merge request this provider polled. */
    closing = new Map();
    /** Diff version patches by merge request and version, least recently read first. */
    versions = new Map();
    /** Cache fills in flight, so concurrent threads on one file read it once. */
    filling = new Map();
    versionBytes = 0;
    /**
     * @param glab - runner that executes `glab` on the host.
     * @param hosts - host names this provider serves, such as `gitlab.com` and self-managed hosts.
     * @param limits - read and cache bounds.
     * @param probed - runs once a readiness probe has answered or failed.
     */
    constructor(glab, hosts, limits, probed = () => { }, origins = new GitLabOrigins()) {
        this.limits = limits;
        this.probed = probed;
        this.origins = origins;
        this.api = new GitLabApi(glab);
        this.hosts = [...new Set(hosts.map(host => host.toLowerCase()))];
        this.served = new Set(this.hosts);
        this.viewer = { hosts: this.hosts, filters: VIEWER_FILTERS, maxItems: VIEWER_PAGE };
    }
    /**
     * Read one list of the signed-in user's open merge requests through one GraphQL request; the `involved` list names
     * the user in its request.
     * @see readViewerList
     * @see readInvolvedList
     * @see GitLabProvider.asViewer
     * @throws when the limit is not a positive integer no greater than {@link VIEWER_PAGE}.
     */
    async listForViewer(query, signal) {
        const { host, filter, limit } = query;
        const failure = this.hostFailure(host);
        if (failure !== undefined)
            return failure;
        if (!Number.isSafeInteger(limit) || limit <= 0 || limit > VIEWER_PAGE) {
            throw new Error(`forge-gitlab: viewer list limit must be a positive integer no greater than ${VIEWER_PAGE}`);
        }
        if (filter === 'involved') {
            return await this.asViewer(host, async (me) => await readInvolvedList(this.api, query, me, this.origins.originOf(host), signal), signal);
        }
        const list = await readViewerList(this.api, filter, query, this.origins.originOf(host), signal);
        if (!('code' in list))
            this.viewers.set(host, list.viewer);
        return list;
    }
    /**
     * Count the signed-in user's open merge requests in every list through one GraphQL request, which names the user.
     * @see countViewerLists
     * @see GitLabProvider.asViewer
     */
    async countForViewer(host, signal) {
        const failure = this.hostFailure(host);
        if (failure !== undefined)
            return failure;
        const counted = await this.asViewer(host, async (me) => await countViewerLists(this.api, host, me, signal), signal);
        return 'code' in counted ? counted : counted.counts;
    }
    /**
     * Read a merge request's description and labels through GraphQL.
     * @see readDescription
     */
    async readDescription(ref, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        return await readDescription(this.api, ref, this.origins.originOf(ref.repository.host), signal);
    }
    /**
     * Read a merge request's latest notes through GraphQL and its state changes through REST. An activity that names a
     * commit also reads the commit listing, which gives each commit it lists its full object name; when GitLab does not
     * answer the listing, the commits keep the abbreviated names of GitLab's notes.
     * @see readActivity
     * @see withListedCommitNames
     */
    async readActivity(ref, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        const activity = await readActivity(this.api, ref, this.origins.originOf(ref.repository.host), signal);
        if ('code' in activity || !activity.items.some(item => item.kind === 'commit'))
            return activity;
        const listed = await readCommits(this.api, ref, this.limits.maxCommits, signal);
        return 'code' in listed ? activity : { ...activity, items: withListedCommitNames(activity.items, listed.commits) };
    }
    /**
     * Add a comment through one REST request that creates a note. The comment is saved once GitLab answers with the
     * note's id; an accepted request whose answer names no note is `unknown`. GitLab runs the quick actions in `body`,
     * such as `/close`, and removes them from the note.
     */
    async addComment(ref, body, signal) {
        const refused = this.writable(ref, null);
        if (refused !== undefined)
            return refused;
        const written = await this.api.write(ref.repository.host, [
            '-X', 'POST', `${mergeRequestPath(ref)}/notes`, '--input', '-', '-H', 'Content-Type: application/json',
        ], signal, JSON.stringify({ body }));
        if (!written.ok)
            return written.failure;
        return z.object({ id: z.number() }).safeParse(written.body).success ? undefined
            : { code: 'unknown', message: 'unexpected GitLab response to the comment' };
    }
    repositoryFromRemote(url) {
        const location = parseRemoteUrl(url);
        return location === undefined || !this.served.has(location.host) ? undefined : repositoryOf(location);
    }
    changeRequestFromUrl(url) {
        const parsed = parseMergeRequestUrl(url);
        return parsed === undefined || !this.served.has(parsed.host) ? undefined : { repository: repositoryOf(parsed), number: parsed.number };
    }
    changeRequestUrl(ref) {
        const { host, owner, name } = ref.repository;
        return `${this.origins.originOf(host)}/${owner}/${name}/-/merge_requests/${ref.number}`;
    }
    async fetch(refs, signal) {
        const results = new Map();
        const chunks = [];
        const byHost = new Map();
        for (const ref of refs) {
            const failure = this.hostFailure(ref.repository.host);
            if (failure !== undefined)
                results.set(changeRequestKey(ref), failure);
            else
                byHost.set(ref.repository.host, [...byHost.get(ref.repository.host) ?? [], ref]);
        }
        for (const group of byHost.values()) {
            const size = this.limits.statusBatchSize;
            for (let index = 0; index < group.length; index += size)
                chunks.push(group.slice(index, index + size));
        }
        await pool(chunks, this.limits.maxConcurrentRequests, async (chunk) => {
            for (const [key, result] of await this.status(chunk, POLL_JOBS, signal))
                results.set(key, result);
        });
        return results;
    }
    async fetchChecks(ref, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        // oxlint-disable-next-line typescript/no-non-null-assertion -- status returns one result for each requested ref.
        return (await this.status([ref], JOB_PAGE, signal, true)).get(changeRequestKey(ref));
    }
    async findByHead(repository, branch, signal) {
        const failure = this.hostFailure(repository.host);
        if (failure !== undefined)
            throw new Error(failure.message);
        const project = encodeURIComponent(checkedProject({ repository, number: 1 }));
        const [settings, listing] = await Promise.all([
            this.api.rest(repository.host, `projects/${project}`, signal),
            this.api.rest(repository.host, `projects/${project}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}`
                + `&order_by=created_at&sort=desc&per_page=${HEAD_LOOKUP}`, signal),
        ]);
        if (!settings.ok)
            throw new Error(`forge-gitlab: head branch lookup failed: ${settings.failure.message}`);
        if (!listing.ok)
            throw new Error(`forge-gitlab: head branch lookup failed: ${listing.failure.message}`);
        const defaults = z.object({ default_branch: z.string().nullable() }).safeParse(settings.body);
        const requests = z.array(z.object({ iid: z.number(), source_project_id: z.number(), target_project_id: z.number() }))
            .safeParse(listing.body);
        if (!defaults.success || !requests.success)
            throw new Error('forge-gitlab: unexpected GitLab response to the head branch lookup');
        if (defaults.data.default_branch === branch)
            return [];
        return requests.data.filter(request => request.source_project_id === request.target_project_id)
            .map(request => ({ repository, number: request.iid }));
    }
    async readiness(host, signal) {
        try {
            return await this.probe(host, signal);
        }
        finally {
            this.probed();
        }
    }
    async probe(host, signal) {
        const failure = this.hostFailure(host);
        if (failure !== undefined)
            return { state: 'unavailable', message: failure.message, signIn: null };
        const read = await this.api.rest(host, 'user', signal);
        if (read.ok)
            return { state: 'ready', message: null, signIn: null };
        if (read.failure.code === 'unauthenticated') {
            return { state: 'unauthenticated', message: read.failure.message, signIn: { command: `glab auth login --hostname ${host}` } };
        }
        if (read.failure.code === 'tool-missing')
            return { state: 'tool-missing', message: read.failure.message, signIn: null };
        return { state: 'unavailable', message: read.failure.message, signIn: null };
    }
    /** Mark a draft merge request ready through the GraphQL `mergeRequestSetDraft` mutation; a ready one stays ready. */
    async markReady(ref, signal) {
        return await this.changeState(ref, 'ready', signal);
    }
    /**
     * Change a merge request's state through GraphQL: its draft flag with `mergeRequestSetDraft`, and closing and
     * reopening with `mergeRequestUpdate`.
     */
    async changeState(ref, change, signal) {
        const refused = this.writable(ref, null);
        if (refused !== undefined)
            return refused;
        const [mutation, input] = STATE_MUTATION[change];
        const query = `mutation($path: ID!, $iid: String!) { ${mutation}(input: { projectPath: $path, iid: $iid, ${input} }) { errors } }`;
        const variables = { path: checkedProject(ref), iid: String(ref.number) };
        const written = await this.api.mutate(ref.repository.host, query, variables, mutation, signal);
        return 'ok' in written ? undefined : written;
    }
    /**
     * Merge through the REST merge endpoint with `sha` set to the confirmed head, so GitLab refuses with HTTP 409 once
     * the head moved; the method chooses squashing, and the merge request's own setting decides whether GitLab deletes the
     * head branch.
     */
    async merge(ref, request, signal) {
        const refused = this.writable(ref, request.headSha);
        if (refused !== undefined)
            return refused;
        const written = await this.api.write(ref.repository.host, [
            '-X', 'PUT', `${mergeRequestPath(ref)}/merge`, '-f', `sha=${request.headSha}`, '-F', `squash=${request.method === 'squash'}`,
        ], signal);
        if (written.ok)
            return undefined;
        return written.status === 409 ? { code: 'stale', message: written.failure.message } : written.failure;
    }
    /**
     * Turn the automatic merge on through the GraphQL `mergeRequestAccept` mutation at the confirmed head, or off through
     * REST `cancel_auto_merge`.
     * @see setGitLabAutoMerge
     */
    async setAutoMerge(ref, request, signal) {
        return this.writable(ref, request.enabled ? request.headSha : null) ?? await setGitLabAutoMerge(this.api, ref, request, signal);
    }
    /**
     * Publish a comment or a complete review through discussions and draft notes after a check of the head.
     * @see submitGitLabReview
     */
    async submitReview(ref, request, signal) {
        const refused = this.writable(ref, request.headSha);
        if (refused !== undefined)
            return { ok: false, code: 'failed', message: refused.message };
        return await submitGitLabReview(this.api, this.filesOf(ref, signal), ref, request, this.origins.originOf(ref.repository.host), signal);
    }
    /**
     * Write to the discussions or the draft notes of a merge request after a check of the head.
     * @see writeGitLabReview
     */
    async writeReview(ref, write, signal) {
        const refused = this.writable(ref, write.headSha);
        if (refused !== undefined)
            return { ok: false, code: 'failed', message: refused.message };
        return await writeGitLabReview(this.api, this.filesOf(ref, signal), ref, write, signal);
    }
    /**
     * Retry the failed jobs of the head pipeline once none of its jobs is pending.
     * @see rerunGitLabChecks
     */
    async rerunChecks(ref, request, signal) {
        const read = async () => await this.fetchChecks(ref, signal);
        return this.writable(ref, request.headSha) ?? await rerunGitLabChecks(this.api, read, ref, request, signal);
    }
    async requestReviews(ref, request, signal) {
        return this.writable(ref, null) ?? await requestGitLabReviews(this.api, ref, request, signal);
    }
    async reviewerCandidates(ref, query, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        return await gitLabReviewerCandidates(this.api, ref, query, this.origins.originOf(ref.repository.host), signal);
    }
    async updateBranch(ref, request, signal) {
        return this.writable(ref, request.headSha) ?? await updateGitLabBranch(this.api, ref, request, signal);
    }
    /**
     * Read the patch of the newest diff version, which GitLab records for every push, once it is at `headSha`; `base` is
     * not needed because the version names its own merge base.
     */
    async diff(ref, headSha, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        if (!isCommit(headSha))
            throw new Error(`forge-gitlab: invalid head commit ${JSON.stringify(headSha)}`);
        const version = await newestVersion(this.api, ref, headSha, signal);
        if ('code' in version)
            return version;
        return await versionPatch(this.api, ref, version, async (commit, path) => await fileTextOf(this.api, ref, commit, path, signal), signal);
    }
    async fileText(ref, commit, path, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        if (!isCommit(commit))
            throw new Error(`forge-gitlab: invalid commit ${JSON.stringify(commit)}`);
        return await fileTextOf(this.api, ref, commit, path, signal);
    }
    fileUrl(ref, commit, path) {
        const { host, owner, name } = ref.repository;
        return `${this.origins.originOf(host)}/${owner}/${name}/-/blob/${commit}/${encodedPath(path)}`;
    }
    async commits(ref, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        return await readCommits(this.api, ref, this.limits.maxCommits, signal);
    }
    async compare(ref, base, head, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        if (!isCommit(base) || !isCommit(head))
            throw new Error(`forge-gitlab: invalid commits ${JSON.stringify(`${base}..${head}`)}`);
        const readText = async (commit, path) => await fileTextOf(this.api, ref, commit, path, signal);
        return await comparePatch(this.api, ref, base, head, readText, signal);
    }
    async mergeBase(ref, base, head, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        if (!isCommit(base) || !isCommit(head))
            throw new Error(`forge-gitlab: invalid commits ${JSON.stringify(`${base}..${head}`)}`);
        return await mergeBaseOf(this.api, ref, base, head, signal);
    }
    async readReview(ref, headSha, signal) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return failure;
        return await readReviewThreads(this.api, ref, headSha, this.limits, async (file) => await this.positionPatch(ref, file, signal), this.origins.originOf(ref.repository.host), signal);
    }
    /**
     * Run a read that names the signed-in user of `host` in its request: with the username the latest viewer read on the
     * host returned, which one request reads first when there is none. An answer that names another user, as after
     * `glab` signed in as someone else, replaces the kept username, and the read runs once more with it.
     * @param host - host the read is on.
     * @param read - the read for one username, whose result names the user GitLab answered as.
     * @param signal - cancellation of the username read.
     * @returns the result of the last read, or why GitLab named no user.
     */
    async asViewer(host, read, signal) {
        let me = this.viewers.get(host);
        if (me === undefined) {
            const named = await readViewerName(this.api, host, signal);
            if (typeof named !== 'string')
                return named;
            me = named;
            this.viewers.set(host, me);
        }
        const result = await read(me);
        if ('code' in result || result.viewer === me)
            return result;
        this.viewers.set(host, result.viewer);
        return await read(result.viewer);
    }
    /**
     * Read the status of merge requests on one host with one GraphQL query, halving the batch while GitLab refuses it as
     * too complex, then read each one's closing issues unless its update time is the one they were read at.
     */
    async status(refs, jobs, signal, allJobs = false) {
        const results = new Map();
        // oxlint-disable-next-line typescript/no-non-null-assertion -- callers pass at least one ref, all on one host.
        const host = refs[0].repository.host;
        const variables = { jobs };
        refs.forEach((ref, index) => { variables[`p${index}`] = checkedProject(ref); variables[`i${index}`] = String(ref.number); });
        const read = await this.api.graphql(host, statusQuery(refs.length), variables, signal);
        if (!read.ok) {
            if (read.failure.code === 'too-large' && refs.length > 1) {
                const half = Math.ceil(refs.length / 2);
                for (const part of [refs.slice(0, half), refs.slice(half)]) {
                    for (const [key, result] of await this.status(part, jobs, signal, allJobs))
                        results.set(key, result);
                }
                return results;
            }
            for (const ref of refs)
                results.set(changeRequestKey(ref), read.failure);
            return results;
        }
        const data = z.record(z.string(), z.unknown()).parse(read.body);
        const viewer = statusViewer(data);
        for (const [index, ref] of refs.entries()) {
            const key = changeRequestKey(ref);
            const project = projectSchema.safeParse(data[`m${index}`]);
            if (!project.success)
                results.set(key, { code: 'unavailable', message: 'unexpected GitLab response to the status read' });
            else if (project.data === null || project.data.mergeRequest === null)
                results.set(key, { code: 'not-found', message: `merge request ${ref.number} was not found` });
            else {
                const parts = { ref, fastForwardOnly: project.data.mergeRequestsFfOnlyEnabled, viewer, node: project.data.mergeRequest };
                results.set(key, await this.snapshot(parts, allJobs, signal));
            }
        }
        return results;
    }
    /**
     * Complete one merge request's snapshot with the rest of its jobs, when asked for, and its closing issues, asking GitLab
     * to check its conflicts when it has not since a change.
     */
    async snapshot(parts, allJobs, signal) {
        const { ref, node } = parts;
        const jobs = [...node.headPipeline?.jobs?.nodes ?? []];
        let page = node.headPipeline?.jobs?.pageInfo;
        let bytes = Buffer.byteLength(JSON.stringify(node));
        while (allJobs && page?.hasNextPage === true) {
            const cursor = page.endCursor;
            if (cursor == null)
                return { code: 'unavailable', message: 'GitLab job pagination did not advance' };
            const variables = { path: checkedProject(ref), iid: String(ref.number), cursor };
            const read = await this.api.graphql(ref.repository.host, JOBS_QUERY, variables, signal);
            if (!read.ok)
                return read.failure;
            bytes += Buffer.byteLength(JSON.stringify(read.body));
            if (bytes > this.limits.maxOutputBytes)
                return { code: 'too-large', message: `the checks of merge request ${ref.number} exceed maxOutputBytes` };
            const parsed = jobsPageSchema.safeParse(read.body);
            const next = parsed.success ? parsed.data.project?.mergeRequest : undefined;
            if (next == null || next.headPipeline?.jobs == null)
                return { code: 'unavailable', message: 'unexpected GitLab response to the job read' };
            if (next.diffRefs?.headSha !== node.diffRefs?.headSha)
                return { code: 'unavailable', message: 'the merge request head moved while its checks were read' };
            jobs.push(...next.headPipeline.jobs.nodes);
            page = next.headPipeline.jobs.pageInfo;
        }
        // A REST read asks GitLab to check the merge request again, whose outcome a later poll reads; the snapshot reports unknown.
        if (needsMergeCheck(node))
            await this.api.rest(ref.repository.host, mergeRequestPath(ref), signal);
        const closing = await this.closingIssues(ref, node.updatedAt, signal);
        return snapshotOf({
            ...parts, jobs, jobsTruncated: page?.hasNextPage ?? false, closingIssues: closing.issues, closingIssuesTruncated: closing.truncated,
            origin: this.origins.originOf(ref.repository.host),
        });
    }
    /**
     * The issues a merge request closes. GitLab derives them from its description and commit messages, and changing
     * either changes its update time, so a list read at the same update time is reused. A failed read keeps the last
     * list, or none, marked truncated.
     */
    async closingIssues(ref, updatedAt, signal) {
        const key = changeRequestKey(ref);
        const kept = this.closing.get(key);
        if (kept?.updatedAt === updatedAt)
            return kept;
        const read = await this.api.rest(ref.repository.host, `${mergeRequestPath(ref)}/closes_issues?per_page=${CLOSING_ISSUES + 1}`, signal);
        const listed = read.ok ? closingIssuesOf(read.body, CLOSING_ISSUES) : undefined;
        if (listed === undefined)
            return { updatedAt, issues: kept?.issues ?? [], truncated: true };
        const entry = { updatedAt, issues: listed.issues, truncated: listed.truncated };
        this.closing.set(key, entry);
        return entry;
    }
    /**
     * One file's patch in the diff a thread position names: from the diff version when GitLab keeps its files, else by
     * comparing the file's text at the position's merge base and head, where a missing file reads as empty. Both never
     * change, so they are kept, least recently read dropped first, until they pass `maxCachedVersionBytes`.
     */
    async positionPatch(ref, file, signal) {
        if (file.version !== null) {
            const files = await this.versionFiles(ref, file.version, signal);
            const patch = (files?.get(file.newPath) ?? files?.get(file.oldPath))?.diff;
            if (patch !== undefined && patch !== '')
                return patch;
        }
        const files = await this.cached(`${changeRequestKey(ref)}:${file.baseSha}..${file.headSha}:${file.newPath}`, async () => {
            const text = async (commit, path) => {
                const read = await fileTextOf(this.api, ref, commit, path, signal);
                return typeof read === 'string' ? read : read.code === 'not-found' ? '' : undefined;
            };
            const [before, after] = await Promise.all([text(file.baseSha, file.oldPath), text(file.headSha, file.newPath)]);
            if (before === undefined || after === undefined)
                return undefined;
            const diff = textPatch(`a/${file.oldPath}`, `b/${file.newPath}`, before, after);
            return new Map([[file.newPath, { oldPath: file.oldPath, newPath: file.newPath, diff }]]);
        });
        return files?.get(file.newPath)?.diff ?? null;
    }
    /**
     * The changed files of one diff version by their path on either side, which never change, kept with the patches of
     * outdated threads. A file's new path names it over another file's old path, so after `a → b` and `b → c` the path
     * `b` names the first file.
     */
    async versionFiles(ref, version, signal) {
        return await this.cached(`${changeRequestKey(ref)}@${version}`, async () => {
            const readText = async (commit, path) => await fileTextOf(this.api, ref, commit, path, signal);
            const files = await versionFileDiffs(this.api, ref, version, readText, signal);
            if (files === undefined)
                return undefined;
            const byOldPath = files.map(file => [file.oldPath, file]);
            return new Map([...byOldPath, ...files.map(file => [file.newPath, file])]);
        });
    }
    /** Reads the changed files of the merge request's diff versions for comment positions. */
    filesOf(ref, signal) {
        return async (version) => await this.versionFiles(ref, version, signal);
    }
    /** Read one cache entry, or fill it from `read` unless the read fails; concurrent callers of one key share one fill. */
    async cached(key, read) {
        const kept = this.versions.get(key);
        if (kept === undefined) {
            const pending = this.filling.get(key);
            if (pending !== undefined)
                return await pending;
            const filled = this.fill(key, read);
            this.filling.set(key, filled);
            try {
                return await filled;
            }
            finally {
                this.filling.delete(key);
            }
        }
        this.versions.delete(key);
        this.versions.set(key, kept);
        return kept.files;
    }
    /**
     * Read and keep one cache entry, then drop the least recently read entries over the limit; an entry over the limit by
     * itself serves this read only.
     */
    async fill(key, read) {
        const files = await read();
        if (files === undefined)
            return undefined;
        // A file listed under both of its paths counts once.
        const entry = { bytes: [...new Set(files.values())].reduce((total, file) => total + Buffer.byteLength(file.diff), 0), files };
        if (entry.bytes > this.limits.maxCachedVersionBytes)
            return files;
        this.versionBytes += entry.bytes;
        this.versions.set(key, entry);
        for (const [kept, old] of this.versions) {
            if (this.versionBytes <= this.limits.maxCachedVersionBytes)
                break;
            this.versions.delete(kept);
            this.versionBytes -= old.bytes;
        }
        return files;
    }
    /**
     * Refuse a write to a host this provider does not serve.
     * @throws when `headSha` is given and is not a full commit object name, which callers check before they write.
     */
    writable(ref, headSha) {
        const failure = this.hostFailure(ref.repository.host);
        if (failure !== undefined)
            return { code: 'failed', message: failure.message };
        if (headSha !== null && !isCommit(headSha))
            throw new Error(`forge-gitlab: invalid head commit ${JSON.stringify(headSha)}`);
        return undefined;
    }
    hostFailure(host) {
        return this.served.has(host.toLowerCase()) ? undefined : {
            code: 'unavailable',
            message: `forge-gitlab does not serve ${host}; add it to the provider's hosts setting`,
        };
    }
}
