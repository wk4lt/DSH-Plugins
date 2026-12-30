# Studio 服务器训练组件

使用 DSH Studio 插件时，请先阅读 [升级与使用.md](../升级与使用.md) 并使用 config.desktop.example.json。Windows 无需安装 Python。服务器负责模型请求、GEPA、样本准备和验收。旧版独立执行端仍可使用，下面的独立运行命令仅供维护旧节点参考。

## 从源码准备训练环境

后台离线 ZIP 已包含 `wheels/gepa-0.1.4-py3-none-any.whl`，可跳过此步。从源码部署时，进入 `services/training-worker`，在能访问可信 Python 镜像的机器上按固定版本和哈希下载 wheel，再将 `wheels` 目录复制到内网同一位置。

```sh
python3.12 -m pip download --no-deps --only-binary=:all: --require-hashes -r requirements-wheel.txt -d wheels
```

将 [config.desktop.example.json](config.desktop.example.json) 复制到仓库外的私有位置。按[升级与使用](../升级与使用.md)配置服务器并在客户端配对。插件节点使用 Studio 1.3.0-alpha.11 和 Remote 0.1.20，无需在 Windows 运行下方的旧版命令。不要提交配置、密钥、配对文件、运行日志或内部样本。

## 旧版独立执行端 0.2.0

仅维护已有独立节点时需要本节。旧版运行时固定使用 [Studio 1.3.0-alpha.10](https://github.com/wk4lt/DSH-Plugins/tree/23bab91cf82b72ad504571034476e188d307958f/plugins/software-workflow) 和 [Remote 0.1.19](../../downloads/dsh-remote-0.1.19.zip?raw=true)。请在独立目录中按这两个版本准备源码，不要直接将当前主分支传给 `prepare_runtime.py`。

本版用完整 DSH Native 会话在独立 Linux 目录执行任务。Windows 负责调度，dsh-remote 通过 SSH 操作 Linux，GEPA 根据多道题的结果改写 Agent 正文。不会连接现有桌面窗口，单独运行 run.py 不会向 Studio 发布。实际训练使用 live。旧的 demo 是无网络的流程演示，train 是首轮回放，详见《首轮回放.md》。

## 一道题如何判分

例如 tasks/blocks 要求 C++ 函数计算装下 n 个字节的最少包数。原代码能通过整包测试，却遗漏余数。执行者可打开题目和旧代码，自己写命令、读错误、改代码、重试。运行结束后，调度器从全新开发前快照开始，只覆盖允许提交的源码。公开测试或原工作区里的可执行文件不会带到验收目录。

| 关卡 | 开发前 | 历史交付 | Agent 提交要通过 |
| --- | --- | --- | --- |
| build.sh 编译 | 0 | 0 | 0 |
| regression.sh 回归 | 0 | 0 | 0 |
| acceptance.sh 新需求 | 1 | 0 | 0 |

数字为 Linux 退出码。新增测试发现不符合需求时必须返回 1，其他异常要区分。历史两端不满足表格就停止训练，避免纳入无效题。任务正常完成、有提交变化、三个阶段全部成功才计 1 分，否则 0 分。超时或步数耗尽不合格。连接故障、缺失依赖、配置异常等会中止运行，先排查环境。中途编译失败不扣分，评测只看最终交付。不比较源码相似度。脚本覆盖之外的质量仍需独立审查。

训练题的指令、得分、最近最多 10 步工具名和每步末个工具结果的末段进入 GEPA 反馈。独立检查只回传阶段和退出码。模型改写只作用于专家正文。验证集用于选择版本，选定后对原版和候选跑留出集。留出均分提高且无单题退化，报告才建议人工复核。三道示例只用来验证流程，真实评估应按模块、需求族分组，准备更多独立任务，重复试验控制模型波动。

## 运行条件

- 调度端使用 Windows PowerShell 7、Python 3.10–3.14（建议 3.12）、Node 24 和 OpenSSH 客户端。Linux 调度端也可使用。GEPA 0.1.4 的 wheel 已附带，无需 pip。
- 使用独立的 DSH 0.2.2-rc.5 Web 运行进程，复用 Studio 1.3.0-alpha.10 与 Remote 0.1.19 的实际模块。每次任务创建临时 DSH_HOME、新会话和远程目录，按序执行。不会使用个人配置、正式工作区、本地镜像或已经登录的会话。只使用 Studio Native 角色装配、固定 context 与远程开发工具，尚未加载个人 Skill、MCP、Workflow 和 PTC。
- 两个 Linux 普通账号需有 python3（3.9+）、bash 和对应工具链。worker 负责写代码和跑公开测试。judge 负责接收独立验收。可同机分账号，权限必须隔离，也可使用独立验收机。样例需 g++ 和 C++17。
- 训练会执行模型给出的远程 shell 命令。临时目录并不限制 shell 的访问范围。worker 必须是可重置、低权限、没有业务凭据和生产访问的测试环境，限制网络、资源和进程，禁止访问真实仓库历史、其他任务答案或验收账号。不对生产开发机使用。超时或强制中断后需检查遗留远程进程与临时目录。
- 验收优先选择 rootless Podman 或隔离 Docker 主机，预先在内网导入有 bash 和工具链的镜像。每阶段使用独立的无网络容器，源码目录跨阶段保留。镜像不会在线拉取。若有可丢弃的隔离验收虚机可选择 native 并设置 disposable_judge 为 true，原生执行不提供容器隔离。不要在日常账号下运行不可信代码。容器和脚本也不能完全防止恶意提交作弊。

## Windows 操作

在解压目录运行。先检查包本身，以下命令不连接公司 SSH 或模型。

```powershell
py -3.12 -I -S test_offline.py
py -3.12 -I -S test_live.py
```

### 1　准备运行目录

若已有包含 node_modules 和两个 plugins 子目录的匹配版 DSH-Plugins 仓库，config.json 的 runtime 直接指向仓库根目录。否则用下面的命令从现有源码复制插件，脚本只创建新目录。压缩包不含 DSH 安装包、两个插件和 Node 依赖。

```powershell
py -3.12 -I -S prepare_runtime.py D:/code/DSH-Plugins
npm install --prefix ./runtime --offline --ignore-scripts --no-audit --no-fund
```

若本地 npm 缓存不完整，将 --offline 替换为 --registry 加公司的内网 npm 地址，或由同环境机器准备完整 runtime 后传入。两插件分别位于 plugins/software-workflow 和 plugins/dsh-remote。仅有桌面程序快捷方式不足以启动独立运行时。

### 2　配置并检查

```powershell
Copy-Item config.live.example.json config.json
```

按实际情况在 config.json 填写以下内容。

- url 是公司 OpenAI 兼容接口的完整 /chat/completions 地址。model 是模型 ID，reflection_model 留空则共用。需要支持非流式 tools 和 tool_calls 多轮对话，不依赖外部推理服务。支持私有 IPv4、回环、IPv6 ULA 或仅解析到这些地址的域名。使用 HTTPS 和内网 CA 时可设置 ca_file。部分要求额外 reasoning_content 的模型可能需单独适配。
- worker 和 judge 填私有 IPv4、端口、普通用户名、专用测试密钥路径及已核验的 SSH Ed25519 主机公钥（由服务器管理员提供，格式为 ssh-ed25519 加公钥正文）。主机公钥与个人登录公钥不同。使用已授权的非交互认证，本版不支持交互输密码或解锁私钥。密钥不随包保存。
- 仅在完成测试环境隔离后将 isolated_worker 改为 true。选择 engine 及 image。容器中以 /work 为目录，依赖、脚本和缓存需能在禁止网络的环境运行。native 使用 Linux 自身工具链。
- 每题 seconds 为会话秒数，max_steps 为模型步数，check_seconds 为各验收阶段秒数，max_trials 是整体任务运行上限。一次优化轮次可能执行多次任务。给模型和编译留出足够时间。

如网关需要密钥，在当前 PowerShell 进程内输入。不要把密钥写入题目或配置。

```powershell
$env:DSH_GEPA_KEY = Read-Host 'API key' -MaskInput
py -3.12 -I -S run.py check --config config.json
py -3.12 -I -S run.py calibrate --config config.json --data tasks/suite.json
```

check 仅测试模型文字返回。calibrate 通过 SSH 在验收环境分别验证旧代码和历史实现，不调用模型，不执行 Agent。

### 3　真实运行

```powershell
py -3.12 -I -S run.py live --config config.json --asset agent.md --data tasks/suite.json --rounds 1 --batch 1 --out run-001
```

输出目录必须是新目录。也可改成 --asset project.json --id 专家ID，读取 Studio v2 JSON 内该 Agent 的 content。live 会先重复校准。DSH 通过本机临时服务接入内网接口，服务仅允许远端文件读写、搜索和命令等九种工具。SSH 上的 rw_exec 本身有 shell 权限。不会给模型本地工作区工具或验收凭据。训练文本和命令结果会发送到配置的内网模型，须确认网关日志策略。

### 4　换成公司样本

复制 tasks 目录，逐项替换 suite.json 和每题的文件。用 UTF-8 和 LF。每道题一个独立子目录，名字和 id 对应。

| 路径 | 内容 | Agent 可见 |
| --- | --- | --- |
| task.md | 设计文档、验收要求及公开构建命令 | 可见 |
| before/ | 开发前可独立构建的最小源码、接口、公开测试 | 可见 |
| after/ | 历史交付中 editable 指定的全部文件，保持相对路径 | 不发送给执行者 |
| checks/build.sh | 从干净源码构建 | 不发送给执行者 |
| checks/regression.sh | 独立旧功能回归 | 不发送给执行者 |
| checks/acceptance.sh | 独立新增功能测试 | 不发送给执行者 |

要求 train、val、test 均非空，group 相同的题不能跨集合。仅支持文件覆盖或新增，未列出的改动不参与提交。目录不含符号链接或 .git，各快照上限 32 MiB，每个可提交文件上限 2 MiB，传输不保留执行位，脚本用 bash 显式运行。先从可独立编译的模块开始，不传整仓。验收脚本必须可信，不能调用允许修改的测试脚本或把“无测试”当作成功。

## 结果

打开 report.html 核对任务通过率、各次会话耗时和验收退出码。trials.jsonl 记录逐次得分，submission-编号.zip 保存对应源码，changes.diff 对比正文，candidate.md 是验证集选中版本。输出含内部资产，限内网保存。由于验收环境与日常桌面会话不同，采用前应在 Studio 测试草稿上复核。没有自动发布逻辑。

## 本版测试说明

在 Linux 上用本机两个临时 SSH 端点、DSH 0.2.2-rc.5、Studio 的角色与提示词模块、dsh-remote 0.1.19、GEPA 0.1.4 和 g++ 做回环集成测试。两个端点共用实验用户，仅验证程序链路，不代表跨用户权限隔离。模型端用脚本决定动作与候选，测试真实的工具结果回传、失败修复、复编和独立验收。未接入公司网络、Windows 桌面端、实际大模型、容器运行时或真实业务工程。样例分数不代表训练收益。
