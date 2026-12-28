import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server.mjs';
import {Workspace} from '../storage.js';
import {sanitizeData} from '../tasks.js';
import {emptyStudio} from '../studio-state.js';

test('new server preserves Studio metadata on authenticated old-client task edits; stale writes fail',async t=>{
  const server=createApp(':memory:');server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  const call=(path,method,cookie='',data)=>fetch(base+'/api/'+path,{method,headers:{'X-Todo':'1',Cookie:cookie,'Content-Type':'application/json'},body:data&&JSON.stringify(data)});
  const user={name:'fixture',password:'synthetic-test-password'};
  const response=await call('register','POST','',user);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const tasks=[{id:'one',title:'Fixture'}];
  const newData=sanitizeData({tasks,studio:{...emptyStudio(),doing:['one'],blocks:[{id:'one-block',taskId:'one',date:'2026-02-01',start:'09:00',minutes:30}]}});
  const first=await call('data','PUT',cookie,{name:user.name,version:0,data:newData});
  assert.equal(first.status,200);assert.equal((await first.json()).studioVersion,1);
  // Old frontend omits metadata; tasks may change but new references survive.
  const second=await call('data','PUT',cookie,{name:user.name,version:1,data:{tasks:[{id:'one',title:'Legacy edit'}]}});
  assert.equal(second.status,200);
  const saved=await (await call('data','GET',cookie)).json();
  assert.equal(saved.studioVersion,1);assert.equal(saved.data.tasks[0].title,'Legacy edit');assert.deepEqual(saved.data.studio,newData.studio);
  assert.equal((await call('data','PUT',cookie,{name:user.name,version:1,data:{tasks:[]}})).status,409);
  assert.equal((await call('data','PUT',cookie,{name:user.name,version:2,data:{tasks:[],studio:emptyStudio()}})).status,200);
  assert.deepEqual((await (await call('data','GET',cookie)).json()).data.studio,emptyStudio());
});
test('old server cannot overwrite new unsynced or clean locally held Studio data',async t=>{
  const values=new Map();
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}});
  t.after(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;});
  let uploads=0;
  const remote={name:'fixture',version:1,data:sanitizeData([{title:'Old server task'}])};
  const data=sanitizeData({tasks:[{id:'old',title:'Local task'}],studio:{...emptyStudio(),doing:['old']}});
  values.set('todo.v4.session',JSON.stringify({name:'fixture',version:1,dirty:true,data,localId:'fixture'}));
  const workspace=new Workspace(()=>{},()=>{},async(path,method)=>{if(method==='PUT')uploads++;return remote},()=>true);
  workspace.schedule=()=>{};
  await workspace.sync();
  assert.equal(uploads,0);assert.deepEqual(workspace.data.studio.doing,['old']);assert.equal(workspace.account.dirty,true);assert.match(workspace.status,/обновите сервер/);
  workspace.persist({...workspace.account,dirty:false});remote.version=2;
  await workspace.sync();assert.deepEqual(workspace.data.studio.doing,['old']);assert.equal(workspace.account.version,1);
});
