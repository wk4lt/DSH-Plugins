import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const settle = () => new Promise(resolve => setImmediate(resolve))
const nodes = n => typeof n === 'object' && n ? [n, ...n.children.flatMap(nodes)] : []
const text = n => typeof n === 'object' && n ? n.children.map(text).join('') : String(n || '')
const find = (n, cls) => nodes(n).find(x => x.props.className === cls)

// Lightweight hook and slot harness. No real project, model or MCP connection needed.
async function setup(slot = 'conversation.hero.options') {
  const types = ['Agent','Context','Skill','Workflow','MCP']
  const assets = Array.from({length:500}, (_,i) => ({
    type:types[i%5], id:String(i), name:'item-'+i, folder:i===7?'日志目录':'POTB', auto:i===1,
  }))
  const view = {assets,project:'P',name:'POTB',revision:5,projects:[],ids:['0','3','7'],
    required:['2','4'],linked:['1','2','4'],excluded:[],preset:{consistent:true,available:true},
    skillNames:['check'],slashNames:['check']}
  const calls = [], slots = {}, hooks = new Map()
  let state, cursor, plugin
  const react = {
    createElement(type,props,...children) {
      if (type==='dialog') props.ref.current={showModal(){},close(){props.onClose()}}
      return {type,props:props||{},children}
    },
    useState(init) {
      const i=cursor++, target=state
      if (!(i in target)) target[i]=init
      return [target[i], value=>{target[i]=value}]
    },
    useRef(current){return react.useState({current})[0]},
    useEffect(fn){const i=cursor++; if(!state[i]){state[i]=true;fn()}},
  }
  runInNewContext(source,{window:{__ModuleLoader__:{load:x=>{plugin=x}}},
    fetch:async (_,opts)=>{calls.push(JSON.parse(opts.body)); return {ok:true,json:async()=>view}}})
  plugin.factory(()=>react).apply({slots:{
    inject:(_,fn)=>fn(),register:({name},fn)=>{slots[name]=fn},
  }})
  const run = n => {
    if(!hooks.has(n.type))hooks.set(n.type,[])
    state=hooks.get(n.type);cursor=0
    return n.type(n.props)
  }
  const render=()=>run(slots[slot]({sessionId:'s'}))
  const picker=()=>run(nodes(render()).find(n=>n.type.name==='AssetPicker'))
  const nav=type=>find(picker(),'wk-nav').children.find(b=>b.children[0]===type).props.onClick()
  const rows=()=>nodes(find(picker(),'wk-items')).filter(x=>x.type==='button')
  const search=value=>nodes(picker()).find(n=>n.type==='input').props.onChange({target:{value}})
  render();await settle()
  const trigger=()=>find(render(),'wk-trigger')
  trigger().props.onClick();await settle()
  return {view,render,picker,trigger,rows,search,nav,calls}
}
for (const slot of ['conversation.hero.options','conversation.session.header.utilities']) {
  test(slot+' keeps a neutral, fixed label and tracks closing',async()=>{
    const {trigger,render}=await setup(slot)
    assert.equal(text(trigger()),'DSH Studio')
    assert.equal(trigger().props['aria-expanded'],true)
    assert.doesNotMatch(source,/#06795f/i)
    assert.match(source,/--dsw-alias-interactive-bg-hover/)
    assert.match(text(render()),/POTB · v5/)
    nodes(render()).find(n=>n.type==='dialog').props.onClose()
    assert.equal(trigger().props['aria-expanded'],false)
    assert.equal(text(trigger()),'DSH Studio')
  })
}
test('500 assets, categories, cross-category search, reset and empty results',async()=>{
  const {nav,rows,search,picker}=await setup()
  assert.equal(rows().length,100)
  nav('Skill'); assert.match(text(rows()[0]),/item-2/)
  search(' 日志目录 ');assert.equal(rows().length,1)
  search('ITEM-499');assert.equal(rows().length,1)
  search('missing');assert.match(text(picker()),/未找到/)
  nav('MCP');assert.equal(rows().length,100)
})
test('selected includes dependency and default rows and shows checks',async()=>{
  const {nav,rows,view}=await setup()
  nav('已选');assert.equal(rows().length,6)
  assert.ok(rows().every(r=>r.props['aria-pressed'] && nodes(r).some(n=>n.type==='svg')))
  assert.equal(rows().filter(r=>r.props.disabled).length,2)
  view.preset.locked=true
  nav('Agent');assert.ok(rows().every(r=>r.props.disabled))
})
test('single selection replaces one agent, retains workflow and skill',async()=>{
  const {rows,calls}=await setup()
  rows()[1].props.onClick()
  assert.deepEqual(calls.at(-1).ids,['3','7','5'])
})
test('multi-select and project default exclusions retain their original payloads',async()=>{
  const {nav,rows,calls}=await setup()
  nav('Skill');rows()[2].props.onClick()
  assert.deepEqual(calls.at(-1).ids,['0','3','7','12'])
  await settle()
  nav('Context');rows()[0].props.onClick()
  assert.deepEqual(calls.at(-1).excluded,['1'])
})

test('Skill hints in categories, search, dependencies and selected rows do not select or fetch',async()=>{
  const {nav,rows,search,view,calls,picker}=await setup()
  const description='核对字段与 XML 定义。'
  view.assets[2].description=description
  const before=calls.length
  nav('Skill')
  assert.equal(rows()[0].props['aria-description'],description)
  assert.equal(rows()[0].props.disabled,true)
  assert.equal(rows()[1].props['aria-description'],'该技能暂未提供描述。')
  assert.equal(find(picker(),'wk-skill-row').props.title,description)
  search('item-2')
  assert.equal(rows()[0].props['aria-description'],description)
  nav('已选')
  assert.equal(rows()[2].props['aria-description'],description)
  assert.equal(rows()[0].props.title,'POTB / 0')
  assert.equal(calls.length,before)
})
