# dsh-forge-gitlab-intranet

[English](README.md) | 简体中文

这是一个面向内网自建 GitLab 的 DeepSeek Harness（DSH）变更请求 Provider，基于 [`@deepseek-ai/dsh-forge-gitlab`](https://github.com/deepseek-ai/deepseek-harness/tree/main/packages/experimental/forge-gitlab) 0.3.0-rc.3 分支修改。

主要变化：

- 不再内置任何 GitLab 默认域名。可在 DSH 插件页动态添加/移除主机，并按主机选择 HTTP 或 HTTPS。
- 评审页、文件链接、头像、上传资源、任务链接和 Host 侧 `glab` API 调用都使用配置的主机与协议。
- 读取路径以 **GitLab 16.3 及以上**所支持的 GraphQL 字段和参数为基线，不要求较新版本才加入的筛选参数或可空字段。
- GitLab 凭据仍仅由宿主机的 `glab` 管理，插件不收集也不保存 Token。

## 环境要求

- DSH `^0.3.0-rc.3`（声明在 `engines.dsh`）。
- GitLab **16.3 及以上**。
- DSH 宿主机安装并登录 `glab`。`glab` 1.122 及以上可自动发现已登录主机并读取协议；较旧版本仍可使用显式配置的主机。

## 安装

1. 打开 DSH 的 **插件** 页面。
2. 点击 **添加插件**，填写本仓库 URL、本地目录或打包后的 tarball。
3. 若未自动启用，在插件列表中启用 **dsh-forge-gitlab-intranet**。
4. 进入该插件行的配置页，添加每个 GitLab 主机（如 `gitlab.example.com`、`gitlab.internal.example:8080`），也可以直接粘贴完整 URL（如 `http://gitlab.internal.example:8080`）。每个主机的协议可选择 `自动`、`HTTP` 或 `HTTPS`，点击保存即可。

### 离线安装

发布用 tarball 是自包含的：Host 运行时依赖全部打包进 `lib/index.js`，插件本身不声明运行时 npm 依赖。在能构建的机器上从 checkout 执行 `npm pack`，只把生成的 `dsh-forge-gitlab-intranet-<version>.tgz` 带到隔离网络。不要把源码目录直接打成普通压缩包：普通归档中的 `node_modules` 不会被 pnpm 当作已解析的依赖，安装时仍会联网访问 registry。

在隔离网络的 DSH 中打开 **插件 > 添加插件**，选择该 `.tgz` 文件，启用插件，再按上面的说明在插件页配置 GitLab 主机即可。安装过程不需要访问 npm registry 或其他外网资源。

本插件通过 bundle 补丁替换 DSH 内置的 `forge-gitlab`。DSH 升级或重启后 profile 中的 bundle 顺序可能改变；若插件页同时出现两个 GitLab Provider，或日志提示 `a provider for "gitlab" is already registered`，只需在插件页关闭一次内置的 **GitLab 变更请求**。该覆盖保存在 profile 中，之后重启仍有效。内置 Provider 的主机配置页不适用于本插件，请使用本插件自己的配置页。

在宿主机上用 `glab` 登录每个实际使用的主机：

```sh
glab auth login --hostname gitlab.internal.example --api-protocol http
# 或
glab auth login --hostname gitlab.internal.example --api-protocol https
```

Token 需要 `api` 和 `write_repository` 权限。对仅提供 HTTP 的内网 GitLab，同时让 `glab` 本身也使用 HTTP：

```sh
glab config set api_protocol http --host gitlab.internal.example
```

部分 `glab` 版本会把裸主机名 `gitlab.com` 当作公网 SaaS，忽略 `api_protocol` 而使用 HTTPS。如果通过该别名访问内网 HTTP GitLab，需要仍以 `gitlab.com` 为主机名，并在 `api_host` 中带上端口：

```sh
glab config set api_host gitlab.com:80 --host gitlab.com
```

插件发出的 Host 侧 API 请求会按主机配置自动传递 `GLAB_API_PROTOCOL`；你在终端手动执行的 `glab` 命令仍使用该环境自己的 `glab` 配置。

## 配置

通常直接在插件页面配置即可。对应的配置字段如下：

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

- `hosts`：主机名（可带端口），不含协议前缀。默认空列表，不假设任何域名。
- `hostProtocols`：可选，将主机映射为 `http` 或 `https`，优先级高于 `glab auth status` 报告的协议。未填写时使用 `glab` 报告的协议，仍无法确定则回退 HTTPS。
- `glab` 报告为已登录的主机即使没有写在 `hosts` 中也会被服务。
- 两个字段都支持运行时更新：在插件页保存后立即生效；删除主机或清空 `hostProtocols` 时相应配置也会被移除。

配置页接受带端口的主机名或完整的 HTTP/HTTPS URL（可带末尾 `/`）。本插件不支持安装在子路径下的 GitLab（例如 `https://example.com/gitlab`）。

## GitLab 兼容性

本 Provider 面向 **GitLab >= 16.3**。它使用旧版本已支持的 GraphQL 连接参数，把评审状态、作者和评审人排除规则放在本地过滤，不依赖较新版本才加入的 `reviewStates` 或取反参数，也不查询 16.3 之后才存在的字段。相同基线在较新的 GitLab 上仍可使用。

在 GitLab 16.3 上，部分摘要信息会受限：未解决讨论数显示为 `0`、已关闭 MR 没有关闭时间、合并方式无法预先识别项目级 squash 强制设置；评审人相关操作由 GitLab 服务端校验。插件不会关闭 HTTPS 证书校验；内网 CA 请在操作系统或 `glab` 层配置。

## 安全

- Token 只保存在宿主机的 `glab` 凭据存储中，不会发送给浏览器或写入插件配置。
- 配置页不接受 Token。
- Host 调用 `glab` 时会清理环境变量并忽略当前 checkout 的 remote，避免仓库把 API 请求导向其他主机。
- 仅为显式配置的内网主机启用 HTTP；服务器支持时应使用带可信证书的 HTTPS。

## 开发

```sh
npm ci --ignore-scripts
npm run build
npm run typecheck
npm test
```

运行时构建产物提交在 `lib/`，浏览器端配置页为 `client.js`，因此可直接从 checkout 或 GitHub 仓库安装。`src/` 是类型检查源码；修改后运行 `npm run build`。

## 致谢与许可

MIT 许可。Provider 基于 DeepSeek 的 `@deepseek-ai/dsh-forge-gitlab` 0.3.0-rc.3，沿用其 MIT 许可。修改内容与来源见 [NOTICE.md](NOTICE.md)。
