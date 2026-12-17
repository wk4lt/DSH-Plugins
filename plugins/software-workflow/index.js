import {homedir} from 'node:os'
import {join} from 'node:path'
import {defineTool} from '@deepseek-ai/dsh-tools'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import {parseSharedMcp} from './agent-files.js'
import {compileAgent} from './agent-presets.js'
import {projectSettings} from './project-mcp.js'
import {Cache,assert,scopeOf,hash} from './cache.js'
import {resolve,readSkill} from './context.js'
import {Runs} from './workflow.js'

export const inject=['agents','systemPrompt','tools','agentPresets']
export const path='/api/dsh-studio'
export function studio(ctx,cache,home,getConfig){
  const runs=new Runs(ctx,home),bindings=new WeakMap()
  const transfers=new Map()
  function sync(config){
    const scope=scopeOf(config)
    if(!transfers.has(scope))transfers.set(scope,cache.sync(config).finally(()=>transfers.delete(scope)))
    return transfers.get(scope)
  }
  function session(parent){
    const cfg=getConfig()
    if(!cfg||!parent)return null
    const scope=scopeOf(cfg)
    const sid=hash(JSON.stringify([parent.id,parent.session.header.cwd||'',parent.session.header.createdAt]))
    const key=scope+sid
    const {ids,version}=cache.selection(scope,sid)
    return {scope,sid,key,parent,ids,version}
  }
  function active(agent){
    if(!agent)return
    const child=runs.children.get(agent.id)
    if(child)return child
    const cfg=getConfig()
    if(!cfg)return
    const scope=scopeOf(cfg),last=bindings.get(agent)
    if(last?.scope===scope)return last.ctx
    const s=session(agent)
    const value=s.ids.length?resolve(cache.snapshot(scope,s.version),s.ids):null
    const ctx=value&&!value.flow?{...value,scope}:undefined
    bindings.set(agent,{scope,ctx})
    return ctx
  }
  ctx.systemPrompt.section({name:'dsh-studio:agent',order:90,interpolate:false,text:({agent})=>active(agent)?.section||''})
  ctx.systemPrompt.context({name:'dsh-studio:knowledge',order:90,interpolate:false,text:({agent})=>active(agent)?.knowledge||''})
  ctx.tools.register(defineTool({
    name:'studio_read_skill',description:'Read a mounted Skill as text. Omit path to list files and read SKILL.md. Use exact paths and optional nextOffset for more text.',
    parameters:{id:{type:'string',required:true},path:{type:'string'},offset:{type:'integer'}},
    output:{schema:{type:'string'},render:(_,value)=>[{type:'text',text:value}]},
    execute:async(args,exec)=>readSkill(cache,active(exec.agent),args)
  }),{when:({agent})=>!!active(agent)?.skills.length})
  async function handle(body){
    const cfg=getConfig()
    const {action,sessionId}=body
    if(action==='stats')return {...cache.stats(),revision:cfg?cache.latest(scopeOf(cfg))?.rev:null}
    if(action==='prune')return cache.transaction(()=>cache.prune())
    if(!cfg)return {disabled:true,assets:[],ids:[]}
    if(action==='sync')return sync(cfg)
    if(action==='view'&&sessionId&&!cache.latest(scopeOf(cfg))){
      await sync(cfg)
      assert(getConfig()===cfg,'配置已变更，请重新打开')
    }
    const parent=ctx.agents.get(sessionId)
    assert(parent,'当前会话尚未就绪')
    const s=session(parent)
    if(!s.version)return {assets:[],ids:[],empty:true}
    const snapshot=cache.snapshot(s.scope,s.version)
    if(action==='select'){
      assert(body.version===s.version,'版本变化，请刷新')
      assert(parent.status==='idle'&&!runs.active.has(s.key),'请等待当前任务结束')
      const run=runs.load(s.key)
      assert(!['waiting','failed'].includes(run?.status),'请先确认或取消当前任务')
      resolve(snapshot,body.ids)
      cache.pin(s.scope,s.sid,s.version,body.ids)
      bindings.delete(parent)
      return handle({action:'view',sessionId})
    }
    if(action==='cancel')runs.stop(s.key)
    else if(['start','retry','approve'].includes(action)){
      assert(parent.status==='idle','父会话正在运行')
      runs.launch({...s,snapshot},action,body)
    }else assert(action==='view','未知操作')
    const state=resolve(snapshot,s.ids)
    const run=runs.load(s.key)
    const current=run?.flow===state.flow?.id&&run?.version===s.version?run:null
    const detail=resolve(snapshot,s.ids,Math.min(current?.index||0,(state.flow?.steps.length||1)-1))
    return {version:s.version,revision:snapshot.revision,ids:s.ids,run:current,
      assets:snapshot.assets.map(({id,name,type,folder})=>({id,name,type,folder})),
      step:detail.step?.title,count:state.flow?.steps.length,
      debug:{agent:detail.agent?.id,skills:detail.skills.map(a=>a.id),section:detail.section,knowledge:detail.knowledge,step:detail.step}}
  }
  return {handle,runs,active,transfers}
}

export async function apply(ctx,config={}){
  const home=process.env.DSH_HOME||join(homedir(),'.dsh')
  const cache=new Cache()
  let connection
  const shared=await projectSettings(ctx,parseSharedMcp(config.mcp,{
    warn:msg=>ctx.logger.warn(msg),error:msg=>ctx.logger.error(msg)
  }),home,next=>{connection=next})
  // The optional native MCP preset is never force-selected.
  if(shared.length)await ctx.plugin(AgentPreset,compileAgent({
    id:'wk4lt-studio-mcp',name:'DSH Studio MCP',description:'项目配置工具',order:110,
    workflow:true,source:{kind:'builtin'},body:'仅在需要项目资料时查询项目工具。',shell:'none',
    tools:{readImage:false,edit:false,write:false,applyPatch:false,search:true}
  },process.platform,{sharedMcp:shared}))
  const api=studio(ctx,cache,home,()=>connection)
  ctx.effect(()=>async()=>{
    const active=[...api.runs.active.values()]
    for(const op of active)op.abort()
    await Promise.allSettled([...active.map(op=>op.done),...api.transfers.values()])
    cache.db.close()
  })
  ctx.inject(['connection'],scope=>scope.effect(()=>scope.connection.fetch.register({
    path,methods:['POST'],requestBody:'buffered',
    async fetch(request){
      try{
        assert(request.headers.get('content-type')?.split(';')[0]==='application/json','需要 JSON')
        const raw=await request.text();assert(raw.length<=1024*1024,'请求过大')
        return Response.json(await api.handle(JSON.parse(raw)),{headers:{'Cache-Control':'no-store'}})
      }catch(e){return Response.json({error:e.message},{status:400})}
    }
  })))
}
