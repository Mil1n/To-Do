import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
test('Studio modules included in offline cache and static server allowlist',()=>{
  const worker=read('service-worker.js'),server=read('server.mjs');
  const files=['studio-state.js',...['shell','board','week','projects','templates','review'].flatMap(n=>['studio-'+n+'.js','studio-'+n+'.css'])];
  for(const name of files){assert.ok(worker.includes("'./"+name+"'"),name);assert.ok(server.includes("'"+name+"'"),name);assert.ok(read(name).length>0);}
  assert.match(worker,/self\.registration\.scope/);
  assert.match(worker,/!urls\.has\(event\.request\.url\)/);
});
