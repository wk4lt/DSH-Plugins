# DSH Studio 插件 1.3.0-alpha.4

适配 DSH **0.2.2-rc.5**，保留安装标识 `@wk4lt/dsh-software-workflow`。建议使用 Node.js 24，配套 [Studio 后台 1.3.0-alpha.1](../../services/project-config-mcp/README.md)。不需要迁移已有的 HTTP v2 项目或更新 Remote。

**升级范围**　本版提供 Agent、Skill、Context。Workflow 仍可在后台编辑，但本版不会启动、审批、重试或恢复旧流程。请先结束旧任务。需要继续旧流程时，请使用 [alpha.1](https://github.com/wk4lt/DSH-Plugins/tree/72e882e7a2d09034ed360195af328771b9e66b07/plugins/software-workflow) 和原配置。历史消息、旧运行文件和已发布资产不会被删除。

## 安装

完全退出 DSH，从仓库根目录安装。已安装旧版时先移除对应 profile 中的旧副本，首次安装跳过 remove。Windows Desktop 请用桌面端配套的命令，尚未在 Windows 实机测试。

```powershell
dsh plugin --profile desktop remove @wk4lt/dsh-software-workflow
dsh plugin --profile desktop add 'file:./plugins/software-workflow'
```

Linux Web 用以下命令。

```sh
dsh plugin --profile web remove @wk4lt/dsh-software-workflow
dsh plugin --profile web add file:./plugins/software-workflow
dsh web
```

在「设置 → DSH Studio」启用连接，填写服务根地址和读取密钥，测试并保存。地址不加 /mcp。只连接可信服务。安装时包管理器还需能解析 YAML 依赖。

## 选择与验收

| 选择 | DSH 中的效果 | 轨迹核对 |
| --- | --- | --- |
| 不选择项目 | 保留宿主预设与工具 | 原有系统提示词 |
| Context | 按项目版本和资产 ID 去重，全文随运行时上下文进入请求 | 绿色「上下文」中搜索「项目参考资料（数据）」 |
| Skill | 与本机技能共用原生目录和加载入口，原生角色不变 | 在「上下文」的 `<available_skills>` 中查找面板给出的名称 |
| Agent | 从当前 standard 或 ptc 派生会话预设，专家正文进入原生 persona 前缀 | 「轨迹 → 初始系统提示词 → 系统提示词」中查看宿主标识之后的专家原文 |

- 使用新会话选项目。可以多选 Skill 和 Context。项目默认资料可以关闭，专家必需项随专家挂载。清空选择会关闭可选默认资料。记住工作区只沿用项目，版本和选择按会话保存。
- 首轮前换专家或撤销可恢复原预设。首轮后遵守 DSH 的角色锁定。通过「同工作区新建会话」沿用模型及项目版本，再选专家，不复制对话历史。已有原生会话可以增减可选资料和技能。
- 只从当前环境的 standard / ptc 配置派生 Studio · Native / Studio · PTC，保留平台条件、禁用项、审批、执行器和 Remote 路由。不要手动将派生预设设为默认。修改宿主预设后重启 DSH。工具不一致时回滚选择。检测到具名角色冲突、完整提示词覆盖或重复角色正文时拦截请求。无法从任意自然语言中识别所有角色冲突。
- 专家原文不会额外加标题，专家名称和生效预设在 Studio 面板查看。发送后重新打开面板，可查看最近的发送前核对时间。核对范围为当前选择及主请求最后一个系统消息，重启或更换选择后记录重置。核对通过不代表网络送达或模型遵循。
- 开发者模式的「注入预览」显示当前选择，「最近回调」显示插件贡献和读取记录。它们均不记录其他插件的完整提示词。关闭开发者模式清除本次调试记录。取消选择不会擦除历史消息。

## 原生技能

技能名来自资产 ID，例如 `criteria` 对应 `studio-criteria`。特殊字符、大小写或过长的 ID 会规范化并加短摘要，面板显示精确名称。同名冲突会拒绝切换。不同会话即使使用相同目录也不会共享勾选状态。不会向用户全局技能目录写文件。

1. 选中技能后，DSH 在下次组装请求时按当前会话更新目录。可让模型使用技能，或在用户消息中输入 `/studio-criteria` 显式调用。仅在挂载该名称且允许用户调用时生效。
2. Native 模式通过 `skill` 读取正文。PTC 模式通过 `run_code` 调用 `tools.skill`。已移除旧的 `studio_read_skill`。当前后台的清单仅含摘要，首次读取 SKILL.md 时才解析 YAML 调用限制，因此受限技能仍可能先出现在目录中，加载时由 DSH 检查调用权限。
3. 只有带额外文件的技能包会提供 `studio_read_resource`。按原生返回的资源说明传入技能名和包内精确路径。仅可分段读取已选包内的 UTF-8 附件，不能借此读取入口、执行脚本或访问本机任意文件。取消最后一个带附件的技能后收起此工具。

## 维护和缓存

- [index.js](index.js) 管理会话接口、选择提交和新会话继承。[context.js](context.js) 解析依赖，在线加载和离线恢复共用逻辑。
- [presets.js](presets.js) 管理预设派生、锁定与回滚。[prompts.js](prompts.js) 将专家正文绑定到原生 `deployment:persona-prefix`，保留宿主标识、运行时上下文和其他系统段。正文里的双花括号按字面保留。
- [native-skills.js](native-skills.js) 使用 rc.5 的 `ctx.skills.registerProvider`。只有调用方传入当前会话的 scope 才可列出或加载技能。未验证其他 DSH 版本。
- [cache.js](cache.js) 使用本机 SQLite，按服务地址与密钥摘要分区。可通过 `DSH_STUDIO_CACHE` 指定目录，`DSH_STUDIO_CACHE_MB` 默认 1024 MiB。被会话引用的对象受保护。离线只能读取已缓存的内容。设置文件位于 DSH_HOME 下的 software-workflow 目录，包含凭据，请勿共享。

[自动化测试与验收范围](../../docs/studio/TESTING.md)
