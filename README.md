# DSH Plugins

用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的插件。

| 插件 / 服务 | 功能 |
| --- | --- |
| [DSH Studio 插件](plugins/software-workflow) | 在会话中选择 Agent、Context、Skill 和 Workflow，按版本缓存研发资产，支持独立的项目 MCP 预设。 |
| [远程工作区](plugins/dsh-remote) | 将已有本地工作区绑定到 SSH 服务器目录，复用同步、远程执行和日志读取。 |
| [DSH Studio 后台](services/project-config-mcp) | 在同一页面管理项目配置与研发资产，预览 Skill ZIP、发布版本，并通过 MCP 提供项目查询。 |


## DSH Studio 1.2.0-alpha.2

建议使用 Node.js 24。Windows 可双击 `Start-Studio.cmd`。也可以在仓库根目录运行以下命令。

```sh
node services/project-config-mcp/server.js
```

服务默认监听 `0.0.0.0:3900`，局域网客户端请填写服务器的实际 IPv4 地址。管理后台与 MCP 默认均未启用鉴权，开放访问前请分别配置 `ADMIN_TOKEN` 和 `MCP_TOKEN`。仅在本机使用时，启动命令可加 `--host 127.0.0.1`。

在本机打开 [DSH Studio](http://127.0.0.1:3900/)，确认草稿后点击「发布版本」。已有数据请先备份完整的 `DATA_DIR`，不要让多个服务同时写入同一目录。

在仓库根目录使用 DSH 0.2.2-rc.1 的 Web 配置安装源码插件。

```sh
dsh plugin --profile web add file:./plugins/software-workflow
```

Desktop 请使用桌面应用配套的插件管理方式。普通 npm 版 CLI 不允许操作 `desktop` 配置。

在 DSH 设置里启用 DSH Studio，填写服务器地址、端口和读取密钥，保存后同步资产。使用项目工具时请重启 DSH，在新对话中选择 **DSH Studio MCP** 预设。详见[插件说明](plugins/software-workflow/README.md)和 [Windows MCP 联调步骤](tools/check-dsh/README.md)。
