import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectStore } from '../lib/studio.js'

test('overview tracks changed assets only, supports old drafts and keeps metadata private', t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'studio-overview-'))
  t.after(() => rmSync(dataDir, { recursive: true, force: true }))
  const store = projectStore(dataDir)
  const assets = ['a','b'].map(id => ({type:'Context', auto:false, id, name:id, content:id, folder:'test'}))
  const db = store.create({ name:'demo', assets })
  const p = store.project(db.id)
  assert.equal(db.activity.length, 2)
  delete db.activity
  p.save(db)
  const old = p.current()
  assert.equal(old.activity, undefined)
  const updated = structuredClone(old)
  updated.assets[1].content = 'edit'
  updated.revision++
  p.save(updated, old.assets)
  assert.deepEqual(updated.activity.map(([id]) => id), ['b'])
  const time = updated.activity[0][1]
  assert.ok(time>0)
  const newDraft = structuredClone(updated)
  newDraft.assets.reverse()
  newDraft.revision++
  p.save(newDraft, updated.assets)
  assert.deepEqual(newDraft.activity, [['b', time]])
  const release = p.publish(newDraft, {})
  assert.ok(!('activity' in release))
  assert.deepEqual(p.snapshot(p.find(1)).assets, newDraft.assets)
  p.save({...newDraft, assets: [assets[0]]}, newDraft.assets)
  assert.deepEqual(p.current().activity, [])
})
