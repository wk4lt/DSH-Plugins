# 已知问题与修复记录

初始审查日期：2026-11-09（基线 `5bf63a8`）。
最新核对与修复日期：2027-01-01（基于 `ce85b9a` 后的修复）。

## P1

### BUG-001：同步可能静默覆盖本地修改

- 状态：已随架构改版消除。
- 说明：`plugins/dsh-remote/lib/sync.js` 已重写为显式全量覆盖传输（`transferTree`），移除了基于文件大小与秒级时间戳的自动双向冲突判断。

### BUG-002：编辑截断的大文件会丢失尾部内容

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/client.js`（`RemoteFileTab`）。
- 修复：`startEdit()` 与编辑按钮的 `disabled` 条件均增加了 `data.truncated` 检查，截断预览保持只读，避免保存时截断覆盖远端文件。

### BUG-003：下载文件可以写出本地映射目录

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/routes-fs.js`、`plugins/dsh-remote/lib/index.js`（`rw_download`）、`plugins/dsh-remote/lib/sync.js`。
- 修复：`/dsh-remote/fs` 下载与 `rw_download` 默认目标均拒绝 POSIX 路径中的反斜杠，使用 `relPathUnder()` 计算相对路径，并通过 `localDownloadPath()` 与 `downloadFile()` 逐段校验名称、符号链接及目标类型。

### BUG-004：`rw_push` 缺少沙箱权限检查

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/index.js`（`rw_push` 与 `/dsh-remote/sync-workspace`）。
- 修复：`rw_push` 工具在非 `dryRun` 写入前调用 `requireRemoteSandbox(exec, 'write', { tool: name, path: b.ws })`，`read-only` 会话下拒绝覆盖远端；`dryRun` 预览保持只读统计。

### BUG-005：`rw_move` 没有检查目标路径权限

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/index.js`（`rw_move` 及其他 `rw_*` 写入工具）。
- 修复：先通过 `resolveRemoteArg()` 解析源路径与目标路径，再分别对解析后的最终路径调用 `requireRemoteSandbox()`。

### BUG-006：沙箱策略解析异常后回退为全部权限

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/index.js`（`sandboxModeFor`）。
- 修复：区分“未挂载 `sandboxPolicy` 服务”（沿用配置兜底）与“存在策略服务但解析异常或返回非法模式”（fail-closed 返回 `read-only`）。

### BUG-007：会话端口转发使用另一台活动主机

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/forwards.js`、`plugins/dsh-remote/lib/index.js`（`rw_forward`、`poolForMachine`、`/dsh-remote/forwards`）。
- 修复：`ForwardManager` 改为按连接池与 `machineId` 跟踪隧道生命周期；`rw_forward` 通过 `requireMachine()` 绑定到当前会话所属主机与连接池，按主机归属隔离创建、查询、启动、移除和断线清理。

### BUG-008：无法解析的会话 ID 回退到活动主机

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/index.js`（`resolveRequestBinding`）。
- 修复：携带 `sessionId` 但无法解析对应 `cwd` 时直接返回 404（`SESSION_NOT_FOUND`），不再回退到全局活动主机。

## P2

### BUG-009：Windows 远端工作区子路径被错误拒绝

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/remote-sandbox.js`（`isInsideRemote`）。
- 修复：按 Windows 盘符/UNC（反斜杠 + 大小写不敏感）与 POSIX（正斜杠）分别执行边界感知的子路径判定，修复 `D:\project\src\app.js` 等 Windows 远端路径被误拒的问题。

### BUG-010：映射模式单文件下载到托管镜像而非 checkout

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/index.js`（`rw_download`）。
- 修复：默认下载目录优先使用 `b.mirrorDir`，并改用 `relPathUnder(ws, p)` 替代前缀字符串截取，避免 `/project` 误匹配 `/project2/...`。

### BUG-011：`rw_sync` 的深度参数未传入底层

- 状态：已随架构改版消除。
- 说明：新版 `rw_sync` 与 `transferTree` 已取消 `depth` / `maxDepth` 深度上限，改为遍历完整目录树。

### BUG-012：同步读写失败被静默吞掉

- 状态：已修复。
- 位置：`plugins/dsh-remote/lib/sync.js`、`plugins/dsh-remote/lib/index.js`、`plugins/dsh-remote/lib/routes-fs.js`。
- 修复：`transferTree` 将目录读取与单文件传输失败统一记录到 `stats.errors`，并在工具返回和 HTTP 响应中汇总上报错误计数与明细。
