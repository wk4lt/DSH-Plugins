import {createProjectConfigServer} from '../../services/project-config-mcp/server.js'
import {randomBytes} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
const dataDir=mkdtempSync(join(tmpdir(),'studio-check-'))
const adminToken=randomBytes(18).toString('hex')
const nonce=randomBytes(6).toString('hex')
const cli=createInterface({input:process.stdin,output:process.stdout})
let srv
async function stop(code){
 cli.close()
 if(srv){const done=srv.close();srv.server.closeAllConnections();await done}
 rmSync(dataDir,{recursive:true,force:true})
 process.exit(code)
}
process.on('SIGINT',()=>stop(1))
cli.on('SIGINT',()=>stop(1))
try{
 srv=await createProjectConfigServer({host:'127.0.0.1',port:3900,dataDir,adminToken})
 const r=await fetch(srv.url+'/api/projects',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+adminToken},body:JSON.stringify({id:'dsh-win-demo',name:'网关测试',matchers:{localPaths:['C:\\研发项目\\Device Demo']},stages:{test:'先执行离线单元测试'},docs:[{slug:'build',title:'构建联调',content:'本次校验码 '+nonce}]})})
 if(!r.ok)throw Error('测试项目初始化失败')
}catch(e){
 console.error(e.code==='EADDRINUSE'?'端口 3900 已占用，请先停止原 Studio 服务。':e.message)
 await stop(1)
}
console.log('临时测试服务已启动，仅监听 127.0.0.1:3900。按 Ctrl+C 退出。')
console.log('在 DSH Studio 设置中启用本机 HTTP 连接，端口 3900，测试连接后保存。新配置需重启 DSH。')
console.log('新建对话并选 DSH Studio MCP 预设，将以下一句发送到对话中。')
console.log('\n请只调用项目 MCP 工具，先 list_projects 搜索网关，再 resolve_project 查询工作区 C:\\研发项目\\Device Demo\\src，stage 为 test，最后 get_project_doc 读取匹配项目的 build 文档。只回复文档中的 12 位校验码。\n')
console.log('等三个工具都通过后，将聊天回复中的校验码粘贴到本窗口并回车。')
const seen=new Set()
let dsh=false
srv.server.prependListener('request',(req,res)=>{
 if(req.url!='/mcp'||req.method!=='POST')return
 let raw='',output=''
 req.on('data',b=>{if(raw.length<65536)raw+=b})
 const end=res.end
 res.end=function(b,...rest){output=String(b??'');return end.call(this,b,...rest)}
 res.on('finish',()=>{
  if(res.statusCode!==200)return
  try{
   const q=JSON.parse(raw),a=JSON.parse(output).result
   if(q.method==='initialize'&&a?.serverInfo){
    if(q.params?.clientInfo?.name==='dsh-mcp-client'){dsh=true;console.log('已收到 DSH MCP 客户端握手')}
    if(q.params?.clientInfo?.name==='workflow-settings')console.log('设置页测试已连接，等待对话调用。')
   }
   if(q.method!=='tools/call'||!dsh||!a?.content?.length||a.isError)return
   const reply=JSON.parse(a.content[0].text),name=q.params.name
   const ok=name==='list_projects'&&reply.projects.some(v=>v.id==='dsh-win-demo')||
    name==='resolve_project'&&reply.matchedBy?.kind==='localPath'&&reply.project?.id==='dsh-win-demo'&&reply.project.stageGuidance==='先执行离线单元测试'||
    name==='get_project_doc'&&reply.slug==='build'&&reply.content?.endsWith(nonce)
   if(!ok){console.log('参数或返回内容不匹配，请检查工作区及 test 阶段。');return}
   seen.add(name); console.log('通过 '+name+'  ('+seen.size+'/3)')
   if(seen.size===3)console.log('请粘贴对话返回的校验码。')
  }catch{}
 })
})
cli.on('line',async line=>{
 if(!dsh||seen.size!==3)return console.log('尚未收到 DSH 握手及全部工具结果。')
 if(line.trim().toLowerCase()!==nonce)return console.log('校验码不匹配，请重试。')
 console.log('PASS  三个工具调用及对话校验码均已通过。')
 await stop(0)
})
