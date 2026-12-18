/** Reads which hosts the GitLab CLI is signed in to, and keeps the ones the provider serves beside its configured hosts. */
import { z } from 'zod';
import { GlabMissingError } from './glab.js';
import { GitLabOrigins, HOST } from './urls.js';
export { HOST };
/** The JSON status report of `glab auth status`, which carries no token. */
const statusReport = z.object({
    hosts: z.array(z.object({
        host: z.string(),
        state: z.string(),
        token_source: z.string().optional(),
        subfolder: z.string().optional(),
        api_protocol: z.enum(['http', 'https']).optional(),
    })),
});
function signInOf(entry) {
    if (entry.state === 'success')
        return 'verified';
    if (entry.token_source === 'none')
        return 'none';
    return 'unverified';
}
/**
 * Ask the GitLab CLI which hosts it is signed in to, through the JSON form of `glab auth status`, which glab prints from
 * version 1.122.0. A host whose name `hosts` could not list and a GitLab installed under a path prefix are left out,
 * because the provider serves neither.
 * @param glab - runner that executes `glab` on the host.
 * @param signal - ends the read.
 * @returns the hosts the CLI lists, or undefined when it gave no report: it is missing, older than the JSON report, or
 * printed something else, or `signal` ended the read.
 * @throws when `glab` otherwise did not run to an exit code: it ran past its deadline, printed past its output limit, or
 * could not start.
 */
export async function readCliHosts(glab, signal) {
    let output;
    try {
        output = await glab(['auth', 'status', '--all', '--output', 'json'], signal);
    }
    catch (error) {
        // Every read of the provider reports a missing CLI, and an ended read has no reader left.
        if (error instanceof GlabMissingError || signal.aborted)
            return undefined;
        throw error;
    }
    // The CLI exits with 1 when any host fails its check and still prints the report.
    let body;
    try {
        body = JSON.parse(output.stdout);
    }
    catch {
        return undefined;
    }
    const report = statusReport.safeParse(body);
    if (!report.success)
        return undefined;
    return report.data.hosts
        .filter(entry => HOST.test(entry.host) && (entry.subfolder ?? '') === '')
        .map(entry => ({
        host: entry.host.toLowerCase(),
        signIn: signInOf(entry),
        ...entry.api_protocol === undefined ? {} : { protocol: entry.api_protocol },
    }));
}
/**
 * The hosts the GitLab CLI is signed in to, which the provider serves beside its configured hosts. A host is admitted
 * once the CLI verified its sign-in, and stays until the CLI no longer stores a token for it, so a host that cannot be
 * reached for a while keeps being served.
 */
export class SignedInHosts {
    glab;
    admitted = [];
    origins;
    /**
     * @param glab - runner that executes `glab` on the host.
     * @param origins - protocols to update from the CLI's report.
     */
    constructor(glab, origins = new GitLabOrigins()) {
        this.glab = glab;
        this.origins = origins;
    }
    /** Lowercase hosts admitted by the reports read so far, each once, in name order. */
    get hosts() {
        return this.admitted;
    }
    /**
     * Read the CLI's report and admit or drop hosts by it. A read that gives no report, fails, or that `signal` ended
     * leaves the admitted hosts as they are. One read runs at a time.
     * @param signal - ends the read.
     * @returns whether the admitted hosts changed.
     * @throws when `glab` did not run to an exit code, as {@link readCliHosts} does.
     */
    async read(signal) {
        const listed = await readCliHosts(this.glab, signal);
        if (listed === undefined || signal.aborted)
            return false;
        this.origins.observe(listed);
        const kept = new Set(this.admitted);
        const admitted = listed.filter(({ host, signIn }) => signIn === 'verified' || (signIn === 'unverified' && kept.has(host)));
        // The CLI promises no order for its hosts, so the comparison below needs one.
        const next = [...new Set(admitted.map(({ host }) => host))].sort();
        if (next.length === this.admitted.length && next.every((host, index) => host === this.admitted[index]))
            return false;
        this.admitted = next;
        return true;
    }
}
/**
 * Keeps the hosts the provider serves in step with the GitLab CLI's sign-ins and with the configured hosts. One read of
 * the CLI runs at a time.
 */
export class SignedInServing {
    signIns;
    serve;
    logger;
    reading;
    lifetime = new AbortController();
    /**
     * @param signIns - the hosts the CLI is signed in to.
     * @param serve - serves the configured hosts and the given signed-in ones; throws when the registry refuses one.
     * @param logger - receives a warning for a read that failed and for signed-in hosts the registry refused.
     */
    constructor(signIns, serve, logger) {
        this.signIns = signIns;
        this.serve = serve;
        this.logger = logger;
    }
    /** Read the CLI's sign-ins unless a read is under way, and serve the hosts the read changes. */
    refresh() {
        this.reading ??= this.read();
    }
    /**
     * Serve the configured hosts after they changed, with the signed-in hosts when the registry accepts them and alone
     * when it refuses one of those.
     * @throws when the registry refuses a configured host, so the hosts served before keep being served.
     */
    configured() {
        const signedIn = this.signIns.hosts;
        try {
            this.serve(signedIn);
        }
        catch (error) {
            if (signedIn.length === 0)
                throw error;
            this.serve([]);
            this.logger.warn(`forge-gitlab: the hosts glab is signed in to are not served: ${String(error)}`);
        }
    }
    /** End the read under way and wait for it; a later read reports nothing. */
    async stop() {
        this.lifetime.abort();
        await this.reading;
    }
    async read() {
        let changed = false;
        try {
            changed = await this.signIns.read(this.lifetime.signal);
        }
        catch (error) {
            this.logger.warn(`forge-gitlab: the hosts glab is signed in to were not read: ${String(error)}`);
        }
        this.reading = undefined;
        if (!changed)
            return;
        try {
            this.serve(this.signIns.hosts);
        }
        catch (error) {
            // The registry refused a signed-in host another provider serves, and the hosts served before keep being served.
            this.logger.warn(`forge-gitlab: the hosts glab is signed in to are not served: ${String(error)}`);
        }
    }
}
