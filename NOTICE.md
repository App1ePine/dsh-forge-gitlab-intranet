# Notice

This project is a fork of `@deepseek-ai/dsh-forge-gitlab` 0.3.0-rc.3, part of
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), licensed under the MIT License.
The original copyright and license text are retained in [LICENSE](LICENSE).

Changes in this fork:

- Removed the implicit `gitlab.com` host default and made the host list empty unless configured.
- Made the HTTP/HTTPS protocol configurable per host, including generated links and Host-side `glab` calls.
- Added a DSH Plugins page configuration form for hosts and protocols.
- Added GraphQL compatibility with GitLab 16.3 and newer by using the 16.3 schema baseline and local filtering.
- Packaged the provider as an installable DSH bundle with reproducible build and tests.
