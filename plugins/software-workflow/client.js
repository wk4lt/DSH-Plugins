window.__ModuleLoader__.load({
  id: '@wk4lt/dsh-software-workflow',
  factory(require) {
    const { createElement: h, useState, useEffect } = require('react');
    const settingsApi = '/api/dsh-software-workflow/project-mcp';
    async function requestSettings(action, body) {
      const response = await fetch(settingsApi + (action === 'test' ? '/test' : ''), {
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || data.error) throw new Error(data.error || '无法访问 DSH Studio 设置。');
      return data;
    }

    function ProjectSettings() {
      const [config, setConfig] = useState(null);
      const [busy, setBusy] = useState('load');
      const [message, setMessage] = useState('');
      const [error, setError] = useState('');
      function update(fields) {
        setConfig({ ...config, ...fields });
        setMessage(''); setError('');
      }
      async function run(action) {
        setBusy(action); setMessage(''); setError('');
        try {
          const payload = config && {
            enabled: config.enabled, protocol: config.protocol, host: config.host.trim(),
            port: Number(config.port), token: config.token,
          };
          const result = await requestSettings(action, payload);
          if (action === 'test') {
            setMessage('连接成功，已验证 ' + result.tools.length + ' 个工具：' + result.tools.join('、') + '。');
          } else {
            setConfig({ ...result, token: result.hasToken ? null : '' });
            if (action === 'save') setMessage('配置已保存。');
          }
        } catch (reason) {
          setError(reason?.message || '请求失败，请重试。');
        } finally { setBusy(''); }
      }
      useEffect(() => { void run('load'); }, []);
      const border = '1px solid var(--dsw-alias-border-primary, #8886)';
      const input = { border, borderRadius: 7, background: 'transparent', color: 'inherit', colorScheme: 'inherit',
        font: 'inherit', padding: '8px 10px', minWidth: 0, width: '100%', boxSizing: 'border-box' };
      const row = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' };
      const hint = { fontSize: 13, opacity: 0.8, lineHeight: 1.65 };
      const button = (label, onClick, primary = false) => h('button', { type: 'button', onClick, disabled: !!busy,
        style: { ...input, width: 'auto', padding: '8px 16px', cursor: busy ? 'wait' : 'pointer',
          opacity: busy ? 0.6 : 1, ...(primary && { background: '#2459cf', color: '#fff', borderColor: '#2459cf' }) },
      }, label);
      const field = (label, control, flex) => h('label', { style: { display:'grid', gap: 6, flex, minWidth: 0 } }, label, control);
      const feedback = error && h('div', { role: 'alert', style: { color: '#dc5040' } }, error);
      if (!config) return busy ? h('div', null, '正在读取配置…')
        : h('div', null, feedback, button('重新读取', () => run('load')));
      const host = config.host.trim();
      const address = config.protocol + '://' + (host.includes(':') ? '[' + host + ']' : host) + ':' + config.port + '/mcp';
      const control = (key, props) => h('input', {
        style: input, value: config[key] ?? '', disabled: !!busy,
        onChange: e => update({ [key]: e.target.value }), ...props,
      });
      return h('section', { style: { display: 'grid', gap: 16, padding: '18px 6px', maxWidth: 680, fontSize: 14, lineHeight: 1.5 } },
        h('h2', { style: { margin: 0, fontSize: 20, fontWeight: 600 } }, 'DSH Studio'),
        h('label', { style: row }, h('input', { type: 'checkbox', checked: config.enabled, disabled: !!busy,
          onChange: e => update({ enabled: e.target.checked }) }), '启用资产中心'),
        h('div', { style: hint }, '保存地址后同步已发布资产。可选的项目 MCP 预设在重启后更新。',
          config.yaml && h('div', null, '已检测到 YAML 同名配置。开启时使用本页配置，关闭后恢复 YAML。')),
        h('div', { style: row },
          field('协议', h('select', { style: input, value: config.protocol, disabled: !!busy,
            onChange: e => update({ protocol: e.target.value }) },
            h('option', { value: 'http' }, 'HTTP'), h('option', { value: 'https' }, 'HTTPS')), '1 0 95px'),
          field('服务器 IP 或域名', control('host', { placeholder: '例如 192.168.1.20', autoComplete: 'off', spellCheck: false }), '4 1 200px'),
          field('端口', control('port', { type: 'number', min: 1, max: 65535 }), '1 0 90px')),
        host && h('code', { style: { ...hint, overflowWrap: 'anywhere' } }, address),
        field('读取密钥（MCP_TOKEN）', control('token', { type: 'password', autoComplete: 'new-password',
          placeholder: config.token === null ? '已保存，留空保留原值' : '未开启认证时留空' }), 'auto'),
        config.hasToken && button(config.token === '' ? '撤销清除' : '清除已保存的 Token',
          () => update({ token: config.token === '' ? null : '' })),
        h('div', { style: hint }, 'Token 以明文保存在本机 DSH 配置目录。使用 Token 时建议选择 HTTPS。测试连接不会保存配置。'),
        h('div', { style: row },
          button(busy === 'test' ? '正在测试…' : '测试连接', () => run('test')),
          button(busy === 'save' ? '正在保存…' : '保存配置', () => run('save'), true)),
        h(CachePanel,{key:address, enabled:config.enabled}),
        feedback,
        message && h('div', { role: 'status', style: { overflowWrap: 'anywhere' } }, message),
        config.restart && h('strong', null, '请重启 DSH Desktop 更新可选 MCP 预设。'));
    }

    async function request(body){
      const res=await fetch('/api/dsh-studio',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      const value=await res.json()
      if(!res.ok)throw Error(value.error||'操作失败')
      return value
    }
    const button=(text,click,disabled=false,accent=false)=>h('button',{type:'button',onClick:click,disabled,
      style:{color:accent?'white':'inherit',background:accent?'#06795f':'transparent',border:'1px solid #8886',borderRadius:7,padding:'6px 12px',font:'inherit',cursor:'pointer',opacity:disabled ? 0.55 : 1}},text)
    const row={display:'flex',gap:7,flexWrap:'wrap',alignItems:'center'}
    function CachePanel({enabled}){
      const [info,set]=useState({}),[busy,setBusy]=useState(false),[msg,note]=useState('')
      async function act(action){
        setBusy(true)
        try{
          const result=await request({action})
          set(await request({action:'stats'}))
          if(action==='sync')note(result.disabled?'请先启用并保存配置':'同步成功，下载 '+result.downloaded+' 个对象')
          if(action==='prune')note('已清理未引用的历史版本')
        }catch(e){note(e.message)}finally{setBusy(false)}
      }
      useEffect(()=>{act('stats')},[])
      return h('div',{style:row},button('同步资产',()=>act('sync'),busy||!enabled,true),button('清理旧缓存',()=>act('prune'),busy),
        h('small',null,(info.revision?'v'+info.revision:'暂无版本')+' · '+((info.bytes||0)/1048576).toFixed(2)+' / '+Math.round((info.limit||0)/1048576)+' MiB'),h('small',null,msg))
    }
    function Studio({sessionId}){
      const [view,set]=useState(null),[open,toggle]=useState(false),[busy,lock]=useState(false),[error,fail]=useState('')
      const [task,type]=useState(''),[review,edit]=useState(null),[dev,debug]=useState(false),[q,search]=useState('')
      const run=view?.run, running=run?.status==='running', waiting=run?.status==='waiting', failed=run?.status==='failed'
      const pending=running||failed||waiting
      async function act(action,extra={}){
        if(!sessionId)return
        lock(true);fail('')
        try{
          const v=await request({action,sessionId,version:view?.version,runId:run?.id,index:run?.index,...extra})
          const next=action==='sync'?await request({action:'view',sessionId}):v
          set(next)
          if(action==='sync'&&next.revision!==v.revision)fail('已同步新版本，本会话继续使用 v'+next.revision+'。清空选择以切换。')
          if(action!=='view')edit(null)
        }catch(e){fail(e.message)}finally{lock(false)}
      }
      useEffect(()=>{act('view')},[sessionId])
      useEffect(()=>{
        if(running&&!busy&&open){const timer=setTimeout(()=>act('view'),1200);return ()=>clearTimeout(timer)}
      },[running,busy,open])
      if(!sessionId||view?.disabled)return null
      const assets=view?.assets||[],ids=view?.ids||[],selected=assets.filter(a=>ids.includes(a.id))
      function choose(a){
        const next=ids.includes(a.id)?ids.filter(i=>i!==a.id):a.type==='Workflow'?[a.id]:
          [...selected.filter(x=>x.type!=='Workflow'&&(a.type!=='Agent'||x.type!=='Agent')).map(x=>x.id),a.id]
        act('select',{ids:next})
      }
      const area=(value,change,placeholder)=>h('textarea',{value,onChange:e=>change(e.target.value),placeholder,style:{width:'100%',minHeight:96,padding:10,background:'transparent',color:'inherit',border:'1px solid #8887',borderRadius:8}})
      const title=selected.map(x=>x.name).join(' · ')||'研发资产'
      const output=run?.results?.[run.index]?.text||''
      return h('div',{style:{maxWidth:'100%',fontSize:13,textAlign:'left'}},
        button(title+(open?' ▴':' ▾'),()=>{if(!open)act('view');toggle(!open)},false,!!ids.length),
        open&&h('section',{style:{width:'min(540px,80vw)',maxHeight:'55vh',overflow:'auto',display:'grid',gap:12,padding:14,border:'1px solid #8885',borderRadius:12,marginTop:8}},
          h('div',{style:row},h('b',null,'DSH Studio'),view?.revision?'v'+view.revision:'请先同步已发布的版本',
            button('同步',()=>act('sync'),busy||!!pending),button('清空选择',()=>act('select',{ids:[]}),busy||!!pending||!ids.length)),
          error&&h('span',{role:'alert',style:{color:'#d55'}},error),
          h('input',{type:'search',value:q,placeholder:'搜索名称或目录',onChange:e=>search(e.target.value),style:{padding:7,color:'inherit',background:'transparent',border:'1px solid #8886'}}),
          ...['Workflow','Agent','Context','Skill'].map(t=>h('div',{key:t,style:row},h('b',null,t),
            ...assets.filter(a=>a.type===t&&(a.name+a.folder).toLowerCase().includes(q.toLowerCase())).map(a=>
              h('span',{key:a.id,title:a.folder+' / '+a.id},button(a.name,()=>choose(a),busy||!!pending,ids.includes(a.id)))))),
          view?.count?h('div',{style:{display:'grid',gap:8}},
            h('b',null,'独立流程 · '+view.count+' 步'),
            !pending&&area(task,type,'在这里输入流程任务'),
            !pending&&button('运行流程',()=>act('start',{task}),busy||!task.trim(),true),
            run&&h('div',null,run.task,' · ',({running:'执行中',waiting:'待确认',failed:'失败',completed:'已完成',cancelled:'已取消'})[run.status],pending?' · '+view.step:'',run.error?' · '+run.error:''),
            ...(run?.results||[]).map((r,i)=>h('details',{key:i},h('summary',null,r.title+' · '+(r.output||'执行结果')),h('pre',{style:{whiteSpace:'pre-wrap'}},r.text))),
            waiting&&area(review??output,edit,'确认交付的内容'),
            waiting&&button('确认交付',()=>act('approve',{text:review??output}),busy,true),
            failed&&button('检查修改后重试本步',()=>act('retry'),busy),
            pending&&button('取消流程',()=>act('cancel'),busy)
          ):h('small',null,'选中即生效，使用原生输入框发送任务。清空选择后可切换到最新版本。'),
          h('label',null,h('input',{type:'checkbox',checked:dev,onChange:e=>debug(e.target.checked)}),' 开发者模式 · 本步注入预览'),
          dev&&h('pre',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},JSON.stringify(view?.debug,null,2))))
    }
    return {inject:['slots'],apply(ctx){
      ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'wk4lt-workflow-mcp',order:41,label:()=> 'DSH Studio'},ProjectSettings))
      ctx.slots.inject('conversation.hero.options',()=>ctx.slots.register({
        name:'conversation.hero.options',id:'wk4lt-software-workflow',order:1000,
      },props=>h(Studio,{key:props.sessionId,sessionId:props.sessionId})))
    }}
  }
})
