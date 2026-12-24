# DSH 远程工作区 0.1.19

适配 DSH **0.2.2-rc.5**。有目录映射时，DSH 工作区、会话初始目录和文件夹选择器使用真实的本地镜像路径。使用前请阅读[覆盖规则](#工作区全量传输)。

例如本地 `D:\code\AXIOM` 映射到远程 `/home/user/sjr`，DSH 显示的工作目录是 `D:\code\AXIOM`。远程工具仍通过 SSH 在 `/home/user/sjr` 操作。本地选择器从映射目录打开。打开工作区不会自动全量传输。

**本机选目录**　打开「添加工作区」后默认展示远程设置。点击「本机」直接调用系统文件夹选择器。Windows 没有指定起始目录时优先使用 DSH Desktop 的原生入口。有映射时通过 Windows PowerShell 调用系统的资源管理器式文件夹对话框（`IFileOpenDialog`），从本地镜像目录打开。取消不会切换工作区。系统选择器不可用时可手填绝对路径。远程服务器上的目录仍通过 SSH 浏览。

基于 [flymysql/dsh-remote 0.8.80](https://github.com/flymysql/dsh-remote/tree/e851f93) 修改，保留 [MIT 许可证及上游版权声明](LICENSE)。

## 安装

在仓库根目录运行。已安装上游 `dsh-remote` 的 profile 应先卸载该 bundle，再安装此版本。两个版本使用同一套远程工具名和本机 SSH 数据。

```bash
dsh plugin --profile web add file:./plugins/dsh-remote
dsh web
```

### Windows 桌面版和内网镜像

完全退出 DSH Desktop。请用桌面版注册的 `dsh`，在包含 `plugins/dsh-remote/package.json` 的目录运行。浏览器版使用 `--profile web`。

**首次安装或从新目录升级**　把 ZIP 解压到新的版本目录并保留该目录。已配置公司 npm 镜像时，沿用原命令即可。

```powershell
dsh plugin --profile desktop add file:./plugins/dsh-remote
```

如果需要临时指定镜像，把示例地址换成公司实际地址。

```powershell
$Registry = 'https://npm-mirror.example.internal/'
dsh plugin --profile desktop add file:./plugins/dsh-remote --registry $Registry
```

**原路径覆盖升级**　如果你直接替换了原目录中的文件或使用了 `git pull`，pnpm 可能保留已安装的旧副本。此时只卸载并重装 Remote。无需清空 profile、删除 pnpm-lock.yaml 或手工修改 node_modules。

```powershell
dsh plugin --profile desktop remove @wk4lt/dsh-remote
if ($LASTEXITCODE -eq 0) {
    dsh plugin --profile desktop add file:./plugins/dsh-remote
}
```

**验证安装**　重新启动 DSH Desktop，核对插件详情为 `@wk4lt/dsh-remote 0.1.19`，并打开「设置 → 远程工作区」检查服务器列表。若仍提示找不到 `asn1`，先检查实际加载的插件版本和安装路径。若安装时报告包不存在，请检查镜像是否包含 `asn1@0.2.6`、`bcrypt-pbkdf@1.0.2` 及其依赖 `safer-buffer`、`tweetnacl`。请保留命令中的 `file:` 前缀。

**依赖变化**　0.1.19 通过相对路径加载随包的 `ssh2@1.17.0`。内置 SSH 和系统 OpenSSH 的 SFTP 引擎共用该副本。插件直接声明上述两个运行依赖，避免通过嵌套的 `file:./vendor/ssh2` 或 `link:` 解析。沿用镜像配置，无需安装全局依赖或批准原生构建脚本。详见 [vendor/ssh2/VENDOR.md](vendor/ssh2/VENDOR.md)。

**已有映射**　原有会话仍保留创建时的工作目录。升级后请在「添加工作区 → 远程」选择「远程机器」，再从「目录映射」中选择已保存的映射，确认本地路径后点击「设为远程工作区」，在该工作区新建会话。无需删除旧工作区、手工移动文件或重新下载。

重新打开 DSH 后，在「设置 → 远程工作区」检查「远程服务器」和「目录映射」两栏。运行依赖从配置的 npm 源获取，Host peer 依赖由当前 DSH 提供。安装步骤可以直接使用仓库自带的 `package.json`。

## 使用

- **设置 → 远程工作区 → 远程服务器**列出 DSH 保存的连接，可编辑、测试或删除。点击「从 ~/.ssh/config 导入」可选择一个 SSH 别名，把解析出的连接参数保存到 DSH。升级后需要导入旧版保存的别名，或编辑它并填写实际连接参数。原机器 ID 继续用于关联工作区和目录映射。
- **目录映射**按服务器分组。展开对应服务器的新增或编辑弹窗，选择已有本地目录并填写远端绝对路径。
- **工作区选择器 → 远程**选择服务器后，可直接选择保存的映射。也可手动输入远端目录，或使用「浏览」和「从主目录浏览」选择目录。后者从当前 SSH 用户的主目录开始。当服务器和远端目录唯一匹配一条已保存的映射时自动填入本地路径。勾选「映射到已有本地目录」时，插件验证两端目录并使用选中的 checkout 作为 DSH 工作区和手动同步的目录。未勾选时，插件创建一个空的托管镜像。两种方式都通过 SSH 查看和操作远端项目。
- **工作区选择器 → 本机**可以打开同一个 checkout，后续新会话使用 DSH 原生工具在本机操作。再次从远程选择该映射即可启用 SSH。

远程会话固定使用打开时的 SSH 主机和项目根目录。切换活动服务器或修改目录映射后，已有会话仍使用自己的绑定。如果原来的 SSH 目标已不可用，请从「远程」打开新工作区。模型通过 DSH 运行时上下文获得远程根目录和本地镜像路径。

## 工作区全量传输

在会话顶部点击远程主机标记，先核对两个目录。**点击即执行，目标端同名文件会被覆盖，包括未提交的修改。目标端独有文件保留。** 不按时间戳或内容差异跳过文件。首次使用建议在临时目录验证方向。

| 操作 | 源目录 | 写入位置 |
| --- | --- | --- |
| ↓ 全量下载 | 远程工作区 | 已映射的本地目录或托管镜像 |
| ↑ 全量上传 | 本地目录或托管镜像 | 远程工作区 |
| 侧边栏下载 | 选中的远程文件或子目录 | 对应的本地相对路径，使用 SFTP |

工作区全量传输会返回任务 ID，面板显示传输方式、文件数、已处理字节、速度和当前文件。准备或远端扫描期间可能暂时没有总数。传输百分比按未压缩字节计算，收到完成回执后才显示 100%。

- 关闭面板后，任务继续执行。重新打开原会话的主机菜单可查看最近一次任务。结果在当前 DSH 进程内保存 30 分钟，重启宿主会丢失任务状态。
- 点击「取消传输」可停止当前任务。SFTP 回退模式下，正在处理的文件可能要等本次操作返回。已完成的文件保留。没有整棵目录回滚或断点续传。
- 断开界面连接后，插件仅重新查询任务状态，避免重复提交覆盖操作。同一个本地目录的第二个工作区按钮任务会被拒绝。修改目录映射后请重新打开远程工作区。
- 默认排除 `.git/`、`build/`、`node_modules/`、`*.log` 等，完整规则见 [ignore.js](lib/ignore.js)。附加规则写入 `$DSH_HOME/remote-workspaces/.dsh-remote-ignore`，每行一条，不支持 `!` 反选。两端使用相同的排除规则。
- 全量下载与侧栏目录下载扫描远端子项时跳过符号链接、命名管道、套接字和设备文件，完成后显示跳过数量。不会跟随链接或删除本地同名文件。比如远端的 `runtime/bin/python` 指向 `python3` 时，下载会跳过该链接，普通文件 `python3` 仍按原规则传输。下载结果不能直接还原依赖这些链接的 Linux 运行环境。上传规则保持不变。
- 保留空目录，不设文件数量和目录层级上限。默认跳过超过 50 MiB 的单个文件，并在任务结果里报告。超大目录仍受内存、路径长度、可用空间等实际条件限制。
- 模型工具 `rw_sync` 和 `rw_push` 使用相同的全量传输引擎。可传 `dryRun: true` 通过 SFTP 预估文件数，或传 `async: true` 交给工具任务队列。会话顶部按钮使用独立的可查询后台任务。

### 传输方式和依赖

| 面板标记 | 使用条件 | 行为 |
| --- | --- | --- |
| tar.gz | 远端为 POSIX，SSH 支持执行命令，Python 3.7+ 可用并支持 tarfile、gzip 和所需文件操作 | 先扫描源目录，按文件打包，通过一个 SSH 数据通道流式传输和解包 |
| SFTP | 远端无法使用上述能力、主动关闭快传，或选取单个文件下载 | 使用原有逐文件传输，同样保留目标独有文件 |

Windows 本地无需安装 Python、Tar 或 rsync。远端助手随 SSH 命令发送，使用 Python 标准库，无需部署常驻服务。支持插件内置 ssh2 和系统 OpenSSH。安装插件时需要从 npm 或内网镜像获取 `tar-stream@3.3.0` 及其依赖。

快传不创建完整压缩包。每个普通文件先写入同目录临时文件，完成后替换目标，保留现有目标的普通权限位。快传仍拒绝路径穿越、压缩包中的链接条目以及写入目标端的符号链接。传输途中源文件变化可能导致失败，建议暂停构建或排除生成目录。SFTP 上传仍采用原有直接写入方式，中断时需检查正在写入的文件。

### 配置与排错

以下字段放在 `wk4lt-dsh-remote` 对应的插件配置中。

| 字段 | 默认值 | 用途 |
| --- | --- | --- |
| archiveTransfer | true | 设为 false 强制工作区全量传输走 SFTP |
| transferIdleMs | 180000 | 快传通道打开、远端扫描和数据流无进展的等待时间，单位毫秒 |
| commandTimeoutMs | 20000 | 常规 SSH 命令和单次 SFTP 操作的超时，单位毫秒 |
| maxFileBytes | 52428800 | 单文件字节上限，0 表示关闭此限制 |

1. 遇到 `Failed to fetch`，先重新打开原会话的主机菜单查询任务。状态未知时先核对目标端文件，再决定是否重传。界面请求失败不能证明远端没写入。
2. 若一直显示 SFTP，在远端执行 `python3 -I -c 'import gzip, tarfile, sys; print(sys.version)'`，确认版本和模块可用。检查账号是否只允许 SFTP，或登录脚本是否向标准输出打印欢迎消息。
3. 旧版若出现 `transfer: not a regular file or directory: runtime/bin/python`，请确认插件详情中的版本已更新到 0.1.19。无需删除远程链接。
4. 若显示解包失败，检查当前文件的类型、目标目录写权限、剩余空间，以及 Windows 是否有同名文件被占用。快传开始后发生错误不会自动用 SFTP 再覆盖一遍。
5. 日志和反馈请包含插件版本、DSH 版本、后端种类、方向、面板传输方式和失败阶段。请去掉密码、密钥和真实主机信息。

## 开发与测试

本版使用 DSH `0.2.2-rc.5` 和 Node.js 24。进入 `plugins/dsh-remote` 执行以下命令。

```sh
npm install --ignore-scripts --install-links
npm test
```

Linux 完整测试还需要 Python 3 和系统 ssh 客户端。测试只使用临时目录和本机 SSH 回环服务。详见 [验证记录和维护入口](TESTING.md)。

## 连接和本地数据

升级到 0.1.6 后，旧的托管远程会话可以直接打开。以前直接以 checkout 路径打开的会话按本地会话处理。从「远程」重新选择服务器和项目目录可建立独立的远程会话。

连接、映射和同步记录保存在 `$DSH_HOME/remote-workspaces` 下，默认使用 `~/.dsh/remote-workspaces`。连接使用其中的 `machines.json`。`directory-mappings.json` 保存映射，`checkout-bindings.json` 保存使用该目录的 SSH 目标和生效时间段。请一起备份这些文件。会话按初始目录和创建时间匹配，未映射时仍使用托管镜像。OpenSSH 后端和远程终端加载同目录下的 `ssh_config`，可用「打开插件 SSH 配置」编辑 Kerberos 等 OpenSSH 选项。

包含 `ProxyCommand` 或多跳 `ProxyJump` 的连接需在插件的 `ssh_config` 中手动配置，并选择 OpenSSH 后端。
