# DSH Studio 1.3.0-alpha.7 验证记录

2026-12-19，基于 `f7d731b3`。Linux、Node 24.24.0、DSH Web 0.2.2-rc.5、Studio 后台 1.3.0-alpha.2、Remote 0.1.17。使用隔离的本地 SSH 服务和模拟模型响应，未在 Windows Desktop 或在线模型上验收。

- 插件测试 18 项通过。覆盖资产选择、专家依赖、离线恢复、元数据与会话通知。
- rc.5 集成检查 30 组通过，共 66 次模型接口请求。覆盖 Native、PTC、SSH、计划模式、预设锁、工作流清单、跨轮进度、会话隔离和技能菜单目录。回归测试先缓存两个会话的 `skills/list`，再验证选择、撤销、失败回滚、可见性及通知范围。
- 独立的 Chromium 验证使用真实输入框。旧版在勾选后已能通过服务端列出技能，但菜单仍沿用会话打开时的列表。新版可在原会话搜索 ZIP 技能、使用仅用户可调用的技能并按实际发送的请求核对正文。

## 浏览器复测步骤

1. 在同一工作区打开两个对话，先发送一条普通消息，让预设锁定。在两个对话中都打开过输入框后，只在第一个对话勾选示例 ZIP 技能。
2. 关闭面板，输入 `/cpp-co`。预期只有一个 `cpp-code-review`，原生技能仍可查找。第二个对话同样输入时不应出现该技能。回到第一个对话取消它，再次输入时不再显示。
3. 挂载 `disable-model-invocation: true` 的技能，选中标注「仅用户」的候选项并发送，检查请求中的技能正文。设置 `user-invocable: false` 的技能应在菜单中隐藏。
4. 选择三步 Workflow。预览时不出现待办，发送普通消息后在模型首次回复前看到完整清单。由模拟模型按实际进展调用 `todo_write`，观察 0/3 到 3/3。结束后下一轮清单不再重建。进度只代表工具写入的状态，产物仍需另行核对。

## 历史记录 · 1.3.0-alpha.5

2026-12-18，以 `8ea4968c` 为基线。Linux x86_64、Node 24.24.0、DSH Web 0.2.2-rc.5、Studio 后台 1.3.0-alpha.2、Remote 0.1.15。使用全新临时配置、回环 SSH 服务和模拟 Messages 端点。实测 DSH 适配器发出的 HTTP 请求与工具执行结果。模型端按脚本返回响应。

## 实测结果

| 范围 | 结果 | 检查内容 |
| --- | --- | --- |
| Studio 插件 | 14 项通过 | 预设回滚、角色原文、去重、并发会话、离线绑定、缓存校验、旧选择兼容、设置密钥和技能元数据 |
| 后台服务 | 7 项通过 | 项目、版本管理、并发保护、迁移、权限、ZIP 恢复和共享文件清理 |
| Remote 原有测试 | 25 项通过 | 在临时目录运行，单独统计 |
| [rc.5 集成测试](../../plugins/software-workflow/test/rc5/acceptance.mjs) | 24 组通过，49 次请求 | 真实宿主组装、角色锁定、选择一致性、冲突拦截、原生技能调用、附件和 SSH 路由 |

切换到不带额外依赖的专家时，逐项对比工具名及模型接口工具定义。下表是本次环境的实测数量。SSH 行包含仍然可用的宿主工具。

| 环境 | 原生执行能力 | 专家执行能力 | 模型直接可见工具数 |
| --- | ---: | ---: | ---: |
| Native 本地 | 35 | 35 | 35 |
| Native SSH | 46 | 46 | 46 |
| PTC 本地 | 33 | 33 | 1 |
| PTC SSH | 44 | 44 | 1 |

- 原生编码角色和 Studio 专家互斥，宿主标识、计划模式、审批提示、项目指令保留。字面量双花括号未二次插值。角色冲突、完整覆盖和重复指令均在模型请求前被拒绝。
- 同一个工作区会话独立，验证首轮前恢复、首轮后锁定、新会话沿用只读策略和当前目录。实际执行本地 read 和 SSH 的 rw_read_file、working_directory、rw_exec pwd。PTC 经 run_code 执行读取。
- 在标准和 PTC 下分别测试原生角色及专家挂载相同 Skill 和 Context。核对原生目录、正文按需读取、显式斜杠调用、同名拒绝、取消后的替换目录和未挂载会话不可见。用仓库示例 ZIP 读取清单，验证越界和入口绕过均被拒绝。
- rc.5 有时会在项目指令刷新后追加新的系统快照。角色计数针对当前有效系统提示，历史事件保留。

## 本次新增验证

- 对注册时带 `skill-` 和 32 位随机标识的测试技能，在 rc.5 发出的请求中核对了 `executing-plans`。目录中名称只出现一次，后面直接跟使用说明，首个请求中没有随机标识。原生工具、PTC 和 `/executing-plans` 均能加载。两项同名资产或与原生同名时保留原选择。
- 设置 `disable-model-invocation: true` 后模型目录不列出该技能。显式输入 `/private-plan` 仍可加载正文。
- 在 Chromium 的临时项目上完成发布、编辑、查看、对比两份历史内容、恢复、回滚、删除、刷新，并检查窄屏显示和 HTML 转义。后台接口另外覆盖当前版本删除保护、过期写入、损坏对象、旧版 ZIP 和跨版本共享文件。
- 固定旧版的会话在后台删除历史记录后首次按需加载技能入口和清单附件，内容均与测试包一致。

## 上一版 alpha.4 的 DSH Web 浏览器记录

使用 file: 把源码安装到隔离 Web profile。Chromium 中进入临时 SSH 映射工作区，关闭项目默认项，选择自建接口评审专家、一个 Context、一个普通技能和一个 ZIP 技能。在「轨迹 → 初始系统提示词」中核对专家原文，打开绿色「上下文」核对项目资料及技能目录。再次打开 Studio 核对专家名称、原生技能名和发送前检查。

独立于上表的集成请求，该浏览器会话的三次主请求分别包含以下内容。

| 模型步骤 | 可见内容 |
| --- | --- |
| 首次请求 | 宿主标识、专家原文、Remote 说明、项目资料、两条 Studio 技能摘要。未含技能正文或附件 |
| 原生 skill 返回后 | 增加 SKILL.md 正文，未含附件正文 |
| studio_read_resource 返回后 | 增加指定清单附件的正文 |

仅验证上述工具和路径。未验证 Windows Desktop、真实模型自动选技、外部 SSH 服务器或操作系统图形审批弹窗。没有访问生产工作区。

## 复测

使用临时检出目录，避免覆盖已有的 node_modules。以下命令均从仓库根目录执行。完整集成需要 Linux 非 root 账户、Bash、OpenSSH 客户端、/usr/sbin/sshd、timeout 和本机回环公钥登录。运行脚本会自动清理临时目录。

```bash
npm install --no-save --ignore-scripts --no-audit --no-fund @deepseek-ai/dsh@0.2.2-rc.5 @deepseek-ai/dsh-web-app@0.2.2-rc.5 yaml@2.9.1 react@18.3.1 iconv-lite@0.7.3 tar-stream@3.3.0 asn1 bcrypt-pbkdf ./plugins/dsh-remote/vendor/ssh2
node --test plugins/software-workflow/test/*.test.js services/project-config-mcp/test/*.test.js plugins/dsh-remote/test/*.test.js
bash plugins/software-workflow/test/rc5/run.sh
```

浏览器操作另行执行，不包含在 Bash 集成脚本中。后台单独运行无需安装上述测试依赖。
