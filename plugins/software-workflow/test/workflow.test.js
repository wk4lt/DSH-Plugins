import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';

function client({fetchSelection}){
 const registrations=new Map(),requests=[]
 let loaded
 const fetch=(url,options={})=>{
   if(url==='/api/dsh-studio')return Promise.resolve({ok:true,json:async()=>({bytes:0,limit:1024})})
   requests.push({url,...(options.body?JSON.parse(options.body):{})})
   return fetchSelection(url,options)
 }
 new Function('window','fetch',readFileSync(new URL('../client.js',import.meta.url),'utf8'))({__ModuleLoader__:{load:value=>loaded=value}},fetch)
 loaded.factory(()=>React).apply({slots:{inject:(_,f)=>f(),register:(decl,component)=>registrations.set(decl.name,{component,decl})}})
 return {registrations,requests}
}
test('settings.section exposes DSH Studio and probes edits without saving', async () => {
  const form = { enabled: false, protocol: 'http', port: 3900, host: '', hasToken: false };
  const ui = client({ fetchSelection: async url => ({
    ok: true, json: async () => url.endsWith('/test') ? { tools: ['resolve_project','list_projects','get_project_doc'] } : form,
  }) });
  const { decl, component } = ui.registrations.get('settings.section');
  assert.equal(decl.label(), 'DSH Studio');
  let view;
  await act(async () => { view = create(React.createElement(component)); });
  const inputs = view.root.findAllByType('input');
  await act(async () => inputs[1].props.onChange({target:{value:'dev.local'}}));
  await act(async () => view.root.findAllByType('button')[0].props.onClick());
  assert.equal(ui.requests.length, 2);
  assert.equal(ui.requests[1].url, '/api/dsh-software-workflow/project-mcp/test');
  assert.equal(ui.requests[1].host, 'dev.local');
  assert.match(view.root.findByProps({role:'status'}).children[0], /连接成功/);
  await act(async () => view.unmount());
});
