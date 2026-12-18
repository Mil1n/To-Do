import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

test('server protects user data, rejects stale writes and invalidates logout', async t => {
  const server = createApp(':memory:');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = (path, method, cookie = '', data) => fetch(url + '/api/' + path, {
    method, headers: { 'X-Todo': '1', Cookie: cookie, 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
  });
  assert.match(await (await fetch(url)).text(), /task-input/);
  assert.equal((await fetch(url + '/server.mjs')).status, 404);
  assert.equal((await fetch(url + '/api/data')).status, 403);
  assert.equal((await call('data', 'GET')).status, 401);
  const user = { name: 'testing', password: 'a-test-password' };
  const cookie = response => response.headers.get('set-cookie').split(';')[0];
  const response = await call('register', 'POST', '', user);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  const first = cookie(response);
  assert.equal((await call('login', 'POST', '', { ...user, password: 'wrong-password' })).status, 401);
  const second = cookie(await call('login', 'POST', '', user));
  const body = { name: user.name, version: 0, data: { tasks: [{ title: 'Звонок' }] } };
  assert.equal((await call('data', 'PUT', first, body)).status, 200);
  assert.equal((await call('data', 'PUT', second, body)).status, 409);
  const saved = await (await call('data', 'GET', second)).json();
  assert.equal(saved.version, 1);
  assert.equal(saved.data.tasks[0].title, 'Звонок');
  const other = cookie(await call('register', 'POST', '', { ...user, name: 'another' }));
  assert.equal((await (await call('data', 'GET', other)).json()).data, null);
  assert.equal((await call('data', 'PUT', other, body)).status, 403);
  assert.equal((await call('logout', 'POST', first)).status, 200);
  assert.equal((await call('data', 'GET', first)).status, 401);
  assert.equal((await call('data', 'GET', second)).status, 200);
});
