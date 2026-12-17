import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export const scopeOf = ({url,token}) => hash(new URL(url).origin+'\n'+(token||''))
export const cacheRoot = () => process.env.DSH_STUDIO_CACHE || join(
  process.platform==='win32' ? process.env.LOCALAPPDATA || join(homedir(),'AppData','Local') :
  process.platform==='darwin' ? join(homedir(),'Library','Caches') :
  process.env.XDG_CACHE_HOME || join(homedir(),'.cache'), 'DSH Studio')

export function assert(ok,msg){if(!ok)throw Error(msg)}
const validRef=r=>/^[a-f0-9]{64}$/.test(r?.sha)&&Number.isSafeInteger(r.size)&&r.size>=0&&r.size<=64*1024*1024
export function checkSnapshot(s){
  assert(s.version===1&&Number.isSafeInteger(s.revision)&&Array.isArray(s.assets)&&s.assets.length<=500,'不支持的快照')
  const ids=new Map(s.assets.map(a=>[a.id,a.type]))
  assert(ids.size===s.assets.length,'资产 ID 重复')
  for(const a of s.assets){
    assert(/^[\w-]+$/.test(a.id)&&typeof a.name==='string'&&['Skill','Agent','Workflow','Context'].includes(a.type),'资产损坏')
    if(a.type==='Skill'){
      assert(a.files.some(f=>f.path===a.entry)&&a.files.every(f=>validRef(f)&&typeof f.path==='string'),'技能文件清单异常')
    }else assert(typeof a.content==='string','缺失资产正文')
    if(a.type==='Agent')assert(a.contexts.every(i=>ids.get(i)==='Context')&&a.skills.every(i=>ids.get(i)==='Skill'),'专家引用无效')
    if(a.type==='Workflow'){
      const seen=new Set(['$task'])
      assert(a.steps.length>0,'流程为空')
      for(const step of a.steps){
        assert(ids.get(step.agent)==='Agent'&&step.inputs.every(i=>seen.has(i))&&typeof step.instruction==='string','步骤引用无效')
        if(step.output){assert(!seen.has(step.output),'产物重复');seen.add(step.output)}
      }
    }
  }
  return s
}

export class Cache {
  constructor(dir=cacheRoot(),limit=Number(process.env.DSH_STUDIO_CACHE_MB||1024)*1024*1024){
    assert(Number.isFinite(limit)&&limit>0,'缓存容量无效')
    this.limit=limit
    mkdirSync(dir,{recursive:true,mode:0o700})
    const db=this.db=new DatabaseSync(join(dir,'studio.db'))
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA auto_vacuum=FULL;
      CREATE TABLE IF NOT EXISTS blobs(scope TEXT,sha TEXT,bytes BLOB,PRIMARY KEY(scope,sha));
      CREATE TABLE IF NOT EXISTS versions(scope TEXT,sha TEXT,rev INTEGER,PRIMARY KEY(scope,sha));
      CREATE TABLE IF NOT EXISTS refs(scope TEXT,version TEXT,sha TEXT,PRIMARY KEY(scope,version,sha));
      CREATE TABLE IF NOT EXISTS pins(scope TEXT,sid TEXT,version TEXT,ids TEXT,PRIMARY KEY(scope,sid));`)
  }
  latest(scope){return this.db.prepare('SELECT sha,rev FROM versions WHERE scope=? ORDER BY rowid DESC LIMIT 1').get(scope)}
  stats(){
    return {...this.db.prepare('SELECT count(*) objects,coalesce(sum(length(bytes)),0) bytes FROM blobs').get(),limit:this.limit}
  }
  bytes(scope,sha){
    const row=this.db.prepare('SELECT bytes FROM blobs WHERE scope=? AND sha=?').get(scope,sha)
    assert(row&&hash(row.bytes)===sha,'缺少缓存文件或校验失败，请同步')
    return Buffer.from(row.bytes)
  }
  snapshot(scope,sha){return JSON.parse(this.bytes(scope,sha).toString())}
  selection(scope,sid){
    const p=this.db.prepare('SELECT * FROM pins WHERE scope=? AND sid=?').get(scope,sid)
    return p?{version:p.version,ids:JSON.parse(p.ids)}:{version:this.latest(scope)?.sha,ids:[]}
  }
  pin(scope,sid,version,ids){
    if(!ids.length)return this.db.prepare('DELETE FROM pins WHERE scope=? AND sid=?').run(scope,sid)
    const r=this.db.prepare('INSERT OR REPLACE INTO pins SELECT scope,?,sha,? FROM versions WHERE scope=? AND sha=?').run(sid,JSON.stringify(ids),scope,version)
    assert(r.changes,'资产版本已变化，请刷新')
  }
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE')
    try{const out=fn();this.db.exec('COMMIT');return out}
    catch(e){this.db.exec('ROLLBACK');throw e}
  }
  prune(keep=1){
    // Preserve the current version of each origin and every explicit session pin.
    this.db.prepare(`DELETE FROM versions WHERE rowid IN
      (SELECT rowid FROM (SELECT rowid,row_number() OVER(PARTITION BY scope ORDER BY rowid DESC) n FROM versions) WHERE n>?)
      AND NOT EXISTS(SELECT 1 FROM pins WHERE pins.scope=versions.scope AND pins.version=versions.sha)`).run(keep)
    this.db.exec(`DELETE FROM refs WHERE NOT EXISTS(SELECT 1 FROM versions WHERE scope=refs.scope AND sha=refs.version);
      DELETE FROM blobs WHERE NOT EXISTS(SELECT 1 FROM refs WHERE scope=blobs.scope AND sha=blobs.sha)`)
    return this.stats()
  }
  async sync(config){
    const scope=scopeOf(config), start=this.latest(scope)?.sha
    const get=async(path,max)=>{
      const res=await fetch(new URL('/api/v1/'+path,config.url),{redirect:'error',signal:AbortSignal.timeout(30000),
        headers:config.token?{Authorization:'Bearer '+config.token}:{}})
      assert(res.ok,res.status===404?'请先在资产中心发布版本':'同步失败 HTTP '+res.status)
      let size=0,parts=[]
      for await(const part of res.body){
        size+=part.length;assert(size<=max,'下载长度异常');parts.push(part)
      }
      return Buffer.concat(parts)
    }
    const m=JSON.parse(await get('manifest',4096))
    assert(validRef(m),'版本清单无效')
    const pending=new Map(),refs=new Set()
    let total=0
    const load=async ref=>{
      if(refs.has(ref.sha))return
      refs.add(ref.sha);total+=ref.size
      assert(total<=Math.min(this.limit,192*1024*1024),'资产超过缓存容量')
      try{return this.bytes(scope,ref.sha)}catch{}
      const b=await get('objects/'+ref.sha,ref.size)
      assert(b.length===ref.size&&hash(b)===ref.sha,'下载校验失败，保留旧版本')
      pending.set(ref.sha,b)
      return b
    }
    const snap=checkSnapshot(JSON.parse(await load(m)))
    assert(snap.revision===m.revision,'版本不一致')
    for(const a of snap.assets)if(a.type==='Skill')for(const f of a.files)await load(f)
    return this.transaction(()=>{
      assert(this.latest(scope)?.sha===start,'其他窗口已完成同步，请刷新')
      for(const [sha,b] of pending)this.db.prepare('INSERT OR REPLACE INTO blobs VALUES(?,?,?)').run(scope,sha,b)
      this.db.prepare('INSERT OR REPLACE INTO versions VALUES(?,?,?)').run(scope,m.sha,m.revision)
      for(const sha of refs){
        assert(this.db.prepare('SELECT 1 FROM blobs WHERE scope=? AND sha=?').get(scope,sha),'缓存发生变化，请重试')
        this.db.prepare('INSERT OR IGNORE INTO refs VALUES(?,?,?)').run(scope,m.sha,sha)
      }
      if(this.prune(2).bytes>this.limit)assert(this.prune().bytes<=this.limit,'已有会话占用缓存，请释放或扩容')
      return {revision:m.revision,downloaded:pending.size,...this.stats()}
    })
  }
}
