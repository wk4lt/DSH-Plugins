// UI jobs outlive the initiating HTTP request. Retain the latest receipt per
// session for 30 minutes. Never re-run a write on a retry of its opaque ID.
export class TransferJobs {
  byId = new Map()
  latest = new Map()
  busy = new Map()

  get(sessionId, id) {
    const job = id ? this.byId.get(id) : this.latest.get(sessionId)
    return job && job.view.sessionId === sessionId ? { ...job.view } : null
  }

  start({ sessionId, direction, id, local }, operation) {
    if (!/^[0-9a-f]{32}$/.test(id) || typeof id !== 'string') throw Error('Invalid transfer ID')
    const old = this.get(sessionId, id)
    if (old && old.direction === direction) return old
    if (this.byId.has(id) || this.busy.has(local) || this.latest.get(sessionId)?.active) {
      throw Object.assign(Error('工作区已有任务，请先查看进度'), { httpStatus: 409 })
    }
    const controller = new AbortController()
    const view = {
      sessionId,
      id,
      direction,
      status: 'running',
      progress: { phase: 'waiting' },
      startedAt: Date.now(),
    }
    const job = { view, controller, active: true }
    this.latest.set(sessionId, job)
    this.busy.set(local, job)
    this.byId.set(id, job)
    const progress = (value) => {
      view.progress = value
    }
    job.done = Promise.resolve()
      .then(() => operation(progress, controller.signal))
      .then((result) => {
        view.result = result
        view.status = result.ok ? 'done' : 'failed'
      })
      .catch((error) => {
        view.status = controller.signal.aborted ? 'cancelled' : 'failed'
        view.error = controller.signal.aborted ? '已取消，已完成的文件保留。' : error.message
      })
      .finally(() => {
        view.finishedAt = Date.now()
        job.active = false
        this.busy.delete(local)
        job.timer = setTimeout(() => {
          this.byId.delete(id)
          if (this.latest.get(sessionId) === job) this.latest.delete(sessionId)
        }, 1800000)
        job.timer.unref?.()
      })
    return { ...view }
  }

  cancel(sessionId, id) {
    const job = this.byId.get(id)
    if (!job || job.view.sessionId !== sessionId) return null
    if (job.active && job.view.status === 'running') {
      job.view.status = 'cancelling'
      job.controller.abort(Error('已请求取消'))
    }
    return this.get(sessionId, id)
  }
  async dispose() {
    for (const job of this.busy.values()) job.controller.abort(Error('插件停止'))
    await Promise.allSettled([...this.busy.values()].map((j) => j.done))
    for (const job of this.byId.values()) clearTimeout(job.timer)
    this.byId.clear()
    this.latest.clear()
  }
}
