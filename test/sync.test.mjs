import test from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../storage.js';
import { sanitizeData } from '../tasks.js';

function localStore(t) {
  const values = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
}

test('workspace keeps edits made during an upload and resolves offline conflicts explicitly', async t => {
  localStore(t);
  let online = true;
  let duringUpload;
  const remote = { name: 'alex', version: 0, data: null };
  async function request(path, method, body) {
    if (path !== 'data') return { name: remote.name };
    if (method === 'PUT') {
      if (remote.version !== body.version) throw Object.assign(new Error('Conflict'), { status: 409 });
      remote.data = body.data;
      remote.version++;
      duringUpload?.();
    }
    return { ...remote };
  }
  function workspace() {
    const state = new Workspace(() => {}, () => {}, request, () => online);
    state.schedule = () => {};
    return state;
  }
  localStorage.setItem('todo.tasks.v3', JSON.stringify([{ title: 'Гость' }]));
  const state = workspace();
  await state.signIn('register', 'alex', '', true);
  assert.equal(remote.data.tasks[0].title, 'Гость');
  assert.equal(state.account.version, 1);
  state.save(sanitizeData([{ title: 'Первая правка' }]));
  duringUpload = () => state.save(sanitizeData([{ title: 'Вторая правка' }]));
  await state.sync();
  assert.equal(state.account.dirty, true);
  assert.equal(state.data.tasks[0].title, 'Вторая правка');
  assert.equal(remote.data.tasks[0].title, 'Первая правка');
  duringUpload = null;
  await state.sync();
  assert.equal(state.account.dirty, false);
  remote.version++;
  state.save(sanitizeData([{ title: 'Моя версия' }]));
  await state.sync();
  assert.equal(state.conflict.version, 4);
  assert.equal(remote.data.tasks[0].title, 'Вторая правка');
  await state.resolve(true);
  assert.equal(remote.data.tasks[0].title, 'Моя версия');
  online = false;
  state.save(sanitizeData([{ title: 'Офлайн' }]));
  const reloaded = workspace();
  assert.equal(reloaded.data.tasks[0].title, 'Офлайн');
  remote.version++;
  online = true;
  await reloaded.sync();
  assert.ok(reloaded.conflict);
  await reloaded.resolve(false);
  assert.equal(reloaded.data.tasks[0].title, 'Моя версия');
  assert.equal(reloaded.account.dirty, false);
  await reloaded.signOut();
  assert.equal(reloaded.account, null);
  assert.equal(reloaded.data.tasks[0].title, 'Гость');
});

test('a late response cannot restore session data after logout in another tab', async t => {
  localStore(t);
  const remote = { name: 'alex', version: 1, data: sanitizeData([{ title: 'Приватная' }]) };
  const state = new Workspace(() => {}, () => {}, async () => ({ ...remote }), () => true);
  await state.signIn('login', 'alex', '', false);
  state.schedule = () => {};
  state.save(sanitizeData([{ title: 'Изменена' }]));
  const pending = state.sync();
  localStorage.removeItem('todo.v4.session');
  state.load();
  await pending;
  assert.equal(state.account, null);
  assert.equal(state.data.tasks.length, 0);
  assert.equal(localStorage.getItem('todo.v4.session'), null);
});
