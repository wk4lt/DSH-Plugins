# DSH Studio 项目服务 1.3.0-alpha.1

配合 [Workflow 插件](../../plugins/software-workflow/README.md) 使用。旧项目 MCP 接口已移除，升级前请备份数据并阅读下面的迁移步骤。

使用 Node.js 24，在本目录运行 `node server.js`。无第三方运行依赖。默认监听 `0.0.0.0:3900`。可以使用 HOST、PORT、DATA_DIR、ADMIN_TOKEN、READ_TOKEN，或命令行参数 --host、--port、--data-dir、--admin-token、--read-token。

默认未配置访问密钥，共用环境请先设置两把不同的密钥。管理密钥可编辑所有草稿，读取密钥可读取所有项目的发布内容。项目划分是数据组织边界，未实现按成员授权。READ_TOKEN 留空时先兼容 MCP_TOKEN，再回退到 ADMIN_TOKEN。服务使用 HTTP，请在可信网络内使用，跨网络部署建议在前面配置 HTTPS。

## 创建与发布

打开[本机管理台](http://127.0.0.1:3900/)，填写项目名称。简介仅用于识别。可以在空项目中导入 [gateway-demo.json](../../examples/gateway-demo.json) 或拖入 [Skill 示例包](../../examples/cpp-code-review.zip)。确认草稿后点击「发布版本」。[查看项目概览](../../docs/studio/project.png)。

## 数据和升级

项目草稿和不可变发布记录位于 DATA_DIR/projects-v2。内置示例可在导入对话框下载，项目创建后默认无资产。发布只影响当前项目。编辑保存需携带最新草稿修订号，冲突返回 409。复制会递归复制引用的专家、资料和技能，为每个副本生成新 ID，并关闭复制资料的默认加载。

请先停止旧服务并备份整个数据目录。在本目录执行 `node migrate.js 旧数据目录`，再用同一个目录作为 DATA_DIR 启动。导入器只读旧 projects.json 和 studio/draft.json 及其 ZIP 存档，不导入旧的路径匹配、发布历史或会话状态。旧项目说明、命令、文档等转成待检查的 Context，默认不注入。原全局草稿单独放入「旧版资产 · 待分配」。同名项目跳过并报告。请核对资料中的路径和敏感信息，按需从其他项目复制后逐个发布。编辑时不要同时运行多个服务实例写同一目录。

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
| POST /api/admin/projects/{id}/copy | 复制其他草稿中的资产与依赖 |
| POST /api/admin/projects/{id}/publish | 发布当前项目 |
| GET /api/admin/projects/{id}/releases | 列举发布记录 |

管理台读取当前项目完整草稿供编辑，DSH 插件只通过 v2 读取发布对象。旧 /mcp、路径匹配和全局同步接口已移除，请配套升级。旧目录名称保留以兼容启动脚本。
