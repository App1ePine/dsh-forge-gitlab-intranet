# dsh-forge-gitlab-intranet

English | [简体中文](README.zh.md)

A community GitLab provider for the DeepSeek Harness (DSH) change-request panel. It is a fork of [`@deepseek-ai/dsh-forge-gitlab`](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/experimental/forge-gitlab) 0.3.0-rc.3 for teams running self-managed GitLab on an internal network.

Why this fork exists:

- Configure GitLab hosts, host ports, and HTTP/HTTPS per host from the DSH Plugins page. There is no bundled or default GitLab domain.
- HTTP and HTTPS are both supported. The selected origin is used for review links, file links, avatars, uploads, job links, and host-side `glab` API calls.
- The read paths use GraphQL fields and arguments available in **GitLab 16.3 and newer**, so older self-managed instances do not hit errors caused by newer filter arguments or nullable fields.
- The profile's `glab` login stays on the Host; the plugin does not ask for or store GitLab tokens.

## Requirements

- DSH `^0.3.0-rc.3` (declared in `engines.dsh`).
- GitLab **16.3 or newer**.
- The GitLab CLI `glab` on the DSH Host. `glab` 1.122+ is recommended for automatic host discovery and protocol reporting; explicitly added hosts also work with older versions.

## Install

1. Open DSH's **Plugins** page.
2. Choose **Add plugin** and enter this repository's URL, a local checkout directory, or a packed tarball.
3. Enable **dsh-forge-gitlab-intranet** if it is not enabled automatically.
4. Open the plugin row's configuration page and add each GitLab host (for example `gitlab.example.com` or `gitlab.internal.example:8080`), or paste a full URL such as `http://gitlab.internal.example:8080`. You can choose `Auto`, `HTTP`, or `HTTPS` for each host and save the list.

### Offline installation

The release archive is self-contained: all Host runtime dependencies are bundled into `lib/index.js`, and the plugin declares no runtime npm dependencies. Create it with `npm pack` from a checkout and move only the resulting `dsh-forge-gitlab-intranet-<version>.tgz` to the isolated network. Do not create a plain archive of the source directory: a directory tar includes `node_modules`, which pnpm ignores when resolving declared dependencies, so installation then tries to reach the registry.

In DSH on the isolated host, choose **Plugins > Add plugin**, select that `.tgz` file, enable the plugin, and configure its GitLab hosts as above. No registry or other internet access is required for installation.

The plugin carries a patch that disables DSH's shipped `forge-gitlab` provider. DSH can reorder profile bundles after an upgrade or restart; if both GitLab providers appear active, or the log says `a provider for "gitlab" is already registered`, turn off the shipped **GitLab change requests** plugin once in **Plugins**. That profile-level override is persistent. The shipped provider's host-setting page does not apply to this fork; use this plugin's own configuration page.

Sign in to each host with `glab` on the Host:

```sh
glab auth login --hostname gitlab.internal.example --api-protocol http
# or
glab auth login --hostname gitlab.internal.example --api-protocol https
```

Use a personal access token with `api` and `write_repository` scopes. For an HTTP-only internal GitLab, make sure `glab` itself is configured for HTTP for that host, for example:

```sh
glab config set api_protocol http --host gitlab.internal.example
```

Some `glab` versions treat the bare hostname `gitlab.com` as public SaaS and use HTTPS regardless of `api_protocol`. If an internal HTTP GitLab is reached through that alias, keep `gitlab.com` as the hostname and add the port to `api_host`:

```sh
glab config set api_host gitlab.com:80 --host gitlab.com
```

The plugin passes `GLAB_API_PROTOCOL` on its own Host-side API calls according to the host configuration; shell commands you run yourself still use your `glab` configuration.

## Configuration

Configuration is normally managed from the plugin page. The two fields are also available in profile YAML:

```yaml
- id: forge-gitlab-intranet
  config:
    hosts:
      - gitlab.internal.example:8080
      - gitlab.example.com
    hostProtocols:
      gitlab.internal.example:8080: http
      gitlab.example.com: https
```

- `hosts`: host names with optional ports, without a scheme. It defaults to an empty list; no domain is assumed.
- `hostProtocols`: optional per-host mapping to `http` or `https`. It takes precedence over the protocol reported by `glab auth status`. A host with no explicit value uses `glab`'s reported protocol, then falls back to HTTPS.
- Hosts that `glab` reports as signed in are also served, including hosts not listed in `hosts`.
- Both fields update live after saving on the plugin page. Remove a host or leave `hostProtocols` empty and the provider updates its served host list.

The URL accepted by the settings form takes only `http` or `https`, an optional trailing slash, and a host with optional port. GitLab installed under a path prefix (for example `https://example.com/gitlab`) is not supported by this provider.

## GitLab compatibility

The provider targets **GitLab >= 16.3**. It uses the older GraphQL connection arguments and filters the returned rows locally for review state and author/reviewer exclusions, rather than requiring the `reviewStates` or negated-argument filters added in later versions. It does not select fields that were added after GitLab 16.3. The same baseline works on newer GitLab versions.

On GitLab 16.3 this means a few summary details are not available from the API: unresolved-discussion count is reported as `0`, a closed merge request has no closed timestamp, and merge-method choices do not pre-detect a project-level squash override. Reviewer actions use GitLab's own validation. HTTPS certificate verification is never disabled by the plugin; for an internal CA, configure the CA at the OS or `glab` level.

## Security

- Tokens stay with the `glab` CLI's credential store on the Host and are not sent to the browser.
- The plugin never accepts a token through its settings page.
- The Host runs `glab` with a scrubbed environment and ignores checkout-local remotes, so a repository cannot redirect its API calls to another host.
- HTTP is available for explicitly configured internal hosts. Use HTTPS with a trusted certificate when the server exposes it.

## Development

```sh
npm ci --ignore-scripts
npm run build
npm run typecheck
npm test
```

The repository commits the runtime build in `lib/` and the browser settings module in `client.js`, so the plugin can be installed directly from a checkout or GitHub repository. `src/` is the source of truth; run `npm run build` after changing it.

## Credits and license

MIT. The provider is derived from DeepSeek's `@deepseek-ai/dsh-forge-gitlab` 0.3.0-rc.3 and keeps its MIT license. See [NOTICE.md](NOTICE.md) for attribution and the changes made in this fork.
