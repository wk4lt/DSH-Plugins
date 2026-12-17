import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createProjectConfigServer} from '../../../services/project-config-mcp/server.js'
import {Cache,scopeOf} from '../cache.js'
import {resolve,readSkill} from '../context.js'
import {studio} from '../index.js'
import {Session,SESSION_FORMAT_VERSION} from '@deepseek-ai/dsh-session'
import {unpack} from '../../../services/project-config-mcp/lib/packages.js'
const zip=readFileSync(new URL('../../../services/project-config-mcp/public/app.js',import.meta.url),'utf8').match(/const sampleZip='([^']+)'/)[1]
const skill=unpack(zip)
const pkg={type:'Skill',id:'review',name:'cpp-code-review',folder:'公共',content:skill.content,paths:[...skill.files.keys()],zip}
async function setup(t){
 const home=mkdtempSync(join(tmpdir(),'studio-'))
 const srv=await createProjectConfigServer({host:'127.0.0.1',port:0,dataDir:home,adminToken:'admin',mcpToken:'reader'})
 const cache=new Cache(join(home,'cache'))
 let stopped=false
 const stop=async()=>{if(!stopped){stopped=true;await srv.close()}}
 t.after(async()=>{await stop();cache.db.close();rmSync(home,{recursive:true,force:true})})
 const call=async(path,body,token='admin')=>{
  const r=await fetch(srv.url+'/api/v1/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body&&JSON.stringify(body)})
  return {status:r.status,...await r.json()}
 }
 const cfg={url:srv.url,token:'reader'},scope=scopeOf(cfg)
 const assets=(await call('assets')).assets
 assets.push(pkg)
 const published=async revision=>{
  const saved=await call('assets',{assets,revision})
  assert.equal(saved.status,200,saved.error)
  const m=await call('publish',{revision:saved.revision})
  assert.equal(m.status,200,m.error)
  return m
 }
 return {cache,home,call,cfg,scope,assets,published,stop}
}
function runtime(env){
 const parents=new Map(['A','B'].map(id=>[id,{id,status:'idle',model:{current:()=>undefined},
  session:Session.create(id,undefined,{version:SESSION_FORMAT_VERSION,id,createdAt:1,cwd:env.home,isSeeded:false})}]))
 const prompts={},calls=[],children=[]
 let tool,when
 const ctx={logger:console,agents:{get:id=>parents.get(id),async create(opts){
  const a={id:opts.sessionId,followup(msg){calls.push({user:msg.content[0].text,system:prompts.section.text({agent:a}),id:a.id})},async whenIdle(){},
   session:{snapshotEvents:()=>[{type:'turn/end',data:{reason:{kind:'completed'}}}],deriveMessages:()=>[{role:'assistant',content:[{type:'text',text:'result-'+calls.length}]}]}}
  children.push(opts)
  return {agent:a,dispose:async()=>{}}
 }},systemPrompt:{section:s=>prompts.section=s,context:s=>prompts.context=s},tools:{register:(t,c)=>{tool=t;when=c.when}}}
 const api=studio(ctx,env.cache,env.home,()=>env.cfg)
 const op=(action,sessionId='A',fields={})=>api.handle({action,sessionId,...fields})
 const select=async(ids,id='A')=>op('select',id,{version:(await op('view',id)).version,ids})
 const settle=async()=>{for(const c of api.runs.active.values())await c.done}
 return {api,parents,prompts,calls,children,tool,when,op,select,settle,ctx}
}
test('draft authentication, version conflicts, missing references and optional outputs',async t=>{
 const {call,assets,cfg,cache}=await setup(t)
 assert.equal((await call('assets',null,'reader')).status,401)
 assert.equal((await call('publish',{revision:1},'reader')).status,401)
 assert.equal((await call('publish',{revision:77})).status,409)
 await assert.rejects(cache.sync(cfg),/发布版本/)
 const steps=assets.find(x=>x.id==='standard').steps
 steps.at(-1).output=''
 assert.equal((await call('validate',{assets})).status,200)
 steps[0].output=''
 assert.equal((await call('validate',{assets})).status,400)
 assert.throws(()=>unpack('AAAA'))
})
test('sync once, reuse files, reject corrupt updates, protect pins, offline reads',async t=>{
 const e=await setup(t),{cache,scope,cfg,home}=e
 const m=await e.published(1)
 await assert.rejects(cache.sync({...cfg,token:'bad'}),/401/)
 assert.equal((await cache.sync(cfg)).revision,2)
 assert.equal((await cache.sync(cfg)).downloaded,0)
 const r=runtime(e);await r.select(['dev-b','device','stream','review'])
 const m2=await e.published(2)
 assert.equal((await cache.sync(cfg)).downloaded,1)
 assert.equal((await r.op('view')).revision,2)
 assert.equal((await r.op('view','B')).revision,3)
 cache.transaction(()=>cache.prune())
 assert.equal(cache.snapshot(scope,m.sha).revision,2)
 const bad=await e.published(3)
 writeFileSync(join(home,'studio','objects',bad.sha),'x')
 await assert.rejects(cache.sync(cfg),/校验/)
 assert.equal(cache.latest(scope).sha,m2.sha)
 await e.stop()
 await assert.rejects(cache.sync(cfg))
 const a=r.parents.get('A'),b=r.parents.get('B')
 const ctx=r.api.active(a)
 assert.equal(ctx.contexts.length,2)
 assert.equal(ctx.skills.length,2)
 assert.equal(r.when({agent:a}),true)
 assert.equal(r.when({agent:b}),false)
 assert.equal(r.prompts.section.text({agent:b}),'')
 assert.match(r.prompts.context.text({agent:a}),/32 MB/)
 assert.doesNotMatch(r.prompts.section.text({agent:a}),/审查步骤/)
 assert.match(readSkill(cache,ctx,{id:'review'}),/审查步骤/)
 assert.match(readSkill(cache,ctx,{id:'review',path:'cpp-code-review/scripts/check.py'}),/def review/)
 assert.throws(()=>readSkill(cache,ctx,{id:'review',path:'../secret'}))
 assert.throws(()=>readSkill(cache,r.api.active(b),{id:'review'}))
 await r.select([]);cache.transaction(()=>cache.prune())
 assert.throws(()=>cache.snapshot(scope,m.sha))
})
test('single Agent, standalone Skill, no selection, isolation and exclusive workflow',async t=>{
 const e=await setup(t);await e.published(1);await e.cache.sync(e.cfg)
 const r=runtime(e)
 await r.select(['review'],'A');await r.select(['req'],'B')
 assert.equal(r.api.active(r.parents.get('A')).agent,undefined)
 assert.equal(r.api.active(r.parents.get('B')).agent.id,'req')
 await assert.rejects(r.select(['req','qa']))
 await assert.rejects(r.select(['standard','review']))
 assert.equal(runtime(e).api.active(r.parents.get('A')).skills[0].id,'review')
 await r.select([]);assert(!r.api.active(r.parents.get('A')))
})
test('four isolated agents, approval restart and explicit-only handoff',async t=>{
 const e=await setup(t);await e.published(1);await e.cache.sync(e.cfg)
 const r=runtime(e);await r.select(['standard'])
 await r.op('start','A',{task:'用户原始需求'})
 await r.settle()
 const {run}=await r.op('view')
 assert.equal(run.status,'waiting',run.error)
 assert.equal(r.calls.length,2)
 assert.doesNotMatch(r.calls[1].user,/用户原始需求/)
 await assert.rejects(r.select(['qa']))
 const next=runtime(e)
 await next.op('approve','A',{runId:run.id,index:1,text:'人工修订设计'})
 await next.settle()
 assert.equal((await next.op('view')).run.status,'completed')
 assert.match(next.calls[0].user,/人工修订设计/)
 assert.doesNotMatch(next.calls[1].user,/人工修订设计/)
 assert.match(next.calls[1].user,/用户原始需求/)
 assert.equal(new Set([...next.calls,...r.calls].map(c=>c.id)).size,4)
 assert.equal(next.api.runs.children.size,0)
})
test('retry failed step, cancel waiting and enforce cache quota',async t=>{
 const e=await setup(t);await e.published(1);e.cache.limit=3
 await assert.rejects(e.cache.sync(e.cfg),/容量/)
 e.cache.limit=10000000;await e.cache.sync(e.cfg)
 const r=runtime(e);await r.select(['standard'])
 const create=r.ctx.agents.create;r.ctx.agents.create=()=>{throw Error('no model')}
 await r.op('start','A',{task:'hi'});await r.settle()
 const {run}=await r.op('view')
 assert.equal(run.status,'failed')
 r.ctx.agents.create=create
 await r.op('retry','A',{runId:run.id,index:0});await r.settle()
 assert.equal((await r.op('view')).run.status,'waiting')
 assert.equal((await r.op('cancel')).run.status,'cancelled')
})

test('DSH rc.1 native prompt, context and scoped tool visibility', async t=>{
 const {Context}=await import('@deepseek-ai/cordis')
 const {default:SystemPrompt,renderPrompt,renderContextSnapshot}=await import('@deepseek-ai/dsh-system-prompt')
 const {default:Tools,projectToolSchema}=await import('@deepseek-ai/dsh-tools')
 const host=new Context()
 await host.plugin(SystemPrompt,{})
 await host.plugin(Tools,{})
 host.tools.setExecutor({name:'test',describe:defs=>({schemas:defs.map(d=>projectToolSchema(d,true))})})
 const e=await setup(t)
 e.assets.find(a=>a.id==='device').content+=' {{literal}}'
 await e.published(1);await e.cache.sync(e.cfg)
 const r=runtime(e)
 await r.select(['dev-b','review'])
 studio({agents:r.ctx.agents,systemPrompt:host.systemPrompt,tools:host.tools},e.cache,e.home,()=>e.cfg)
 for(const agent of r.parents.values()){
   const signal=new AbortController().signal
   const toolSet=await host.tools.resolve({agent,signal})
   const assembled=await host.systemPrompt.assemble({agent,scope:agent,signal,toolSet})
   assert.equal(renderPrompt(assembled).includes('cpp-code-review'),agent.id==='A')
   assert.equal(renderContextSnapshot(assembled).includes('{{literal}}'),agent.id==='A')
   assert.equal(assembled.tools.some(x=>x.name==='studio_read_skill'),agent.id==='A')
   if(agent.id==='A'){
     const tool=toolSet.view(agent).get('studio_read_skill')
     assert.match(await tool.execute({id:'review'},{agent,signal}),/审查步骤/)
   }
   toolSet.dispose()
 }
})
