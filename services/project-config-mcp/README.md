# DSH Studio · 研发资产与项目配置服务

本机启动后访问 /。左侧导航统一管理项目、研发资产、发布历史与系统连接。MCP 路径保持不变。运行时只需要 Node.js 标准库。服务器数据位于 DATA_DIR/studio，草稿中的 ZIP 独立保存在 archives，发布清单和按内容寻址的文件保存在 objects。服务器历史版本不自动清理。

| 接口 | 作用 | 认证 |
|---|---|---|
| GET /api/v1/assets | 当前草稿及已发布版本号 | ADMIN_TOKEN |
| POST /api/v1/assets | 使用 revision、assets 保存完整草稿，冲突返回 409 | ADMIN_TOKEN |
| POST /api/v1/validate | 校验资产引用、步骤、ZIP 和路径 | ADMIN_TOKEN |
| GET /api/v1/sample | 示例配置 | ADMIN_TOKEN |
| POST /api/v1/publish | 按 revision 发布已保存草稿 | ADMIN_TOKEN |
| GET /api/v1/releases | 已发布版本历史 | ADMIN_TOKEN |
| GET /api/v1/manifest | 当前 revision、sha、size | MCP_TOKEN，未设时回退到 ADMIN_TOKEN |
| GET /api/v1/objects/{sha} | 获取清单或技能文件的原始字节 | 同上 |

仅使用受信任的管理端发布指令。密钥配置时使用 Authorization Bearer 方式。未设置管理密钥时管理端开放，仅用于本机。管理请求最大 64 MiB，单个 ZIP 最大 16 MiB，一个 ZIP 最多 2048 项，压缩方法支持 stored 和 deflate。单文件解压不超过 16 MiB，单包总计不超过 64 MiB，入口不超过 450000 字节。ZIP 必须在根或单个顶层目录中包含一个 SKILL.md，不支持加密包。发布端不运行脚本。

## 项目配置与 MCP

独立运行的零构建项目配置管理前后端与 Streamable-HTTP MCP 服务。用来把项目技术栈、目录结构、编码规范、禁改路径、标准命令（build/lint/test/logs）和阶段指引**托管在代码仓外部**，配合 [software-workflow](../../plugins/software-workflow) 与 [dsh-remote](../../plugins/dsh-remote) 实现“任意仓库只写配置即可接管研发流程”。

## 特点

- **零构建 & 零运行时依赖**：纯 Node.js（`>= 22`）标准库后端 + 原生 HTML/CSS/ES Module 前端，无需编译原生模块，无需前端打包工具。
- **原子 JSON 持久化**：数据落盘于 `DATA_DIR/projects.json`，通过临时文件 + `rename` 原子替换与 `revision` 乐观锁防止并发写坏。
- **本地与 SSH 远端同构匹配**：支持按 `projectId`、`(sshHost + remotePath)`、`remotePath`、`localPath`（兼容 Windows / POSIX / SFTP `/D:/` 路径）及 `repoNames` 自动识别当前项目，并内置浏览器端「路径匹配测试器」。
- **标准 Streamable-HTTP `/mcp` 接口**：暴露只读的 `resolve_project`、`list_projects`、`get_project_doc` 工具与 `project://` 资源。

## 快速启动

```sh
cd services/project-config-mcp
node ./server.js
```

默认监听 `0.0.0.0:3900`，覆盖所有 IPv4 网卡。其他机器连接时，将下方地址中的 `127.0.0.1` 换成服务器的局域网 IP。共享前请设置不同的 `ADMIN_TOKEN` 和 `MCP_TOKEN`，并限制可访问该端口的来源。

本机访问地址与数据位置如下。

- **管理控制台**：`http://127.0.0.1:3900/`
- **MCP 端点**：`http://127.0.0.1:3900/mcp`
- **数据文件**：`services/project-config-mcp/data/projects.json`

### 启动参数与环境变量

| 环境变量 | CLI 参数 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `HOST` | `--host` | `0.0.0.0` | 监听所有 IPv4 网卡。仅限本机时设置为 `127.0.0.1`，命令行参数优先于环境变量 |
| `PORT` | `--port` | `3900` | 监听端口 |
| `DATA_DIR` | `--data-dir` | `./data` | `projects.json` 存放目录 |
| `ADMIN_TOKEN` | `--admin-token` | 空 | 设置后 `/api/*`（`/api/health` 除外）要求 `Authorization: Bearer <token>` |
| `MCP_TOKEN` | `--mcp-token` | 空 | 设置后 `/mcp` 要求 `Authorization: Bearer <token>` |

## 在 DSH 中接入

推荐在 DSH Studio 插件设置中启用资产中心，填写服务器信息并保存。若只需通过 YAML 配置项目 MCP，可在 DSH profile 的 `cordis.patch.yml` 中，为 `wk4lt-software-workflow` 添加共享 MCP 配置（系统设置中的「复制 DSH 配置」按钮可直接生成该片段）：

```yaml
- id: wk4lt-software-workflow
  config:
    mcp:
      - serverName: project-config
        transport: streamable-http
        url: http://127.0.0.1:3900/mcp
        # 若服务端设置了 MCP_TOKEN：
        # headers:
        #   Authorization: "Bearer ${PROJECT_CONFIG_MCP_TOKEN}"
        tools:
          - mcp__project-config__resolve_project
          - mcp__project-config__list_projects
          - mcp__project-config__get_project_doc
```

保存后重启 DSH，新建对话并选择 **DSH Studio MCP** 预设，即可使用下方项目工具。

## MCP 接口概览

- `resolve_project({ workspace?, sshHost?, remotePath?, repoName?, stage?, projectId? })`：按当前工作区匹配项目并返回结构画像、对应 `stage` 过滤后的命令列表、阶段指引和参考文档摘要。
- `list_projects({ query? })`：列出所有已登记项目摘要，方便在路径未自动命中或存在歧义时二次定位。
- `get_project_doc({ projectId, slug })`：按需拉取指定项目的扩展 Markdown 参考文档全文。

## 测试

```sh
cd services/project-config-mcp
pnpm install
pnpm test
```
