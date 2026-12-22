# DSH Studio 项目服务 1.3.0-alpha.4

配合 [DSH Studio 插件](../../plugins/software-workflow/README.md) 使用。旧项目 MCP 接口已移除，升级前请备份数据并阅读下面的迁移步骤。

使用 Node.js 24，源码部署先在本目录执行 `npm ci --omit=dev --ignore-scripts` 安装 YAML 解析器。离线服务 ZIP 已包含该依赖。执行 `node server.js` 启动。默认监听 `0.0.0.0:3900`。可以使用 HOST、PORT、DATA_DIR、ADMIN_TOKEN、READ_TOKEN，或命令行参数 --host、--port、--data-dir、--admin-token、--read-token。

默认未配置访问密钥，共用环境请先设置两把不同的密钥。管理密钥可编辑所有草稿，读取密钥可读取所有项目的发布内容。项目划分是数据组织边界，未实现按成员授权。READ_TOKEN 留空时先兼容 MCP_TOKEN，再回退到 ADMIN_TOKEN。服务使用 HTTP，请在可信网络内使用，跨网络部署建议在前面配置 HTTPS。

## 创建与发布

打开[本机管理台](http://127.0.0.1:3900/)，填写项目名称。简介仅用于识别。可以在空项目中导入 [gateway-demo.json](../../examples/gateway-demo.json) 或拖入 [Skill 示例包](../../examples/cpp-code-review.zip)。确认草稿后点击「发布版本」。[查看项目概览](../../docs/studio/project.png)。

## 项目 MCP

与插件 1.3.0-alpha.8 配套。已有 HTTP v2 服务先停止并备份整个数据目录。解压到新目录时，通过 `DATA_DIR` 或 `--data-dir` 指向原数据目录，确保只有一个实例写入。既有项目无需迁移。新功能需要重新发布并在客户端选择新版本。

1. 项目 A 的「MCP」新增服务，例如逻辑名 `code`、地址 `https://a.example.org/mcp`。项目 B 可用相同的逻辑名和不同的地址。只支持 Streamable HTTP，不下发启动命令或认证头。请勿在地址、说明或技能中放密钥。逻辑名以小写字母开头，最多 32 个字符，可含小写字母、数字、短横线、下划线。
2. 在 Agent 编辑页勾选「连接 MCP 服务」。或者直接在 Skill 的 SKILL.md 文件头声明依赖，再将该文件放在 ZIP 根目录上传。两者可同时使用。示例见 [find-code](../../examples/find-code/SKILL.md)。
3. 发布版本。缺失的技能依赖可以暂存草稿，发布时会报错。跨项目复制 Agent 按逻辑名匹配目标服务，直接引用的服务需先在目标项目创建。复制 Skill 只保留逻辑名。版本对比、恢复、回滚会处理该版本的服务地址和关联。地址随发布清单分发，令牌由 DSH 主机单独配置。
4. 在 DSH 中选择该项目及其专家或技能，确认服务地址。勾选 Skill 时就会解析依赖，Skill 正文仍按需读取。普通 DSH 文件系统 Skill 单独使用时不会触发 Studio 挂载。

```yaml
---
name: find-code
description: 在当前项目的代码索引中定位符号和文件。
metadata:
  mcp: [code]
---
```

### 后台连接测试

1. 保留原来的管理密钥、读取密钥和数据目录。若未设置管理密钥，请先设置不同的 `ADMIN_TOKEN` 与 `READ_TOKEN`，重启后台，用管理密钥登录网页，并在 DSH 插件设置中填写读取密钥。未启用管理鉴权时，后台不会代发 MCP 请求。
2. 在「MCP」填写完整的 Streamable HTTP 地址，点击「测试连接并查看工具」。第一次测试新地址时，核对协议、主机、端口和路径后点击「允许并测试」。无需预先保存草稿、修改环境变量或重启服务。取消时不会访问目标。
3. 「系统设置 → MCP 测试地址」可以添加和撤销授权。该列表由所有项目共用，独立保存在 `DATA_DIR/mcp-probes.json`，备份时请一并保留。授权不会随项目导入、发布或回滚而改变。旧版 `STUDIO_MCP_PROBE_URLS` 中的地址继续有效，在网页中只读。

测试由 Studio 服务器发出，浏览器只请求同源管理接口。请确保服务器能访问目标地址，注意 `127.0.0.1` 指 Studio 服务器自身。后台只访问管理员明确允许的完整地址，不跟随重定向，不发送 Studio 密钥或 DSH 凭据。测试完成 MCP 初始化和工具目录查询，尝试释放测试会话，不调用业务工具。整个发现流程超时为 10 秒。

- 连接被拒绝时，检查目标监听地址和端口。超时或网络不可达时，检查 Studio 服务器到 MCP 的路由和防火墙。
- HTTP 401 或 403 表示服务需要认证或访问受限，可在 DSH 本机配置令牌并验证实际连接。HTTP 404 请核对完整路径。
- 协议错误时，请确认目标支持 Streamable HTTP，返回有效的 MCP JSON 或 SSE 数据，并参考错误中显示的失败阶段。

测试权限与 DSH 插件连接互相独立。撤销授权不影响现有 DSH 会话。测试失败也不会阻止保存合法的服务地址和发布项目。

## 版本管理

在项目的「版本管理」中查看历史内容，可任选两个版本对比项目资料、资产正文、关联项、步骤以及技能包内的文件和摘要。版本号自动递增，删除后不复用。

| 操作 | 对草稿和发布内容的影响 |
| --- | --- |
| 编辑 | 当前及历史版本均可修改名称和发布说明。管理备注不下发给插件。版本号、发布时间和已发布资产保持不变。 |
| 恢复到草稿 | 用指定版本的项目名称、简介和全部资产覆盖草稿，增加草稿修订号。未发布的修改将丢失，可提前导出。当前版本不变。 |
| 回滚 | 例如在 v3 回滚到 v1，将 v1 的内容作为 v4 发布。保留原草稿和历史版本。 |
| 删除 | 只能删除历史版本。确认后无法再从后台查看、恢复或回滚该版本。 |

插件会话固定在选定的版本，重新选择项目才读取最新发布。删除记录会清理没有其他版本引用的后台原始 ZIP。已分发的目录、正文和附件继续保留在 `objects/`，持有摘要且有读取权限的旧会话仍能按需读取。删除记录不能用于撤销已分发内容。

## 数据和升级

数据按项目保存在 `DATA_DIR/projects-v2/` 的文件系统中，无需数据库。`draft.json` 是当前草稿，`latest.json` 是插件读取的发布清单，`vN.json` 保存每个版本的清单和管理信息。正文和附件按 SHA-256 去重。新版在 `archives/` 单独保存原始 ZIP 供恢复。旧版仅留拆包文件，恢复时按原路径和字节重建 ZIP，压缩字节和时间戳可能不同。单个根目录 SKILL.md 可作为纯文本恢复。

从 1.3.0-alpha.1 升级时先备份数据目录，在原 DATA_DIR 上启动新服务即可，无需执行旧版迁移。新发布的技能目录包含至多 32 KiB 的 YAML 头，供插件解析名称、描述和调用限制。请勿在技能包中放入密钥。已有发布内容不会自动重写。

内置示例可在导入对话框下载，项目创建后默认无资产。发布只影响当前项目。编辑保存需携带最新草稿修订号，冲突返回 409。复制会递归复制引用的专家、资料和技能，为每个副本生成新 ID，并关闭复制资料的默认加载。

仅从旧的 projects.json 或 studio/draft.json 布局迁移时，请先停止旧服务并备份整个数据目录。在本目录执行 `node migrate.js 旧数据目录`，再用同一个目录作为 DATA_DIR 启动。导入器只读旧 projects.json 和 studio/draft.json 及其 ZIP 存档，不导入旧的路径匹配、发布历史或会话状态。旧项目说明、命令、文档等转成待检查的 Context，默认不注入。原全局草稿单独放入「旧版资产 · 待分配」。同名项目跳过并报告。请核对资料中的路径和敏感信息，按需从其他项目复制后逐个发布。编辑时不要同时运行多个服务实例写同一目录。

## HTTP 接口

| 方法与地址 | 用途 |
| --- | --- |
| GET /api/health | 服务版本和鉴权开关 |
| GET /api/v2/projects | 已发布项目列表 |
| GET /api/v2/projects/{id}/manifest | 当前版本和目录的 SHA-256 与大小 |
| GET /api/v2/projects/{id}/objects/{sha} | 目录、资产正文或 Skill 文件 |
| GET 或 POST /api/admin/projects | 列举草稿或新建项目 |
| GET 或 POST /api/admin/projects/{id} | 读取草稿或更新名称及简介 |
| POST /api/admin/projects/{id}/assets | 替换当前项目的草稿资产 |
| GET /api/admin/mcp-probes | 列出允许测试的地址和环境变量管理标记 |
| POST /api/admin/mcp-probes | 传入 `url` 和 `action`（`allow` 或 `revoke`）即时更新授权 |
| POST /api/admin/projects/{id}/probe | 传入 `url`，未授权时返回 `needsApproval` 和规范地址，授权后由后台查询工具目录 |
| POST /api/admin/projects/{id}/copy | 复制其他草稿中的资产与依赖 |
| POST /api/admin/projects/{id}/publish | 发布当前项目 |
| GET /api/admin/projects/{id}/releases | 列举发布记录 |
| GET /api/admin/projects/{id}/releases/{版本号} | 查看历史资产和包内文件摘要 |
| POST /api/admin/projects/{id}/annotate | 修改版本名称及发布说明 |
| POST /api/admin/projects/{id}/restore | 恢复到草稿 |
| POST /api/admin/projects/{id}/rollback | 将历史版本重新发布为新版本 |
| POST /api/admin/projects/{id}/delete | 删除历史发布记录 |

版本操作提交 `revision`（草稿修订号）、`published`（当前发布号）、`target`（目标发布号）、`edit`（目标备注修订号，旧记录取 0）。数据过期时返回 409，刷新后重新核对。发布与回滚可选填 `label`（120 字以内）及 `notes`（4000 字以内），编辑时提交两者的完整值。

管理台读取当前项目完整草稿供编辑，DSH 插件只通过 v2 读取发布对象。旧 /mcp、路径匹配和全局同步接口已移除，请配套升级。旧目录名称保留以兼容启动脚本。
