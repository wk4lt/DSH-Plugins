# dsh-remote 0.1.20 回归记录

本次使用 Linux、Node.js 24、React 18.3.1 和 DSH 0.2.2-rc.5。验证使用临时配置与本机 SSH 测试服务。未访问公司内网或用户的 Windows Desktop 配置。

- 在本机测试服务分别接受和拒绝 SSH 登录。拒绝登录时测试接口仍返回 HTTP 200 和 ok=false，列表和编辑弹窗均显示连接失败以及后台错误。成功时显示账号、主机和延迟。
- 在编辑弹窗修改主机后，旧测试结果被清除。旧请求较晚结束时不会覆盖当前结果。测试还覆盖响应缺字段、空数据、错误 HTTP 状态、延迟为零和失败重试。
- 在 Chromium 141 中挂载 Remote 注册给 better-sidebar 的文件树，加载 DSH 0.2.2-rc.5 的 Menu 组件和样式。侧栏容器带滚动条和 CSS transform，文件列表来自测试数据。修复前在不同文件上右键菜单高度固定，修复后菜单顶边与行底边相距 4 像素。窗口底部可向上展开。
- 另测未提供 Menu 组件的兼容分支。两种模式下都验证了文件、目录、根目录、滚动后右键、右边界、复制绝对地址、Esc 和点击空白处关闭。

## Windows 桌面端复核

1. 在新目录安装后重启，确认版本为 0.1.20。对测试机分别在列表和编辑弹窗测试连接，核对失败原因和重试结果。
2. 打开 better-sidebar 的远程工作区，在不同层级右键文件和目录，滚动到底部再试。确认菜单紧贴选中行，复制的路径对应被点击的文件。

## 0.1.19 安装回归

在 Linux、Node.js 24、DSH 0.2.2-rc.5 和 pnpm 11.25.0 下验证。使用隔离的 DSH_HOME 和本地测试镜像，未访问公司内网，也未操作 Windows Desktop 用户配置。

- 在临时 profile 中构造旧版 ssh2 的 link 记录和对应链接，复现 keyParser.js 导入时找不到 asn1。
- 通过 DSH CLI 的桌面配置管理入口在测试 profile 中从新路径执行 add，保留原锁文件交给 pnpm 正常更新。安装后的依赖记录包含 asn1 0.2.6 和 bcrypt-pbkdf 1.0.2，Remote 入口和机器列表处理器可用。
- 同一路径覆盖旧版再 add 时曾保留 0.1.18 副本。只 remove Remote 后再 add，确认版本为 0.1.19，原 profile 的锁文件无需手工删除。
- 使用本地测试 npm 镜像和独立的空 pnpm store，验证从镜像获取 21 个外部包，其中包含 asn1 与 bcrypt-pbkdf，无需向镜像请求 ssh2。
- 使用临时 DSH Web profile 启动真实 Web 服务，GET /dsh-remote/machines 返回 HTTP 200。另一次在独立测试目录以 React 18.3.1 和安装后的运行依赖执行 node --test --test-concurrency=1 test/*.test.js，32 项全部通过。
- 在 Windows 上验收时请完全退出 Desktop，在独立目录解压并运行 README 中的命令。重启后核对插件版本和远程服务器列表。

## 历史记录（0.1.18）

本次基线为 DSH Web 0.2.2-rc.5、Node.js 24 和 Linux。没有连接用户的内网服务器，也未在 Windows Desktop 上实测。

## 本机原生选择器

- 检查三个工作区入口共用的组件和 DSH Desktop 桥接调用。没有起始目录时，分别模拟 Desktop 和原生服务的返回。确认插件不再注册本机目录列表与新建目录接口。
- 在 Linux 上用 PowerShell 7 编译 Windows 选择器的 C# 代码。检查 `IFileOpenDialog` 文件夹模式和 `SetFolder` 的调用顺序。尚未在 Windows 上实际调出窗口。
- Windows 手工验收时，先保存一条映射，选择「添加工作区 → 本机」。确认资源管理器式文件夹对话框从镜像目录打开，取消后未新增工作区。再用「目录映射」中的本地浏览按钮确认选中只回填路径。

## 目录映射选择框

- 使用 Chromium 打开临时 DSH Web 的「添加工作区 → 远程」。在 1280 和 390 像素宽度下，「远程机器」与「目录映射」选择框均等宽、左对齐、高 31 像素。检查亮色和暗色主题、长路径省略与完整路径提示。
- 自动化用例检查同一远端目录对应多个本地目录时的选中值、修改本地目录、取消勾选和切换机器后的状态。

## 映射工作区回归

- 检查侧栏、新建会话和通用工作区选择器的回调，Windows 路径用例含中文、空格和引号。核对映射与旧版托管路径解析、系统选择器的起始目录、取消、重复点击及关闭后迟到的结果。
- 在临时 Linux Web profile 内调用真实的目录映射和工作区接口，核对工作区注册路径、会话初始目录、模型请求和 SSH 根目录。原生角色与 Studio PTC 专家分别验证。会话改变本地 cwd 后执行的远程 pwd 仍指向原 SSH 根。
- 测试同目录早期本地会话、映射变更前后的会话、旧托管路径和压缩历史记录，检查重新映射不会改变旧会话的目标。使用临时目录和回环 SSH 运行 `bash plugins/software-workflow/test/rc5/run.sh`。

## 维护入口

| 文件 | 负责内容 |
| --- | --- |
| [client.js](lib/client.js) | 会话顶部主机菜单，提交、查询和取消工作区传输。侧边栏单文件下载仍用原流程 |
| [index.js](lib/index.js) | 会话绑定、目录映射校验、工作区写入检查、任务路由和模型工具 |
| [transfer-jobs.js](lib/transfer-jobs.js) | 进程内任务管理、传输 ID 去重、同目录互斥和结果过期 |
| [archive-transfer.js](lib/archive-transfer.js) | 能力探测、扫描、Tar 流、gzip、进度和回执校验 |
| [transfer-agent.py](lib/transfer-agent.py) | 通过 SSH 运行的 POSIX 端助手，逐项检查路径并处理文件 |
| [pool.js](lib/pool.js) 和 [openssh.js](lib/openssh.js) | 内置 ssh2 和系统 OpenSSH 的无终端二进制通道 |
| [sync.js](lib/sync.js) | SFTP 回退、预估统计和本地路径校验 |

## 后台协议

Web 使用下表路径。Desktop 的连接通道在相同路径前增加 /api。

| 请求 | 说明 |
| --- | --- |
| POST /dsh-remote/sync-workspace | 提交 sessionId、direction、transferId 和 background=true。direction 可为 pull 或 push。返回 HTTP 202 和 job |
| GET /dsh-remote/workspace-job?sessionId=... | 按会话恢复最近任务。可附加 id 查询某次传输 |
| POST /dsh-remote/workspace-job | 提交 sessionId、id 和 action=cancel 取消任务 |

任务状态为 running、cancelling、done、failed 或 cancelled。完成结果和进度只保存在宿主进程中。客户端丢失提交回执时按原 ID 查询，禁止自动重发覆盖操作。未指定 background 的旧调用保留同步返回格式。

## 回归与联调

- 自动化测试覆盖 31 项。包括映射变更、旧版同步接口、后台回执、重复提交、取消、断开重查、SFTP 回退、超时、双向覆盖、空目录、中文长文件名、二进制文件、路径和符号链接保护、文件超限、失败时保留原文件。
- 两种 SSH 客户端均连接本机临时 SSH 服务，通过真实加密通道传输数据。服务只在测试目录运行已知的 Python 助手。测试还会检查 3 MiB 以上随机文件的往返字节一致性。
- 目录下载覆盖普通链接、断链、指向父目录的循环链接、工作区外部链接、管道、仅有链接的空归档和目标端已有同名文件。通过 SSH 回环验证 tar.gz 和 SFTP，检查任务结果的 skippedSpecial 计数和前端完成提示。
- 上一版本使用全新 DSH Web profile 安装源码插件，启动 Web 并用 Chromium 访问。检查前端绑定请求以及 Web、Connection 两条任务查询路径。真实 Windows 桌面、内网代理和生产 SSH 主机仍需在对应环境验证。

## 小文件对比

一次本机 SSH 回环测试，128 个 4 KiB 文件，内容均为重复字节。复用已连接的 ssh2 客户端。SFTP 端为测试服务的内存文件系统，Tar 端为临时目录和 Python 助手。数据易压缩，结果仅用于定位逐文件往返开销。

| 方向 | 逐文件 SFTP | Tar + gzip |
| --- | ---: | ---: |
| 上传 | 12.032 秒 | 0.674 秒 |
| 下载 | 12.030 秒 | 0.677 秒 |

在真实工程中复测时，请使用单独的临时映射和相同文件集，分别将 archiveTransfer 设置为 false 和 true，确认面板实际采用的方式。记录文件数、总字节、耗时、覆盖结果和目标独有文件状态。大文件、低延迟网络、慢磁盘或难压缩内容可能得到不同结果。
