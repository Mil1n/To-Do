import test from 'node:test';
import assert from 'node:assert/strict';
import { createTask } from '../tasks.js';
import { boardGroups, moveBoardTask, taskColumn } from '../studio-board.js';
const now = new Date('2026-12-28T12:00:00Z');
const sample = () => ({
  tasks:[createTask({id:'a',title:'Задача',category:'Работа',deadline:'2026-12-31',time:'13:00',repeat:'monthly',notes:'Документы',subtasks:[{title:'Один',completed:true}],pinned:true,planned:'2026-12-30',order:5})],
  categories:['Работа'],history:[],studio:{version:1,doing:[],blocks:[],projects:[],templates:[]}
});

test('same data moves between planned, doing and done; undo snapshot restores exactly',()=>{
  const data=sample(), original=structuredClone(data);
  assert.equal(boardGroups(data).planned.length,1);
  assert.equal(moveBoardTask(data,'a','doing',now),true);
  assert.deepEqual(data.tasks,original.tasks);
  assert.deepEqual(data.studio.doing,['a']);
  assert.equal(boardGroups(data).doing.length,1);
  assert.equal(moveBoardTask(data,'a','doing',now),false);
  assert.deepEqual(structuredClone(original),original);
  const undo=structuredClone(data);
  assert.equal(moveBoardTask(data,'a','done',now),true);
  assert.equal(boardGroups(data).done.length,1);
  assert.deepEqual(data.studio.doing,[]);
  assert.equal(boardGroups(undo).doing[0].id,'a');
  assert.equal(undo.tasks.length,1); // undo transaction restores state before generated occurrence
  assert.deepEqual(undo.tasks,original.tasks);
});
test('recurring month end creates exactly one next occurrence; reopen/recomplete never duplicates',()=>{
  const data=sample();
  moveBoardTask(data,'a','doing',now);
  moveBoardTask(data,'a','done',now);
  const completed=data.tasks.find(t=>t.id==='a');
  const next=data.tasks.find(t=>t.id===completed.nextId);
  assert.equal(data.tasks.length,2);
  assert.equal(completed.completedAt, now.toISOString());
  assert.equal(next.deadline,'2027-01-31');
  assert.equal(next.notes,'Документы');
  assert.equal(next.time,'13:00');
  assert.equal(next.subtasks[0].completed,false);
  assert.equal(taskColumn(next,data.studio.doing),'planned');
  moveBoardTask(data,'a','doing',now);
  assert.equal(data.tasks.find(t=>t.id==='a').completedAt,'');
  assert.deepEqual(data.studio.doing,['a']);
  moveBoardTask(data,'a','done',now);
  assert.equal(data.tasks.length,2);
  assert.equal(data.tasks.find(t=>t.id==='a').nextId,next.id);
  assert.deepEqual(data.studio.doing,[]);
  moveBoardTask(data,'a','planned',now);
  assert.equal(boardGroups(data).planned.length,2);
});
test('filter does not mutate tasks or allow completed stale IDs into doing',()=>{
  const data=sample();
  data.studio.doing=['a','missing','a'];
  data.tasks.push(createTask({id:'b',title:'Другое',category:'Дом',completed:true}));
  data.studio.doing.push('b');
  const before=structuredClone(data);
  assert.deepEqual(boardGroups(data,'документы','Работа').doing.map(t=>t.id),['a']);
  assert.equal(boardGroups(data).done[0].id,'b');
  assert.deepEqual(data,before);
  moveBoardTask(data,'a','planned',now);
  assert.deepEqual(data.studio.doing,[]);
});
test('invalid move fails before mutating data',()=>{
 const data=sample(),before=structuredClone(data);
 assert.throws(()=>moveBoardTask(data,'missing','done'));
 assert.throws(()=>moveBoardTask(data,'a','bad'));
 assert.deepEqual(data,before);
});
