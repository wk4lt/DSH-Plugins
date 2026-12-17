# DSH Studio 1.3.0-alpha.1 验证范围

验证使用 Linux、Node.js 24.24.0、DSH Web 0.2.2-rc.5 和 Chromium。模型服务为本地模拟的 OpenAI 兼容端点，按脚本返回工具调用和示例文本。未连接真实模型，未在 Windows Desktop 执行安装。

## 实际运行

- 分别从打包文件和仓库插件源码安装到全新 Web 配置，启动 DSH Web。选择工作区、项目和 C++ 开发专家，打开开发者模式，发送消息。
- 实际面板记录的 section 和 context 均能在两次模型请求中逐字找到。项目简介未进入请求。第一次请求未包含 SKILL.md 正文。模型调用 studio_read_skill 后，第二次请求包含工具返回的正文。[实际注入截图](context.png)。
- 运行两步「独立方案设计」，第二步收到 requirements.md 文本，审批前状态为 waiting，确认后为 completed。面板可回看两个子会话的输入。
- 管理台新建项目、拖入示例 ZIP、预览 SKILL.md 与 check.py 源码、发布版本、跨项目复制工作流及其依赖。

## 源码安装复验

使用 [仓库安装命令](../../README.md) 从插件目录安装后，确认 Web profile 中的插件版本为 1.3.0-alpha.1，启动 DSH Web。另用临时服务和已安装插件验证管理及读取密钥、草稿不可见、示例发布以及读取 Skill 后缓存对象数由 4 变为 5。

## 自动化回归

在仓库根目录安装测试所需的宿主依赖。管理服务单独运行不需要安装 npm 依赖。

```sh
npm install --no-save --ignore-scripts @deepseek-ai/dsh@0.2.2-rc.5
node --test services/project-config-mcp/test/projects.test.js plugins/software-workflow/test/studio.test.js
```

共 11 项通过。覆盖凭据、版本冲突、旧版本读取、按项目隔离、依赖复制、迁移重入、无效 ZIP、并行会话与离线缓存、调试记录、工作流审批与恢复、失败重试和取消、DSH 原生提示词与工具可见性、对象校验及缓存回收。
