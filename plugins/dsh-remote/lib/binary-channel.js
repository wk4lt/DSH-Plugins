// Keep SSH binary channels isolated from terminal decoding, PTYs and log truncation.
export function binaryChannel(owner, input, output, stderr, stop) {
  let diagnostic = ''
  stderr.on('data', (chunk) => {
    diagnostic = (diagnostic + chunk.toString()).slice(-2000)
  })
  const closed = new Promise((resolve, reject) => {
    owner.once('close', (code, signal) =>
      code === 0
        ? resolve()
        : reject(new Error(diagnostic.trim() || 'SSH exit ' + (signal || code || 'disconnected'))),
    )
    for (const stream of new Set([owner, input, output, stderr])) stream.on('error', reject)
  })
  closed.catch(() => {}) // May reject before the caller has wired the pipelines.
  return { input, output, closed, stop, diagnostic: () => diagnostic.trim() }
}
