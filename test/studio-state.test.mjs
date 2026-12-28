import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyStudio, normalizeStudio, hasStudioData} from '../studio-state.js';
import {sanitizeData, toggleTask} from '../tasks.js';
const tasks=[{id:'one',title:'Fixture one',completed:false},{id:'two',title:'Fixture two',completed:false}];
const metadata=()=>({...emptyStudio(),doing:['one'],blocks:[{id:'slot',taskId:'two',date:'2026-03-14',start:'09:00',minutes:60}],
projects:[{id:'p',name:'Fixture',taskIds:['one','two'],milestones:[{id:'m',title:'Milestone',done:true,taskIds:['two']}]}],
templates:[{id:'t',name:'Template',items:[{title:'Synthetic task',category:'Дом',priority:'low',notes:'',subtasks:['First']}]}]});
test('legacy workspace migration, JSON roundtrip, metadata belongs to one workspace',()=>{
  const legacy=sanitizeData({tasks,categories:[],history:[]});assert.deepEqual(legacy.studio,emptyStudio());assert.equal(hasStudioData(legacy.studio),false);
  const updated=sanitizeData({...legacy,studio:metadata()});assert.ok(hasStudioData(updated.studio));assert.deepEqual(sanitizeData(JSON.parse(JSON.stringify(updated))),updated);
});
test('completed and deleted task references pruned; milestone check and templates preserved',()=>{
  const old=sanitizeData({tasks,studio:metadata()});const completed=toggleTask(old.tasks,'one');
  const next=normalizeStudio(old.studio,completed.filter(task=>task.id!=='two'));
  assert.deepEqual(next.doing,[]);assert.deepEqual(next.blocks,[]);
  assert.deepEqual(next.projects[0].taskIds,['one']);assert.deepEqual(next.projects[0].milestones[0].taskIds,[]);
  assert.equal(next.projects[0].milestones[0].done,true);assert.deepEqual(next.templates,old.studio.templates);
});
test('reject invalid versions, overlapping blocks and milestone reference outside project',()=>{
  assert.throws(()=>normalizeStudio({...emptyStudio(),version:2},tasks));
  const state=metadata();state.blocks.push({id:'extra',taskId:'one',date:'2026-03-14',start:'09:30',minutes:30});assert.throws(()=>normalizeStudio(state,tasks));
  const other=metadata();other.projects[0].taskIds=['one'];assert.throws(()=>normalizeStudio(other,tasks));
});
test('new occurrences do not copy planning metadata automatically',()=>{
  const old=sanitizeData({tasks:[{id:'one',title:'Fixture repeat',repeat:'weekly',deadline:'2026-04-04'}],studio:{...emptyStudio(),doing:['one']}});
  const completed=toggleTask(old.tasks,'one');assert.equal(completed.length,2);
  assert.deepEqual(normalizeStudio(old.studio,completed).doing,[]);
});
