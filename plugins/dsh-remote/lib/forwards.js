// dsh-remote — SSH port forwarding manager (local & reverse tunnels).
//
// Local forward: listen on 127.0.0.1:<listenPort> → every connection is
// piped through the SSH channel to <targetHost>:<targetPort> on the remote.
// Reverse forward: ask the remote to listen on 127.0.0.1:<listenPort> and pipe
// incoming connections back to <targetHost>:<targetPort> on the LOCAL side
// (ssh2 `forwardIn` + the client `tcpip` event; requires AllowTcpForwarding on
// the remote sshd).
//
// Definitions persist in forwards.json; forwards become active only while the
// SSH connection is up (auto-restart on connect when `autoStart: true`), and
// every tunnel is torn down when the pool disconnects — reverse tunnels are
// never auto-restarted (they would re-expose a local port without asking).
import net from 'node:net'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { forwardOutChannel } from './pool.js'

export class ForwardManager {
  /** @param {object} pool SshPool (needs .connect() returning the ssh2 client).
   *  @param {object} [opts] - `file` (persistence) and `net` (a `node:net`
   *    compatible module, so the listener's connection handler — the path the
   *    issue #54 crash travelled — can be driven from a unit test without
   *    binding a real port). */
  constructor(pool, { file, net: netModule } = {}) {
    this.pool = pool
    this.net = netModule || net
    this.file = file || null
    this.defs = this._load()
    this.servers = new Map() // id → { server | remoteListen, sockets:Set, client, pool }
    this.clients = new Map() // pool → { client, onTcpip, onClose, machineId }
    this.attach = this.attach.bind(this)
  }

  get client() {
    return this.clients.get(this.pool)?.client || null
  }

  _load() {
    if (!this.file) return []
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8'))
      if (Array.isArray(j.defs)) return j.defs
    } catch {}
    return []
  }

  _save() {
    if (!this.file) return
    try {
      mkdirSync(path.dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ defs: this.defs }, null, 2))
    } catch {}
  }

  /** Called by a pool after a successful connect: restore autoStart tunnels for that host. */
  attach(client, { pool = this.pool, machineId = null } = {}) {
    const existing = this.clients.get(pool)
    if (existing && existing.client === client) {
      if (machineId !== null) existing.machineId = machineId
      return
    }
    if (existing) this.detach(pool)
    const onTcpip = (info, accept, reject) => this._handleTcpip(info, accept, reject, client)
    const onClose = () => this.detach(pool)
    client.on('tcpip', onTcpip)
    client.on('close', onClose)
    this.clients.set(pool, { client, onTcpip, onClose, machineId })
    for (const d of this.defs) {
      if (!d.autoStart || d.direction !== 'local' || this.servers.has(d.id)) continue
      const matchesMachine = machineId
        ? (d.machineId === machineId || (!d.machineId && pool === this.pool))
        : (!d.machineId && pool === this.pool)
      if (matchesMachine) {
        this.start(d, { pool, machineId }).catch(() => {})
      }
    }
  }

  detach(pool = this.pool) {
    const rec = this.clients.get(pool)
    for (const [id, entry] of [...this.servers.entries()]) {
      if (entry.pool === pool || (rec && entry.client === rec.client)) {
        this.stop(id)
      }
    }
    if (rec && rec.client) {
      if (rec.onTcpip) rec.client.removeListener('tcpip', rec.onTcpip)
      if (rec.onClose) rec.client.removeListener('close', rec.onClose)
    }
    this.clients.delete(pool)
  }

  detachAll() {
    for (const p of [...this.clients.keys()]) this.detach(p)
    this.stopAll()
  }

  list() {
    return this.defs.map((d) => ({
      id: d.id,
      direction: d.direction,
      listenPort: d.listenPort,
      targetHost: d.targetHost,
      targetPort: d.targetPort,
      machineId: d.machineId || null,
      autoStart: !!d.autoStart,
      active: this.servers.has(d.id),
    }))
  }

  _defId() {
    return 'fwd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
  }

  /** Create a forward definition (persisted). Does NOT start it. */
  define({ direction = 'local', listenPort, targetHost, targetPort, autoStart = false, machineId } = {}) {
    const d = {
      id: this._defId(),
      direction: direction === 'reverse' ? 'reverse' : 'local',
      listenPort: Number(listenPort),
      targetHost: String(targetHost || '127.0.0.1'),
      targetPort: Number(targetPort),
      autoStart: !!autoStart,
      machineId: machineId || null,
    }
    this.defs.push(d)
    this._save()
    return d
  }

  remove(id) {
    this.stop(id)
    const i = this.defs.findIndex((d) => d.id === id)
    if (i >= 0) { this.defs.splice(i, 1); this._save(); return true }
    return false
  }

  async start(def, { pool = this.pool, machineId = null } = {}) {
    const d = this.defs.find((x) => x.id === def.id) || def
    if (this.servers.has(d.id)) return { ok: true, active: true }
    const targetPool = pool || this.pool
    const targetMachineId = machineId || d.machineId || null
    let client = await targetPool.connect()
    const attached = this.clients.get(targetPool)
    if (!attached || attached.client !== client) {
      this.attach(client, { pool: targetPool, machineId: targetMachineId })
    }
    const live = this.clients.get(targetPool)
    if (live && live.client) client = live.client
    try {
      if (d.direction === 'reverse') {
        await this._startReverse(d, client, targetPool)
      } else {
        await this._startLocal(d, client, targetPool)
      }
      return { ok: true, active: true }
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) }
    }
  }

  _startLocal(d, client, pool) {
    return new Promise((resolve, reject) => {
      const server = this.net.createServer((socket) => {
        // ssh2's forwardOut reports a dead connection by THROWING
        // (`if (!this._sock || !isWritable(this._sock)) throw new Error('Not
        // connected')`) and never calls the callback, so a callback-only error
        // path cannot guard this call. Uncaught, the throw escapes net.Server's
        // connection handler and kills the whole host process — the exact fatal
        // stack of issue #54, found in WebAttach and reachable here too for a
        // user-defined local forward. `attach()` does register a `close`
        // listener that calls stopAll(), but a request can arrive in the window
        // between the connection dying and that event.
        forwardOutChannel(client, { dstHost: d.targetHost, dstPort: d.targetPort }).then((channel) => {
          socket.pipe(channel)
          channel.pipe(socket)
          const kill = () => { try { socket.destroy() } catch {}; try { channel.close() } catch {} }
          socket.on('error', kill)
          channel.on('error', kill)
          socket.on('close', kill)
          channel.on('close', kill)
        }).catch(() => {
          // A dead tunnel is a UI state, not a reason to exit.
          try { socket.destroy() } catch { /* already gone */ }
        })
      })
      server.on('error', (e) => reject(new Error(`本地转发 ${d.listenPort} 启动失败: ${e.message}`)))
      server.listen(d.listenPort, '127.0.0.1', () => {
        this.servers.set(d.id, { kind: 'local', server, sockets: new Set(), client, pool })
        resolve()
      })
    })
  }

  _startReverse(d, client, pool) {
    // The system-OpenSSH backend (issue #51) cannot do ssh2's two-phase
    // `forwardIn` + `tcpip`: the `ssh -R` CLI needs the final target as an
    // argument, so it exposes `reverseForward()` instead. Prefer it when
    // present — otherwise every reverse tunnel would fail on that backend.
    if (typeof client.reverseForward === 'function') {
      return client.reverseForward({
        bindHost: '127.0.0.1',
        listenPort: d.listenPort,
        targetHost: d.targetHost,
        targetPort: d.targetPort,
      }).then((handle) => {
        this.servers.set(d.id, { kind: 'reverse-cli', handle, client, pool })
      }).catch((err) => {
        throw new Error(`远端监听 ${d.listenPort} 失败: ${(err && err.message) || err}`)
      })
    }
    return new Promise((resolve, reject) => {
      // ssh2 calls the remote TCP listen API `forwardIn` (NOT openssh_forwardIn,
      // which in ssh2 >= 1.16 is stream-local only).
      if (typeof client.forwardIn !== 'function') {
        return reject(new Error('此 ssh2 版本不支持反向转发 (forwardIn)'))
      }
      client.forwardIn('127.0.0.1', d.listenPort, (err) => {
        if (err) return reject(new Error(`远端监听 ${d.listenPort} 失败: ${(err && err.message) || err}`))
        this.servers.set(d.id, { kind: 'reverse', sockets: new Set(), client, pool })
        resolve()
      })
    })
  }

  _handleTcpip(info, accept, reject, client) {
    // Only the ssh2 backend reaches here: `ssh -R` handles the remote listener
    // and its targets entirely inside the CLI, so a 'reverse-cli' entry never
    // produces a 'tcpip' event.
    for (const entry of this.servers.values()) {
      if (entry.kind === 'reverse' && (!client || entry.client === client) && Number(info.destPort) === Number(this._defFor(entry).listenPort)) {
        const channel = accept()
        const socket = this.net.connect({ host: this._defFor(entry).targetHost, port: this._defFor(entry).targetPort })
        socket.pipe(channel)
        channel.pipe(socket)
        entry.sockets.add(socket)
        const kill = () => {
          try { socket.destroy() } catch {}
          try { channel.close() } catch {}
          entry.sockets.delete(socket)
        }
        socket.on('error', kill)
        channel.on('error', kill)
        socket.on('close', kill)
        return
      }
    }
    reject()
  }

  _defFor(entry) {
    for (const d of this.defs) {
      if (this.servers.has(d.id) && this.servers.get(d.id) === entry) return d
    }
    return { listenPort: 0, targetHost: '127.0.0.1', targetPort: 0 }
  }

  stop(id) {
    const entry = this.servers.get(id)
    if (!entry) return
    try {
      if (entry.kind === 'local') {
        entry.server.close()
        for (const s of entry.sockets) { try { s.destroy() } catch {} }
      } else if (entry.kind === 'reverse-cli') {
        // The `ssh -R` child IS the tunnel: killing it closes the remote listener.
        if (entry.handle && typeof entry.handle.close === 'function') entry.handle.close()
      } else if (entry.client && typeof entry.client.unforwardIn === 'function') {
        const d = this._defFor(entry)
        entry.client.unforwardIn('127.0.0.1', d.listenPort, () => {})
      }
    } catch {}
    this.servers.delete(id)
  }

  stopAll() {
    for (const id of [...this.servers.keys()]) this.stop(id)
  }
}
