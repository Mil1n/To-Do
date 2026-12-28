import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayKey, dueReminders, monthGrid, parseInput, resolveDue, shiftDay,
  clockText, newTimer, secondsLeft, toggleTimer,
} from '../planner.js';
import {
  archiveCompleted, completeMany, createTask, filterTasks, getStats, insights,
  normalizeTasks, sanitizeData, sortTasks, toggleTask,
} from '../tasks.js';

test('quick add recognises Russian tokens without eating invalid input', () => {
  const today = '2026-12-31';
  assert.deepEqual(parseInput('Купить продукты завтра в 18:00 #Покупки !важно', today), {
    title: 'Купить продукты', deadline: '2027-01-01', time: '18:00', category: 'Покупки', priority: 'high',
  });
  assert.deepEqual(parseInput('Сдать 12.02 в 9:05', today), {
    title: 'Сдать', deadline: '2027-02-12', time: '09:05',
  });
  assert.deepEqual(parseInput('План 31.02 24:10', today), { title: 'План 31.02 24:10' });
  assert.deepEqual(parseInput('Завтра', today), { title: 'Завтра' });
  assert.equal(resolveDue({ time: '14:00' }, new Date(2026, 11, 31, 15)), '2027-01-01');
});

test('local dates, Monday calendar and stats use an explicit clock', () => {
  assert.equal(dayKey(new Date(2026, 5, 1, 0, 1)), '2026-06-01');
  assert.equal(dayKey(new Date(2026, 5, 1, 23, 59)), '2026-06-01');
  assert.equal(monthGrid('2026-02-15')[0], '2026-01-26');
  assert.equal(shiftDay('2024-02-28', 1), '2024-02-29');
  const tasks = [createTask({ title: 'A', deadline: '2026-02-12' })];
  assert.equal(getStats(tasks, '2026-02-12').dueToday, 1);
  assert.equal(getStats(tasks, '2026-02-13').overdue, 1);
});

test('single and bulk completion keep a single monthly successor across February', () => {
  const now = new Date(2024, 0, 31, 12);
  const task = createTask({ title: 'Дом', repeat: 'monthly', deadline: '2024-01-31', time: '12:00',
    notes: 'Заметка', subtasks: [{ title: 'Шаг', completed: true }] });
  const result = completeMany([task], [task.id], now);
  assert.equal(result.length, 2);
  assert.equal(result[0].deadline, '2024-02-29');
  assert.equal(result[0].time, '12:00');
  assert.equal(result[0].notes, 'Заметка');
  assert.equal(result[0].subtasks[0].completed, false);
  assert.equal(task.subtasks[0].completed, true);
  assert.equal(toggleTask(toggleTask(result, task.id, now), task.id, now).length, 2);
  assert.equal(toggleTask(normalizeTasks(result), result[0].id, now)[0].deadline, '2024-03-31');
  assert.deepEqual(completeMany(result, [task.id], now), result);
});

test('cleanup retains counts and streaks without storing task contents', () => {
  const tasks = [1, 2, 3].map(d => createTask({
    title: 'Личное', completed: true, completedAt: new Date(2026, 1, d, 0, 30).toISOString(),
  }));
  const previous = insights(tasks, '2026-02-03', 7);
  const after = archiveCompleted(tasks);
  assert.deepEqual(insights(after.history, '2026-02-03', 7), previous);
  assert.equal(previous.streak, 3);
  assert.equal(previous.series.at(-1).count, 1);
  assert.deepEqual(Object.keys(after.history[0]).sort(), ['category', 'completedAt']);
  assert.deepEqual(archiveCompleted(after.tasks, after.history), after);
});

test('legacy import, pinned sorting and day planning are independent of due dates', () => {
  const data = sanitizeData([{ title: 'Дом', category: 'Дом' },
    { title: 'Встреча', category: 'Клуб', planned: '2026-03-13', pinned: true }]);
  assert.ok(data.categories.includes('Клуб'));
  assert.equal(filterTasks(data.tasks, 'myDay', '2026-03-13').length, 1);
  assert.equal(filterTasks(data.tasks, 'myDay', '2026-03-14').length, 0);
  assert.equal(sortTasks(data.tasks, 'deadline')[0].title, 'Встреча');
  assert.deepEqual(sanitizeData(JSON.parse(JSON.stringify(data))), data);
  assert.throws(() => sanitizeData({ tasks: [{}] }));
});

test('one reminder per deadline, never for a completed task', () => {
  const task = createTask({ title: 'Звонок', deadline: '2026-04-04', time: '09:00' });
  const due = new Date(2026, 3, 4, 8, 45).getTime();
  assert.deepEqual(dueReminders([task], {}, due - 1, 15), []);
  assert.deepEqual(dueReminders([task], {}, due, 15), [task]);
  assert.deepEqual(dueReminders([task], { [task.id]: due }, due, 15), []);
  assert.deepEqual(dueReminders([{ ...task, completed: true }], {}, due, 15), []);
});

test('focus timer handles pause, reload and delayed background ticks', () => {
  const running = toggleTimer(newTimer('focus', 'task'), 100);
  assert.equal(clockText(secondsLeft(running, 60100)), '24:00');
  const paused = toggleTimer(running, 61100);
  assert.equal(secondsLeft(paused, 100000), 1439);
  const resumed = JSON.parse(JSON.stringify(toggleTimer(paused, 110000)));
  assert.equal(secondsLeft(resumed, 2000000), 0);
  assert.equal(newTimer('break').remaining, 300);
});

test('calendar export includes only active deadlines and uses local wall-clock time', async () => {
  const { calendarFile } = await import('../planner.js');
  const data = calendarFile([{id:'1', title:'Встреча; A,B\nLine', deadline:'2026-12-29', time:'08:30'},
    {id:'2',title:'Продукты',deadline:'2026-12-30'},{id:'3',title:'Done',deadline:'2026-12-29',completed:true},
    {id:'4',title:'No date',deadline:''}], new Date('2026-12-28T07:00:00Z'));
  assert.match(data,/DTSTART:20261229T083000/);
  assert.match(data,/DTSTART;VALUE=DATE:20261230/);
  assert.ok(data.includes('Встреча\\; A\\,B\\nLine'));
  assert.ok(!data.includes('Done')&&!data.includes('No date'));
});

test('day planning respects estimated duration and timed deadlines',async()=>{
 const {planDay}=await import('../planner.js');
 const tasks=[{id:'a',title:'Late today',deadline:'2026-01-02',time:'09:15'},{id:'b',title:'Next',priority:'high'},{id:'c',title:'Done',completed:true}];
 const plan=planDay(tasks,'2026-01-02','09:00',60,{a:20,b:30});
 assert.deepEqual(plan.blocks.map(b=>b.task.id),['b']);assert.equal(plan.remaining,30);assert.equal(plan.omitted.length,1);
});
