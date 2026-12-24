import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepare, restore } from '../context.js'
import { hash } from '../cache.js'
import { previewDescription, skillInfo } from '../native-skills.js'

const asset = {
  type: 'Skill', id: 's', name: '协议检查', folder: 'POTB',
  description: '>-', frontmatter: 'name: proto-check\ndescription: >-\n  proto-check · 对比协议，\n  核对 XML 字段。\n',
  entry: 'SKILL.md', files: [{ path: 'SKILL.md', sha: 'body' }],
}
function fixture(assets) {
  const bytes = Buffer.from(JSON.stringify({ version: 2, project: 'p', revision: 5, assets }))
  const manifest = { id: 'p', revision: 5, sha: hash(bytes) }
  const read = (_, ref) => { assert.equal(ref, manifest); return bytes }
  return { cache: { bytes: read, object: (_, id, ref) => read(id, ref) }, session: { manifest, ids: [] } }
}
test('unselected skills preview from the catalog online and offline without loading a body', async () => {
  const { cache, session } = fixture([asset, { ...asset, id: 'bad', frontmatter: 'name: [broken' }])
  const result = await prepare(cache, session)
  assert.equal(result.assets[0].description, '对比协议， 核对 XML 字段。')
  assert.equal(result.assets[1].description, '')
  assert.deepEqual(result.skills, [])
  assert.deepEqual(result.blocks, [])
  assert.deepEqual(result.refs, [session.manifest.sha])
  assert.ok(!('frontmatter' in result.assets[0]) && !('files' in result.assets[0]))
  assert.deepEqual(restore(cache, session).assets, result.assets)
  const selected = await prepare(cache, { ...session, ids: ['s'] })
  assert.equal(selected.skills[0].skill.description, result.assets[0].description)
  const next = fixture([{ ...asset, frontmatter: 'description: 新版本' }])
  assert.equal((await prepare(next.cache, next.session)).assets[0].description, '新版本')
})
test('preview strips duplicate names, respects quotes and handles missing descriptions', () => {
  assert.equal(previewDescription({ ...asset, frontmatter: 'description: "协议检查：检查 A: B"' }), '检查 A: B')
  assert.equal(previewDescription({name:'a', description:'a'}),'')
  assert.equal(previewDescription({name:'a', description:'旧版简介'}),'旧版简介')
})
test('long text is bounded for display only, preserving native skill discovery', () => {
  const description = '测试'.repeat(300)
  const value = { ...asset, frontmatter: 'name: proto-check\ndescription: ' + description }
  assert.equal(previewDescription(value), description.slice(0,359) + '…')
  assert.equal(skillInfo(value).description, description)
})
