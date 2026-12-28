import test from 'node:test';
import assert from 'node:assert/strict';
import {addTask,createTask} from '../tasks.js';
import {emptyStudio,normalizeStudio} from '../studio-state.js';
import {BUILTIN_TEMPLATES,TEMPLATE_LIMIT,ITEM_LIMIT,SUBTASK_LIMIT,normalizeTemplate,normalizeTemplateList,templateFromTasks,planTemplate,applyTemplate,mountTemplates} from '../studio-templates.js';
const workspace=()=>({tasks:[createTask({title:'Existing',id:'existing',category:'Работа',completed:true,
  completedAt:'2026-01-01T10:00:00Z',deadline:'2026-01-01',repeat:'weekly',planned:'2026-01-01',pinned:true,
  notes:'Existing note',subtasks:[{title:'Done step',completed:true}]})],categories:['Личное','Работа','Учёба','Дом','Покупки'],
  history:[{category:'Работа',completedAt:'2026-01-01T10:00:00Z'}],studio:emptyStudio()});
const template=()=>({id:'fixture-template',name:'  Fixture  ',items:[
  {title:'  First  ',category:'Работа',priority:'high',notes:'  Note  ',subtasks:['  Step  ']},
  {title:'Second',category:'Absent',priority:'low',notes:'',subtasks:[]},
]});
test('template validation, bounds and actual workspace metadata compatibility',()=>{
  const value=normalizeTemplate(template());
  assert.equal(value.name,'Fixture');assert.equal(value.items[0].title,'First');assert.deepEqual(value.items[0].subtasks,['Step']);assert.equal(value.items[0].notes,'Note');
  const data=workspace();data.studio.templates=[value];
  assert.deepEqual(normalizeStudio(data.studio,data.tasks).templates,[value]);
  for(const bad of [{...template(),name:' '},{...template(),id:'../bad'},{...template(),items:[]},
    {...template(),items:Array(ITEM_LIMIT+1).fill(template().items[0])},
    {...template(),items:[{...template().items[0],title:'x'.repeat(161)}]},
    {...template(),items:[{...template().items[0],category:'x'.repeat(33)}]},
    {...template(),items:[{...template().items[0],priority:'bad'}]},
    {...template(),items:[{...template().items[0],notes:'x'.repeat(1001)}]},
    {...template(),items:[{...template().items[0],subtasks:Array(SUBTASK_LIMIT+1).fill('x')}]}])assert.throws(()=>normalizeTemplate(bad));
  assert.throws(()=>normalizeTemplateList([value,value]));
  assert.throws(()=>normalizeTemplateList(Array.from({length:TEMPLATE_LIMIT+1},(_,i)=>({...value,id:'id'+i}))));
});
test('built-in examples are valid, immutable and do not auto-add',()=>{
  const data=workspace(),before=structuredClone(data);
  assert.equal(BUILTIN_TEMPLATES.length,4);
  for(const example of BUILTIN_TEMPLATES){
    assert.ok(normalizeTemplate(example).items.length);
    assert.ok(planTemplate(data,example).length);
  }
  assert.deepEqual(data,before);assert.equal(data.studio.templates.length,0);
});
test('explicit category resolution, invalid dates and missing fallback',()=>{
  const data=workspace(),value=template();
  assert.throws(()=>planTemplate(data,value),/существующую категорию/);
  const items=planTemplate(data,value,{fallback:'Личное'});
  assert.deepEqual(items.map(row=>row.category),['Работа','Личное']);
  assert.ok(items.every(row=>row.deadline===''));
  assert.deepEqual(planTemplate(data,value,{category:'Дом',deadline:'2026-12-29'}).map(row=>[row.category,row.deadline]),[['Дом','2026-12-29'],['Дом','2026-12-29']]);
  assert.throws(()=>planTemplate(data,value,{fallback:'Missing'}));
  assert.throws(()=>planTemplate(data,value,{fallback:'Работа',deadline:'2026-02-30'}));
});
test('copy explicitly selected actual task fields only, no old dates/id/completion',()=>{
  const data=workspace(),value=templateFromTasks(data.tasks,'new-template','Copy');
  assert.deepEqual(value.items,[{title:'Existing',category:'Работа',priority:'medium',notes:'Existing note',subtasks:['Done step']}]);
  for(const key of ['id','completed','completedAt','deadline','planned','pinned','repeat','createdAt','nextId'])assert.equal(key in value.items[0],false,key);
  assert.throws(()=>templateFromTasks([],'x','Empty'));
});
test('apply via actual addTask produces fresh IDs, unfinished steps, original order, no mutation or copied dates',()=>{
  const data=workspace(),before=structuredClone(data),value=template();
  const first=applyTemplate(data,value,{fallback:'Личное'});
  assert.equal(first.tasks.length,3);assert.equal(first.created.length,2);
  assert.deepEqual(first.tasks.slice(0,2).map(row=>row.title),['First','Second']);
  assert.equal(new Set(first.tasks.map(row=>row.id)).size,3);
  assert.ok(first.tasks.slice(0,2).every(row=>!row.completed&&!row.completedAt&&!row.deadline&&!row.planned&&!row.pinned&&row.repeat==='none'));
  assert.deepEqual(first.tasks[0].subtasks,[{title:'Step',completed:false}]);
  assert.deepEqual(data,before);assert.deepEqual(first.tasks[2],before.tasks[0]);
  const second=applyTemplate({...data,tasks:first.tasks},value,{fallback:'Личное'});
  assert.equal(second.tasks.length,5);assert.equal(new Set(second.tasks.map(row=>row.id)).size,5);
  assert.equal(data.history.length,1);assert.equal(data.studio.templates.length,0);
});
test('mount preview applies one transaction only, deliberate reopen permits second application',()=>{
  class Node{
    constructor(tag){this.tagName=tag;this.children=[];this.handlers={};this.textContent='';this.value='';this.hidden=false;this.checked=false;}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    addEventListener(name,fn){this.handlers[name]=fn;}
    setAttribute(name,val){this[name]=val;}
    focus(){} remove(){}
  }
  let state=workspace(),mutations=0,controller;
  const root=new Node('root');root.ownerDocument={createElement:tag=>new Node(tag)};
  controller=mountTemplates(root,{getData:()=>structuredClone(state),today:()=> '2026-12-28',change:(_label,fn)=>{const copy=structuredClone(state);fn(copy);copy.studio=normalizeStudio(copy.studio,copy.tasks);state=copy;mutations++;return true;}});
  const all=node=>[node,...node.children.flatMap(all)],nodes=()=>all(root);
  const find=text=>nodes().find(node=>node.tagName==='button'&&node.textContent===text);
  const preview=()=>find('Просмотр и применение').handlers.click();
  preview();const apply=find('Создать задачи');assert.equal(apply.disabled,false);
  apply.handlers.click();assert.equal(mutations,1);assert.equal(state.tasks.length,4);
  apply.handlers.click();assert.equal(mutations,1);
  preview();apply.handlers.click();assert.equal(mutations,2);assert.equal(state.tasks.length,7);
  controller.destroy();
});
