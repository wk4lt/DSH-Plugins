import {readdirSync,statSync,readFileSync,writeFileSync,renameSync,mkdirSync,existsSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {data,validate} from './assets.js'
import {digest,unpack} from './packages.js'
import {checkBearer,sendJson} from './api.js'

function atomic(path,bytes){
 const tmp=path+'.'+randomUUID()
 try{writeFileSync(tmp,bytes,{mode:0o600,flag:'wx'});renameSync(tmp,path)}
 finally{rmSync(tmp,{force:true})}
}
export function studioApi({dataDir,adminToken,mcpToken}){
 const root=join(dataDir,'studio'),blobs=join(root,'objects')
 const draft=join(root,'draft.json'),latest=join(root,'manifest.json')
 const read=(path,fallback)=>existsSync(path)?JSON.parse(readFileSync(path,'utf8')):fallback
 const current=()=>{
  const db=read(draft,{revision:1,assets:data})
  db.assets=db.assets.map(a=>{
   if(!a.archive)return a
   const {archive,...meta}=a
   if(!/^[a-f0-9]{64}$/.test(archive))throw Error('存档索引无效')
   const bytes=readFileSync(join(root,'archives',archive))
   if(digest(bytes)!==archive)throw Error('存档校验失败')
   return {...meta,zip:bytes.toString('base64')}
  })
  return db
 }
 function saveDraft(db){
  const dir=join(root,'archives')
  mkdirSync(dir,{mode:0o700,recursive:true})
  const assets=db.assets.map(a=>{
   if(!a.zip)return a
   const {zip,...meta}=a, bytes=Buffer.from(zip,'base64'),archive=digest(bytes)
   if(!existsSync(join(dir,archive)))atomic(join(dir,archive),bytes)
   return {...meta,archive}
  })
  atomic(draft,JSON.stringify({...db,assets}))
 }
 const put=b=>{
  const sha=digest(b),path=join(blobs,sha)
  if(!existsSync(path))atomic(path,b)
  return {sha,size:b.length}
 }
 function prepare(items,release=false){
  let total=0
  return validate(items).map(a=>{
   if(a.type!=='Skill')return a
   const {zip,content,paths,...meta}=a
   const pkg=zip?unpack(zip):{content,entry:'SKILL.md',files:new Map([['SKILL.md',Buffer.from(content)]])}
   if(pkg.content!==content||zip&&JSON.stringify([...pkg.files.keys()])!==JSON.stringify(paths))throw Error('Skill 内容与 ZIP 不匹配')
   for(const bytes of pkg.files.values())total+=bytes.length
   if(total>128*1024*1024)throw Error('技能总容量超过 128 MiB')
   if(!release)return a
   const description=content.match(/^description:[ \t]*(.+)$/m)?.[1]?.slice(0,240)||a.name
   return {...meta,description,entry:pkg.entry,files:[...pkg.files].map(([path,b])=>({path,...put(b)}))}
  })
 }
 return async(req,res,path,body)=>{
  const route=path.slice('/api/v1/'.length)
  const object=route.match(/^objects\/([0-9a-f]{64})$/)
  const publicRead=route==='manifest'||object
  if(!checkBearer(req,publicRead?(mcpToken||adminToken):adminToken))return sendJson(res,401,{error:'密钥无效'})
  if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return sendJson(res,403,{error:'来源不匹配'})
  try{
   if(req.method==='GET'){
    if(route==='assets')return sendJson(res,200,{...current(),published:read(latest,{revision:0}).revision})
    if(route==='releases'){
     const releases=(existsSync(root)?readdirSync(root):[])
       .filter(name=>/^v[0-9]+\.json$/.test(name))
       .map(name=>{
         const file=join(root,name)
         return {...read(file),time:statSync(file).mtimeMs}
       }).sort((a,b)=>b.revision-a.revision)
     return sendJson(res,200,{releases})
    }
    if(route==='sample')return sendJson(res,200,{version:2,assets:data})
    if(route==='manifest'&&existsSync(latest))return sendJson(res,200,read(latest))
    if(object&&existsSync(join(blobs,object[1]))){
     res.writeHead(200,{'Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff'})
     return res.end(readFileSync(join(blobs,object[1])))
    }
    return sendJson(res,404,{error:'尚未发布或资源不存在'})
   }
   if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return sendJson(res,405,{error:'需要 JSON POST'})
   const input=await body(req,64*1024*1024)
   if(route==='validate')return sendJson(res,200,{assets:prepare(input.assets)})
   const db=current()
   if(input.revision!==db.revision)return sendJson(res,409,{error:'草稿已更新，请刷新'})
   mkdirSync(blobs,{recursive:true,mode:0o700})
   if(route==='assets'){
    const next={revision:db.revision+1,assets:prepare(input.assets)}
    saveDraft(next)
    return sendJson(res,200,next)
   }
   if(route==='publish'){
    const snapshot={version:1,revision:db.revision,assets:prepare(db.assets,true)}
    const manifest={revision:db.revision,...put(Buffer.from(JSON.stringify(snapshot)))}
    if(!existsSync(draft))saveDraft(db)
    const record=join(root,'v'+db.revision+'.json')
    if(!existsSync(record))atomic(record,JSON.stringify(manifest))
    atomic(latest,JSON.stringify(manifest))
    return sendJson(res,200,manifest)
   }
   return sendJson(res,404,{error:'接口不存在'})
  }catch(e){return sendJson(res,e.status||400,{error:e.code?.startsWith('E')?'存储失败':e.message})}
 }
}
