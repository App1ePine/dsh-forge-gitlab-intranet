# Changelog

## 0.1.1 - 2026-12-18

- Bundle all Host runtime dependencies into `lib/index.js` with esbuild, so the packed plugin has no runtime dependencies and can be installed with pnpm without registry access.
- Document how to create and install an offline package.

## 0.1.0 - 2026-12-18

- Initial standalone GitHub release based on `@deepseek-ai/dsh-forge-gitlab` 0.3.0-rc.3.
- Add per-host HTTP/HTTPS selection for generated links and Host-side `glab` API calls.
- Add a Plugins page configuration form for GitLab hosts and protocols; hosts are empty by default.
- Target GitLab 16.3 and newer with a version-neutral GraphQL query baseline and local list filtering.
- Add repository CI, unit tests, and attribution notice.
