import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calendarDate,shiftCalendar,weekMonday,weekDays,validBlock,blockConflict,saveBlock,formatTime} from '../studio-week.js';
const tasks=[{id:'one',title:'Alpha'},{id:'two',title:'Beta',completed:true}];
const block=(n,overrides={})=>({id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),taskId:'one',date:'2026-03-29',start:'09:00',minutes:30,...overrides});
test('floating calendar weeks across DST and year boundary',()=>{
  assert.equal(weekMonday('2026-03-29'),'2026-03-23');
  assert.deepEqual(weekDays('2026-03-29'),['2026-03-23','2026-03-24','2026-03-25','2026-03-26','2026-03-27','2026-03-28','2026-03-29']);
  assert.equal(shiftCalendar('2026-03-29',1),'2026-03-30');
  assert.equal(weekMonday('2027-01-01'),'2026-12-28');
  assert.equal(calendarDate('2026-02-29'),null);
});
test('bounds, known tasks and exact local start',()=>{
  assert(validBlock(block(1,{start:'23:55',minutes:5}),tasks));
  for (const overrides of [{start:'23:55',minutes:6},{minutes:4},{minutes:721},{minutes:5.5},{taskId:'missing'},{id:'x'},{date:'2026-02-30'},{start:'24:00'}]) assert(!validBlock(block(1,overrides),tasks));
  assert(validBlock(block(1,{taskId:'two'}),tasks));
  assert.equal(formatTime(1440),'24:00');
});
test('overlap excludes self, adjacent and different date valid',()=>{
  const existing=[block(1)];
  assert.equal(blockConflict(block(2,{start:'09:29'}),existing),existing[0]);
  assert.equal(blockConflict(block(2,{start:'08:59'}),existing),existing[0]);
  assert.equal(blockConflict(block(2,{start:'09:30'}),existing),undefined);
  assert.equal(blockConflict(block(1),existing),undefined);
  assert.equal(blockConflict(block(2,{date:'2026-03-30'}),existing),undefined);
});
test('transaction edits only blocks, refuses overlaps and deleted tasks',()=>{
  const d={tasks:structuredClone(tasks),studio:{version:1,blocks:[],doing:['one'],projects:[],templates:[]}};
  saveBlock(d,block(1));
  assert.throws(()=>saveBlock(d,block(2)),/Пересечение/);
  assert.throws(()=>saveBlock(d,block(2,{taskId:'deleted'})),/Проверьте/);
  saveBlock(d,block(1,{start:'12:00'}),block(1).id);
  saveBlock(d,block(2,{start:'12:30'}));
  assert.deepEqual(d.tasks,tasks); assert.deepEqual(d.studio.doing,['one']);assert.equal(d.studio.blocks.length,2);
  assert.throws(()=>saveBlock(d,block(3),block(3).id),/изменён/);
});
test('limit and duplicate IDs',()=>{
  const d={tasks,studio:{blocks:Array.from({length:1000},(_,i)=>block(i+1))}};
  assert.throws(()=>saveBlock(d,block(1001)),/лимит/);
  d.studio.blocks=[block(1)];assert.throws(()=>saveBlock(d,block(1)),/лимит/);
});
