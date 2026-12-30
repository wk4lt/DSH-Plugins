# DSH Plugins

用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的插件。

| 插件 / 服务 | 功能 |
| --- | --- |
| [DSH Studio 插件](plugins/software-workflow) | 按会话选择 Workflow、Agent、Skill、Context 和 MCP，使用原生待办和 `/` 技能菜单。 |
| [远程工作区](plugins/dsh-remote) | 映射本地与 SSH 目录，支持后台全量上传、下载、取消及进度恢复。 |
| [DSH Studio 后台](services/project-config-mcp) | 管理项目资产和 MCP 服务，导入 Skill 文件夹或 ZIP，训练 Agent 和 Skill，审核变更、发布和回滚。 |

## 插件下载与安装

两个客户端插件统一使用 npm 格式的 `.tgz`，适配 DSH `0.2.2-rc.5`。按需安装，无需解压。Studio 后台使用单独的 ZIP 部署。

| 插件 | 版本 | 安装包 |
| --- | --- | --- |
| Remote | 0.1.20 | [wk4lt-dsh-remote-0.1.20.tgz](https://github.com/wk4lt/DSH-Plugins/raw/refs/heads/main/downloads/wk4lt-dsh-remote-0.1.20.tgz) |
| DSH Studio | 1.3.0-alpha.11 | [wk4lt-dsh-software-workflow-1.3.0-alpha.11.tgz](https://github.com/wk4lt/DSH-Plugins/raw/refs/heads/main/downloads/wk4lt-dsh-software-workflow-1.3.0-alpha.11.tgz) |

**后台离线包**　[DSH-Studio-Server-1.3.0-alpha.9.zip](https://github.com/wk4lt/DSH-Plugins/raw/refs/heads/main/downloads/DSH-Studio-Server-1.3.0-alpha.9.zip) · [升级与配对指南](services/升级与使用.md)

以下步骤仅用于安装上表的两个客户端插件。

1. 下载后放在运行 DSH 的电脑上，保留原文件和路径。更新第三方插件时，先在对应的 DSH 配置中卸载旧版。首次安装跳过卸载。
2. 打开「插件 → 添加插件」，在「包名或地址」粘贴一个安装包的绝对路径，不加引号。使用内网时在「安装源」选择可用的公司 npm 镜像。安装仍需解析依赖。
3. 点击「安装 → 立即启用」。需要两个插件时建议先装 Remote，再装 Studio。若界面提示重启，请重启 DSH 并在「已安装插件」核对版本。

假设两个包保存在 Windows 的 `D:\DSH-Plugins`，每次填入下面一行。

```text
D:\DSH-Plugins\wk4lt-dsh-remote-0.1.20.tgz
D:\DSH-Plugins\wk4lt-dsh-software-workflow-1.3.0-alpha.11.tgz
```

DSH Web 读取服务端文件系统。浏览器与服务端分开部署时，先把文件放到服务端，再填写服务端绝对路径。

## 一键打包

准备完整仓库及 Node.js 24（含 npm）。Windows 双击仓库根目录的 [Pack-Plugins.cmd](Pack-Plugins.cmd)，成功后自动打开 `dist` 文件夹。脚本使用本地源码，不需要先运行 `npm install`，也不会上传文件或修改 DSH 配置。

在 Windows、Linux 或 macOS 上都可以从仓库根目录运行以下命令。第一行打包两个插件，后两行分别只打包一个。

```sh
node scripts/pack-plugins.mjs
node scripts/pack-plugins.mjs dsh-remote
node scripts/pack-plugins.mjs software-workflow
```

输出文件名取自各插件的 `package.json`。重复打包会替换 `dist` 下同名文件，保留其他版本。发布新版时先更新版本号，验收后将对应文件放进 `downloads/` 并更新上面的链接。安装时建议从固定目录引用，避免清理构建输出影响后续重装。

手工打包可以进入 `plugins/dsh-remote` 或 `plugins/software-workflow`，分别运行 `npm pack --ignore-scripts`。每个包都应包含 `package/package.json`、`package/cordis.patch.yml` 和该插件的运行文件。不要把整个 `plugins` 目录压成一个包，也不要把 ZIP 改名为 TGZ。

## DSH Studio 插件 1.3.0-alpha.11

在「设置 → DSH Studio → 训练节点」选择专用 Remote 机器，使用项目的一次性配对码启动。配套版本为 Studio 后台 `1.3.0-alpha.9`、Remote `0.1.20` 和 DSH `0.2.2-rc.5`。Windows 端无需安装 Python 或 GEPA。重启 DSH 后需手动启动节点。

在 Skill 列表、搜索结果和「已选」中，鼠标停留约 350 毫秒或用键盘聚焦技能，即可预览 `SKILL.md` 的 `description`。移开鼠标或按 Esc 收起。预览使用项目目录中的描述，无需勾选技能或下载正文。

新会话和会话顶栏固定显示「DSH Studio」，入口沿用原生 Preset 样式。打开后按分类浏览，或按名称、目录、类型跨分类搜索。「已选」列出当前会话选择和自动挂载的依赖。

项目修改先保存为草稿，发布后才对插件可见。

技能沿用 `SKILL.md` 中的名称，例如 `/executing-plans`。后台「版本管理」可编辑版本名称和发布说明、比较任意两个版本、恢复到草稿、回滚和删除历史版本。详见[版本管理与存储](services/project-config-mcp/README.md#版本管理)。

## DSH Studio 后台 1.3.0-alpha.9

在项目的「训练中心」创建训练任务，跟踪 DSH 命令、工具输出和重试，审核正文差异及留出集结果。

- **Agent 训练**优化指定专家的 Markdown 指令。
- **Skill 训练**固定执行 Agent，只优化 `SKILL.md` 正文，保留文件头和附件。支持纯文本、文件夹及 ZIP 形式的 Skill。
- **发布**由管理员确认。训练结果不会自动发布。确认前请检查整个项目草稿，避免一并发布无关改动。

训练时由服务器运行 GEPA 和调度验收，客户端通过 Remote 在隔离开发机执行任务。需准备专用的低权限开发环境和独立验收环境。日常资产管理无需配置训练环境。

[升级与使用](services/升级与使用.md) · [服务器训练组件和示例](services/training-worker/README.md) · [后台源码](services/project-config-mcp)

### 资产与 MCP

在「Skill → 上传文件夹」选择直接包含 `SKILL.md` 的目录，核对文件树后将草稿保存到服务器。同名更新保留 Agent 引用。[文件夹上传说明](services/project-config-mcp/README.md#上传-skill-文件夹)

管理员可以在网页首次测试 MCP 时确认地址，或在「系统设置 → MCP 测试地址」管理授权。详见[后台连接测试](services/project-config-mcp/README.md#后台连接测试)。

在项目的「MCP」页保存 Streamable HTTP 地址，给 Agent 勾选服务，或给 Skill 声明 `metadata.mcp: [code]`。不同项目可使用同一个逻辑名 `code`，分别指向各自的索引。由 DSH 在会话内连接，无需手改全局 MCP 配置。首次使用项目 MCP 需要 Studio 插件 alpha.8 或更高版本及配套后台。详见[配置示例](services/project-config-mcp/README.md#项目-mcp)。

选择 Workflow 后，发送普通消息即可在对话下方看到原生待办。当前 Agent 按步骤执行，通过 `todo_write` 更新进度。勾选或取消 Skill 后，输入框的 `/` 菜单会按会话刷新。已有 HTTP v2 项目无需重新导入。

本版不会恢复旧版的多专家子会话。仍需旧版审批、重试或继续旧流程的工作区请保留 [alpha.1 插件](https://github.com/wk4lt/DSH-Plugins/tree/72e882e7a2d09034ed360195af328771b9e66b07/plugins/software-workflow) 和原配置。

> **从 1.2 升级时请同时更新插件和服务。** 新版使用 HTTP v2 接口，已移除旧项目 MCP 预设、全局资产同步和路径匹配。目录名 `project-config-mcp` 保留，方便沿用启动脚本。已有数据请先阅读下方迁移步骤。

### 启动后台

**离线包升级**　停服并备份整个数据目录。解压到新目录，保持 `project-config-mcp` 和 `training-worker` 平级。沿用原来的监听地址、读取密钥和数据目录，已有管理员无需重置。离线包已包含 YAML 依赖和 GEPA wheel。以下命令从解压目录运行，请替换原数据目录的实际路径。

```sh
node project-config-mcp/server.js --data-dir /srv/studio/data
```

**源码启动**　在仓库根目录执行以下命令。Windows 也可以双击 [Start-Studio.cmd](Start-Studio.cmd)。需要训练时请另行[准备 GEPA 依赖](services/training-worker/README.md#从源码准备训练环境)。

```sh
npm ci --prefix services/project-config-mcp --omit=dev --ignore-scripts
node services/project-config-mcp/server.js
```

打开 [本机管理台](http://127.0.0.1:3900/)，使用 `admin` 登录。若是源码首次安装，请在启动前执行 `node services/project-config-mcp/server.js --reset-admin`，保存控制台生成的密码。已有管理员账号时无需重置。私有初始化包可直接使用随包交付的账号信息。详见[管理员登录](services/project-config-mcp/README.md#管理员登录)。

默认监听 `0.0.0.0:3900`。仅在本机体验时可加 `--host 127.0.0.1`。多人部署请使用 HTTPS 和独立的 `READ_TOKEN`。插件只填读取密钥。未设置任何读取凭据时，已发布资产仍可匿名读取。旧 `ADMIN_TOKEN` 不再提供管理权限，仅作为兼容读取密钥的最后回退项。

### 配置 Studio 插件

按[插件下载与安装](#插件下载与安装)安装客户端。在「设置 → DSH Studio」启用插件，填写服务根地址和读取密钥，测试并保存。本机可填 `http://127.0.0.1:3900`，其他电脑请填写服务器实际 IP 或域名，无需追加 `/mcp`。Windows Desktop 的安装与更新命令见[插件安装说明](plugins/software-workflow/README.md#安装)。

### 第一次使用

1. 在后台创建项目。名称必填，简介只用于识别项目。无需填写用户本地目录或 SSH 路径。
2. 在空项目的「项目概览 → 导入资产」选择 [gateway-demo.json](examples/gateway-demo.json)，确认后点击「发布版本」。导入会替换当前项目的全部草稿资产。单独上传 Skill 时，可选择文件夹，也可在 Skill 页面拖入 [cpp-code-review.zip](examples/cpp-code-review.zip)，可预览 Markdown、脚本和模板。
3. 在 DSH 会话打开 Studio 菜单并选择项目。Workflow 和 Agent 各可选一项，Skill、Context 和 MCP 可以多选，也可单独选择任意一类。选专家前请使用尚未发送消息的标准或 PTC 会话。新对话可以记住工作区的项目，各对话独立绑定版本与选择。
4. 选择示例中的「C++ 开发专家」，勾选「开发者模式 · 查看上下文拼接」。发送前看「注入预览」，发送后在会话顶栏的「DSH Studio」菜单查看「最近回调」。在「轨迹 → 初始系统提示词」查看专家原文，在「上下文」查看项目资料和原生 `<available_skills>` 技能目录。DSH 通过 `skill` 按需加载技能正文。

5. 验证技能菜单时，选中已发布的 C++ 审查技能，点击「完成」，在输入框中键入 `/cpp-co` 并选择 `cpp-code-review`。以面板「已挂载技能」显示的命令为准。设有 `user-invocable: false` 的技能仅可按其配置使用，不出现在菜单中。
6. 验证工作流时，选中一条 Workflow，展开「流程」查看步骤与确认点，再发送任务。下一条普通消息会恢复未完成的清单。工作流沿用当前角色和工具，确认点依靠模型遵循指令。详见[工作流运行说明](plugins/software-workflow/README.md#如何运行工作流)。

[项目概览截图](docs/studio/project.png) · [插件与缓存说明](plugins/software-workflow/README.md) · [服务接口与配置](services/project-config-mcp/README.md) · [测试和验证范围](docs/studio/TESTING.md)

### 迁移旧数据

停止旧服务并备份整个数据目录。在仓库根目录执行以下命令，把两处示例路径换成同一个旧数据目录。使用仓库默认数据目录时，可以直接运行 `node services/project-config-mcp/migrate.js`，然后按上面的命令启动后台。

```sh
node services/project-config-mcp/migrate.js /path/to/old-data
node services/project-config-mcp/server.js --data-dir /path/to/old-data
```

迁移工具保留原文件，只导入草稿，同名项目跳过。原全局资产会放入「旧版资产 · 待分配」，可从目标项目复制所需内容及其依赖。请检查资料中的路径和敏感信息，再按项目分别发布。原插件连接信息默认处于关闭状态，升级后需重新启用并保存。

## dsh-remote 0.1.20

[下载并安装 Remote TGZ](#插件下载与安装) · [Windows 安装与升级说明](plugins/dsh-remote/README.md#安装)

服务器列表和编辑弹窗现在会显示 SSH 测试失败的具体原因。修改配置后，旧请求的结果不会覆盖新测试。在 better-sidebar 的远程工作区右键点击文件或目录，菜单会紧贴选中行，底部空间不足时向上展开。

Remote 直接加载随包的 ssh2，并通过配置的 npm 镜像安装 `asn1` 和 `bcrypt-pbkdf`，修复旧链接可能导致的启动失败。从旧版升级无需删除整个 profile 的锁文件。

适配 **DSH 0.2.2-rc.5**。全量下载和侧栏目录下载遇到符号链接、命名管道等特殊文件时会跳过这些条目，继续下载普通文件，完成后显示跳过数量。被跳过的条目不会覆盖本地同名文件。上传规则保持不变。

从「添加工作区 → 远程」选择已保存的目录映射，新会话直接使用真实本地镜像目录。旧会话保持原路径。可从会话顶部的主机菜单发起全量传输。**同名文件直接覆盖，目标端独有文件保留。** 远端支持 Python 3.7+ 和所需标准库时使用 Tar + gzip 流，否则回退到 SFTP。可以关闭面板后重新查看进度，连接异常时先查询任务结果，避免重复覆盖。

- [Windows 桌面安装、升级、配置和排错](plugins/dsh-remote/README.md)
- [测试范围、性能数据和代码入口](plugins/dsh-remote/TESTING.md)
