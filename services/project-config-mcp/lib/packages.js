import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib'
import { createHash } from 'node:crypto'

export const digest = (b) => createHash('sha256').update(b).digest('hex')
function check(ok) {
  if (!ok) throw Error('压缩包损坏、文件路径异常或超过解压限制')
}
const decode = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b)

// Browser directory paths include the selected root. Keep paths as catalog
// labels only. The object store never resolves these against local disk.
export function folderFiles({ paths, directory }) {
  const files = new Map(), names = new Set(paths)
  let root, entry, total = 0
  for (const [i, path] of paths.entries()) {
    if (typeof path !== 'string' || path.length >= 512 || /[\\:\x00-\x1f\x7f]/.test(path))
      throw Error('Skill 文件路径无效')
    const parts = path.split('/')
    if (parts.length < 2 || parts.some((p) => !p.trim() || p === '.' || p === '..'))
      throw Error('请使用从 Skill 文件夹开始的相对路径')
    root ??= parts[0]
    if (parts[0] !== root) throw Error('每次只能上传一个 Skill 文件夹')
    if (parts.at(-1) === 'SKILL.md') {
      if (parts.length !== 2 || entry) throw Error('只允许在所选文件夹根目录放置一个 SKILL.md')
      entry = path
    }
    if (files.has(path)) throw Error('文件路径重复或与目录冲突')
    for (let j = path.indexOf('/'); j >= 0; j = path.indexOf('/', j + 1)) {
      const parent = path.slice(0, j)
      if (names.has(parent)) throw Error('文件和目录同名')
    }
    const encoded = directory[i]
    if (typeof encoded !== 'string' || encoded.length > 4 * Math.ceil(16 * 1024 * 1024 / 3))
      throw Error('文件格式无效或单文件超过 16 MiB')
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.toString('base64') !== encoded) throw Error('文件内容格式错误')
    total += bytes.length
    if (total > 16 * 1024 * 1024) throw Error('Skill 文件夹合计不能超过 16 MiB')
    files.set(path, bytes)
  }
  if (!entry) throw Error('所选文件夹根目录缺少 SKILL.md')
  const raw = files.get(entry)
  if (raw.length > 450000) throw Error('SKILL.md 不能超过 450000 字节')
  let content
  try { content = decode(raw).trim() } catch { throw Error('SKILL.md 必须是 UTF-8 文本') }
  if (!content || raw.includes(0)) throw Error('SKILL.md 必须是非空的 UTF-8 文本')
  return { files, entry, content }
}

// Never write archive paths to the filesystem. All storage keys are digests.
export function unpack(zip) {
  const b = Buffer.from(zip, 'base64'),
    u16 = (p) => b.readUInt16LE(p),
    u32 = (p) => b.readUInt32LE(p)
  check(b.length <= 16 * 1024 * 1024 && u32(0) === 0x04034b50)
  let end = b.length - 22
  while (end >= 0 && u32(end) !== 0x06054b50) end--
  check(end >= 0 && end + 22 + u16(end + 20) === b.length && u32(end + 4) === 0 && u16(end + 10) <= 2048)
  const files = new Map(),
    start = u32(end + 16)
  let pos = start,
    total = 0
  for (let i = 0; i < u16(end + 10); i++) {
    check(u32(pos) === 0x02014b50 && !(u16(pos + 8) & 1))
    const method = u16(pos + 10),
      crc = u32(pos + 16),
      size = u32(pos + 20),
      length = u32(pos + 24),
      n = u16(pos + 28),
      off = u32(pos + 42)
    const path = decode(b.subarray(pos + 46, pos + 46 + n))
    pos += 46 + n + u16(pos + 30) + u16(pos + 32)
    check(
      path.length < 512 &&
        !/[\\:\x00-\x1f]/.test(path) &&
        !path
          .replace(/\/$/, '')
          .split('/')
          .some((x) => !x || x === '.' || x === '..'),
    )
    check(u32(off) === 0x04034b50 && u16(off + 8) === method && [0, 8].includes(method))
    const begin = off + 30 + u16(off + 26) + u16(off + 28)
    check(begin + size <= start && decode(b.subarray(off + 30, off + 30 + u16(off + 26))) === path)
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || path.endsWith('.DS_Store')) continue
    total += length
    check(!files.has(path) && length <= 16 * 1024 * 1024 && total <= 64 * 1024 * 1024)
    const raw = b.subarray(begin, begin + size)
    const bytes = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(length, 1) })
    check(bytes.length === length && crc32(bytes) === crc)
    files.set(path, bytes)
  }
  const entries = [...files.keys()].filter((p) => /^(?:[^/]+\/)?SKILL\.md$/.test(p))
  check(
    pos === end &&
      entries.length === 1 &&
      [...files.keys()].every((p) => p.startsWith(entries[0].slice(0, -8))),
  )
  const entry = entries[0],
    content = decode(files.get(entry)).trim()
  check(content && files.get(entry).length <= 450000)
  return { files, entry, content }
}

// Legacy releases stored only the unpacked objects. Rebuild the ZIP entirely
// in memory, preserving paths and bytes. The regular draft validator reopens it.
export function pack(files) {
  const entries = [],
    directory = []
  let offset = 0,
    size = 0
  for (const [path, bytes] of files) {
    const name = Buffer.from(path)
    const compressed = deflateRawSync(bytes)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc32(bytes), 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    entries.push(local, name, compressed)
    directory.push(central, name)
    offset += local.length + name.length + compressed.length
    size += central.length + name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...entries, ...directory, end]).toString('base64')
}
