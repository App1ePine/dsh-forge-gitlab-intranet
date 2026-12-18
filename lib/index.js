/**
 * Registers the GitLab provider of `ctx.forge`, which reads merge requests through the GitLab CLI on the host, and,
 * while forge-session runs, the `glab` commands that bind merge requests to a Session.
 */
import z from '@deepseek-ai/schemastery';
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout';
import { createGlabCommands } from './commands.js';
import { glabRunner } from './glab.js';
import { GitLabProvider } from './provider.js';
import { HOST, SignedInHosts, SignedInServing } from './sign-ins.js';
import { GitLabOrigins } from './urls.js';
export const name = 'forge-gitlab-intranet';
export const inject = ['forge'];
export const Config = z.object({
    glabCommand: z.string().default('glab'),
    hosts: z.array(z.string().pattern(HOST)).default([]).volatile(),
    hostProtocols: z.dict(z.union(['http', 'https'])).default({}).volatile(),
    timeoutMs: z.number().default(30_000),
    maxOutputBytes: z.number().default(8_388_608),
    maxReviewThreads: z.number().default(1_000),
    maxCommits: z.number().default(250),
    // One merge request per query. GitLab 19.5.1 answers `detailedMergeStatus: CONFLICT` for a mergeable merge request at
    // every alias after the first of one query when the aliases select `diffStatsSummary`, while the same answer carries
    // `mergeStatusEnum: CAN_BE_MERGED` and `conflicts: false`; read alone, the merge request answers `MERGEABLE`. A larger
    // default suits only GitLab versions on which a query of two such aliases answers `MERGEABLE` for both.
    statusBatchSize: z.number().default(1),
    maxConcurrentRequests: z.number().default(4),
    maxCachedVersionBytes: z.number().default(16_777_216),
});
export function apply(ctx, config) {
    const resolved = config;
    if (resolved.glabCommand.trim().length === 0)
        throw new Error('forge-gitlab: glabCommand must not be empty');
    if (!Number.isSafeInteger(resolved.timeoutMs) || resolved.timeoutMs <= 0 || resolved.timeoutMs > MAX_TIMER_DELAY_MS) {
        throw new Error(`forge-gitlab: timeoutMs must be a positive integer no greater than ${MAX_TIMER_DELAY_MS}`);
    }
    for (const key of ['maxOutputBytes', 'maxReviewThreads', 'maxCommits', 'statusBatchSize', 'maxConcurrentRequests', 'maxCachedVersionBytes']) {
        if (!Number.isSafeInteger(resolved[key]) || resolved[key] <= 0)
            throw new Error(`forge-gitlab: ${key} must be a positive safe integer`);
    }
    const origins = new GitLabOrigins(resolved.hostProtocols.get());
    const glab = glabRunner({ ...resolved, protocolOf: host => origins.protocolOf(host) });
    // A readiness probe asks for the current sign-in state, so the CLI's sign-ins are read again after it. The read
    // starts once the probe has answered, because serving other hosts replaces the provider and ends its calls under way.
    const provider = (signedIn) => new GitLabProvider(glab, [...resolved.hosts.get(), ...signedIn], resolved, () => { signIns.refresh(); }, origins);
    const registration = ctx.forge.register(provider([]));
    const signIns = new SignedInServing(new SignedInHosts(glab, origins), (signedIn) => { registration.replace(provider(signedIn)); }, ctx.logger);
    ctx.effect(() => async () => { await signIns.stop(); }, 'forge-gitlab: signed-in hosts');
    signIns.refresh();
    // A list the registry refuses, because the GitHub provider serves one of its hosts, throws here: the Loader logs it
    // and the previous list keeps being served.
    ctx.on('loader/volatile-update', () => {
        try {
            origins.configure(resolved.hostProtocols.get());
        }
        catch (error) {
            ctx.logger.warn(`forge-gitlab: hostProtocols not applied: ${String(error)}`);
        }
        signIns.configured();
    });
    /* jscpd:ignore-start -- the GitLab and GitHub providers wire their own registration; no package below both holds plugin wiring. */
    // The Forge panel draws the host list on this row's Plugins page.
    ctx.inject(['settings'], (scope) => { scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber)); });
    /* jscpd:ignore-end */
    ctx.inject(['forgeSession'], (scope) => {
        scope.forgeSession.registerCommands(createGlabCommands(host => origins.originOf(host)));
    });
}
