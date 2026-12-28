import {test} from 'node:test';
import assert from 'node:assert/strict';
import {weekRanges,completionStats,reviewWorkspace,createPlanPreview,applyNextWeekPlan,MAX_PLAN_TASKS} from '../studio-review.js';
import {archiveCompleted} from '../tasks.js';
const today='2026-12-30';
const localStamp=day=>new Date(day+'T12:00:00').toISOString();
const task=(id,extra={})=>({id,title:'Task '+id,category:'Work',completed:false,completedAt:'',deadline:'',planned:'',notes:'untouched',...extra});
const workspace=(tasks=[],history=[],studio={version:1,doing:[],blocks:[],projects:[],templates:[]})=>({tasks,categories:['Work'],history,studio});
test('Monday-Sunday periods, year boundary and DST date-only arithmetic',()=>{
 assert.deepEqual(weekRanges(today),{current:{from:'2026-12-28',to:'2027-01-03'},previous:{from:'2026-12-21',to:'2026-12-27'},next:{from:'2027-01-04',to:'2027-01-10'},today});
 assert.equal(weekRanges('2026-03-08').current.from,'2026-03-02');assert.equal(weekRanges('2026-03-08').next.from,'2026-03-09');assert.equal(weekRanges('2026-10-25').next.from,'2026-10-26');assert.equal(weekRanges('2024-02-29').current.to,'2024-03-03');assert.throws(()=>weekRanges('2026-02-29'));
});
test('completion records count once across archive transition, simultaneous records are distinct',()=>{
 const completed=[task('a',{completed:true,completedAt:localStamp('2026-12-29')}),task('b',{completed:true,completedAt:localStamp('2026-12-29')})];const archived=[{category:'Work',completedAt:localStamp('2026-12-29')}];
 const data=workspace([...completed,task('future',{completed:true,completedAt:localStamp('2027-01-01')}),task('old',{completed:true,completedAt:localStamp('2026-12-27')}),task('active',{completedAt:localStamp('2026-12-29')})],archived);const ranges=weekRanges(today);const current=completionStats(data,ranges.current,today);
 assert.equal(current.total,3);assert.equal(current.taskRecords,2);assert.equal(current.archivedRecords,1);assert.deepEqual(current.days.map(d=>d.count),[0,3,0,null,null,null,null]);assert.equal(completionStats(data,ranges.previous,today).total,1);
 const moved={...data,...archiveCompleted(data.tasks,data.history)};const after=completionStats(moved,ranges.current,today);assert.equal(after.total,3);assert.equal(after.taskRecords,0);assert.equal(after.archivedRecords,3);
});
test('review active deadlines/unscheduled/planned, blocks and live project task progress',()=>{
 const tasks=[task('late',{deadline:'2026-12-29'}),task('today',{deadline:today,planned:today}),task('next',{deadline:'2027-01-10',planned:'2027-01-06'}),task('later',{deadline:'2027-01-11'}),task('done',{completed:true,completedAt:localStamp(today)})];const data=workspace(tasks,[],{blocks:[{id:'one',taskId:'next',date:'2027-01-06',start:'10:00',minutes:30},{id:'old',taskId:'late',date:'2026-12-29',start:'10:00',minutes:25}],projects:[{id:'p',name:'Project',taskIds:['late','done','missing','done'],milestones:[{id:'a',done:true},{id:'b',done:false}]}]});const r=reviewWorkspace(data,today);
 assert.deepEqual(r.overdue.map(t=>t.id),['late']);assert.deepEqual(r.unscheduled.map(t=>t.id),['late','later']);assert.deepEqual(r.upcoming.map(t=>t.id),['today','next']);assert.deepEqual(r.nextPlanned.map(t=>t.id),['next']);assert.equal(r.blocks.length,1);assert.equal(r.blocks[0].task.id,'next');assert.deepEqual(r.projects[0],{id:'p',name:'Project',total:2,completed:1,missing:1,milestoneCount:2,milestonesDone:1});
});
test('plan preview is read-only and one explicit apply changes only planned fields',()=>{
 const data=workspace([task('a',{planned:'2026-12-31',deadline:'2027-01-04'}),task('b'),task('done',{completed:true})],[{category:'Work',completedAt:localStamp(today)}]);const before=structuredClone(data);const preview=createPlanPreview(data,today,['a','b'],'2027-01-05');assert.deepEqual(data,before);assert.equal(preview.entries[0].oldPlan,'2026-12-31');assert.equal(preview.entries[0].late,true);assert.equal(preview.entries[1].late,false);
 applyNextWeekPlan(data,preview,today);assert.deepEqual(data,{...before,tasks:[{...before.tasks[0],planned:'2027-01-05'},{...before.tasks[1],planned:'2027-01-05'},before.tasks[2]]});
});
test('stale preview, completed/deleted tasks, invalid dates and selection limits reject without partial write',()=>{
 const data=workspace([task('a'),task('b'),task('done',{completed:true})]);const preview=createPlanPreview(data,today,['a','b'],'2027-01-04');data.tasks[1].planned='2027-01-06';const snapshot=structuredClone(data);assert.throws(()=>applyNextWeekPlan(data,preview,today));assert.deepEqual(data,snapshot);
 for(const ids of [[],['a','a'],['missing'],['done'],Array(MAX_PLAN_TASKS+1).fill('a')])assert.throws(()=>createPlanPreview(data,today,ids,'2027-01-04'));
 assert.throws(()=>createPlanPreview(data,today,['a'],today));assert.throws(()=>applyNextWeekPlan(data,preview,'2027-01-04'));assert.deepEqual(data,snapshot);
});
