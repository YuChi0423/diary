import test from 'node:test';
import assert from 'node:assert/strict';
import {createPage, createIDB, flush} from './harness.mjs';

const dayA = '2026-12-01';
const dayB = '2026-12-02';
const entry = text => ({entry_data: [text, '', '', [], 'reflect'], updated_at: '2026-12-01T10:00:00Z'});
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
};
const open = async options => { const page = createPage(options); await flush(); return page; };
const go = async (page, day) => { await page.eval(`switchDay(${JSON.stringify(day)})`); await flush(); };
const writes = page => page.calls.filter(call => call.kind !== 'select');
const records = idb => [...(idb.stores.get('drafts')?.values() ?? [])];
const choose = async (page, text) => {
  const walk = node => [node, ...node.children.flatMap(walk)];
  const button = walk(page.elements['draft-conflict']).find(node => node.tagName === 'BUTTON' && node.textContent.includes(text));
  assert.ok(button, `Missing conflict choice ${text}`);
  await button.onclick(); await flush();
};

test('same-account auth refresh and tab return preserve text without cloud writes', async () => {
  const page = await open();
  await page.input('feeling', '  新內容\n第二行  ');
  page.event('visibilitychange'); page.event('focus');
  await page.auth('account-a', 'TOKEN_REFRESHED');
  assert.equal(page.elements.feeling.value, '  新內容\n第二行  ');
  assert.equal(writes(page).length, 0);
});

test('refresh restores exact original input and feeling choice from browser draft', async () => {
  const idb = createIDB();
  const page = await open({idb});
  await page.input('feeling', '  中文\n尾端空白  ');
  await page.input('feeling-mode', 'other', 'change');
  const refreshed = await open({idb});
  if (!refreshed.elements['draft-conflict'].hidden) await choose(refreshed, '草稿');
  assert.equal(refreshed.elements.feeling.value, '  中文\n尾端空白  ');
  assert.equal(refreshed.elements['feeling-mode'].value, 'other');
  assert.match(refreshed.elements['draft-status'].textContent, /尚未同步/);
  assert.equal(writes(refreshed).length, 0);
});

test('date changes isolate drafts', async () => {
  const page = await open();
  await go(page, dayA); await page.input('feeling', '日期 A');
  await go(page, dayB); await page.input('feeling', '日期 B');
  await go(page, dayA);
  if (!page.elements['draft-conflict'].hidden) await choose(page, '草稿');
  assert.equal(page.elements.feeling.value, '日期 A');
  await go(page, dayB);
  if (!page.elements['draft-conflict'].hidden) await choose(page, '草稿');
  assert.equal(page.elements.feeling.value, '日期 B');
  assert.equal(writes(page).length, 0);
});

test('failed cloud save retains editable and persistent draft', async () => {
  const page = await open({hooks: {upsert: async () => ({error: new Error('Mock failed')})}});
  await page.input('feeling', '失敗仍保留');
  await page.submit(); await flush();
  assert.equal(page.elements.feeling.value, '失敗仍保留');
  assert.ok(records(page.idb).some(record => record.data[0] === '失敗仍保留'));
  assert.match(page.elements.status.textContent, /失敗/);
});

test('new typing during save survives success and newer draft is retained', async () => {
  const gate = deferred();
  const page = await open({hooks: {upsert: () => gate.promise}});
  await page.input('feeling', '送出的版本');
  const save = page.submit(); await flush();
  await page.input('feeling', '等待期間的新版本');
  gate.resolve({error: null}); await save; await flush();
  assert.equal(page.elements.feeling.value, '等待期間的新版本');
  assert.equal(writes(page)[0].payload.entry_data[0], '送出的版本');
  assert.ok(records(page.idb).some(record => record.data[0] === '等待期間的新版本'));
});

test('save completion after date switch affects original date only', async () => {
  const gate = deferred();
  const page = await open({hooks: {upsert: () => gate.promise}});
  await go(page, dayA); await page.input('feeling', 'A 送出');
  const save = page.submit(); await flush();
  await go(page, dayB); await page.input('feeling', 'B 正在編輯');
  gate.resolve({error: null}); await save; await flush();
  assert.equal(page.elements.day.value, dayB);
  assert.equal(page.elements.feeling.value, 'B 正在編輯');
  assert.equal(writes(page)[0].payload.entry_date, dayA);
  assert.equal(page.eval('entriesCache["2026-12-02"]'), undefined);
});

test('delete completion after date switch preserves target date form and cache', async () => {
  const gate = deferred();
  const page = await open({cloud: {'account-a': {[dayA]: entry('A'), [dayB]: entry('B')}}, hooks: {delete: () => gate.promise}});
  await go(page, dayA);
  const remove = page.elements.remove.onclick(); await flush();
  await go(page, dayB); await page.input('feeling', 'B 修改');
  gate.resolve({error: null}); await remove; await flush();
  assert.equal(page.elements.day.value, dayB);
  assert.equal(page.elements.feeling.value, 'B 修改');
  assert.equal(page.eval('entriesCache["2026-12-02"][0]'), 'B');
  assert.equal(page.calls.find(call => call.kind === 'delete').filters.entry_date, dayA);
});

test('late account read cannot replace another account, including A to B to A', async () => {
  const gate = deferred(); let reads = 0;
  const page = createPage({hooks: {select: () => ++reads === 1 ? gate.promise : undefined}});
  await flush();
  await page.auth('account-b');
  await page.input('feeling', '帳號 B 文字');
  await page.auth('account-a');
  await page.input('feeling', '新一輪帳號 A');
  gate.resolve({data: [{entry_date: page.elements.day.value, ...entry('過期 A 回應')}], error: null});
  await flush();
  assert.equal(page.elements.feeling.value, '新一輪帳號 A');
});

test('late save from old account cannot affect newly signed-in account', async () => {
  const gate = deferred();
  const page = await open({hooks: {upsert: () => gate.promise}});
  await page.input('feeling', '帳號 A 的送出');
  const save = page.submit(); await flush();
  await page.auth('account-b'); await page.input('feeling', '帳號 B 私有');
  gate.resolve({error: null}); await save; await flush();
  assert.equal(page.elements.feeling.value, '帳號 B 私有');
  assert.ok(records(page.idb).some(record => record.userId === 'account-b' && record.data[0] === '帳號 B 私有'));
});

test('cloud versus local conflict requires explicit choice and never uploads automatically', async () => {
  const idb = createIDB();
  const first = await open({idb}); await go(first, dayA); await first.input('feeling', '本機舊草稿');
  const page = await open({idb, cloud: {'account-a': {[dayA]: entry('雲端新內容')}}});
  await go(page, dayA);
  assert.equal(page.elements['draft-conflict'].hidden, false);
  assert.equal(page.elements['save-btn'].disabled, true);
  await choose(page, '雲端');
  assert.equal(page.elements.feeling.value, '雲端新內容');
  assert.equal(writes(page).length, 0);
  assert.ok(records(idb).some(record => record.data[0] === '本機舊草稿'));
});

test('IndexedDB failure is visible and preserves typed text', async () => {
  const page = await open(); page.idb.control.failWrite = true;
  await page.input('feeling', '無法保存仍在畫面');
  assert.equal(page.elements.feeling.value, '無法保存仍在畫面');
  assert.match(page.elements['draft-status'].textContent, /無法|失敗/);
  assert.doesNotMatch(page.elements['draft-status'].textContent, /草稿已保存/);
});

test('clear drafts removes current account only', async () => {
  const idb = createIDB(); const page = await open({idb});
  await page.input('feeling', 'A 草稿'); await page.auth('account-b'); await page.input('feeling', 'B 草稿');
  await page.elements['clear-drafts'].onclick(); await flush();
  assert.ok(records(idb).some(record => record.userId === 'account-a'));
  assert.equal(records(idb).filter(record => record.userId === 'account-b').length, 0);
  assert.equal(writes(page).length, 0);
});

test('task additions, changes, completion, and removal persist without cloud writes', async () => {
  const page = await open();
  page.elements['add-task'].onclick(); await flush();
  const row = page.elements.tasks.children[0];
  row.children[1].value = '  待辦原始空白  ';
  row.children[1].dispatchEvent({type: 'input'});
  row.children[0].checked = true; row.children[0].dispatchEvent({type: 'change'});
  await flush();
  const saved = records(page.idb).at(-1);
  assert.equal(saved.data[3][0].text, '  待辦原始空白  ');
  assert.equal(saved.data[3][0].done, true);
  row.children[2].onclick(); await flush();
  assert.equal(records(page.idb).at(-1).data[3].some(task => task.text.includes('待辦')), false);
  assert.equal(writes(page).length, 0);
});

test('successful save clears only the confirmed draft version', async () => {
  const page = await open(); await page.input('feeling', '確認完成');
  assert.equal(records(page.idb).length, 1);
  await page.submit(); await flush();
  assert.equal(records(page.idb).length, 0);
  assert.equal(page.elements.feeling.value, '確認完成');
});

test('another tab newer branch is preserved after first tab save succeeds', async () => {
  const idb = createIDB(); const gate = deferred();
  const first = await open({idb, hooks: {upsert: () => gate.promise}});
  await first.input('feeling', '分頁一送出');
  const save = first.submit(); await flush();
  const second = await open({idb}); await second.input('feeling', '分頁二較新');
  gate.resolve({error: null}); await save; await flush();
  assert.ok(records(idb).some(record => record.data[0] === '分頁二較新'));
  assert.equal(second.elements.feeling.value, '分頁二較新');
});

test('two tab branches require a choice instead of last-writer overwrite', async () => {
  const idb = createIDB();
  const first = await open({idb}); await first.input('feeling', '分頁一內容');
  const second = await open({idb}); await second.input('feeling', '分頁二內容');
  const third = await open({idb});
  assert.equal(third.elements['draft-conflict'].hidden, false);
  assert.equal(records(idb).length, 2);
  assert.equal(writes(third).length, 0);
});

test('failed left-page task update leaves cache and checkbox unchanged', async () => {
  const row = entry('先前日記'); row.entry_data[3] = [{text: '待辦', done: false}];
  const page = await open({cloud: {'account-a': {[dayA]: row}}, hooks: {upsert: async () => ({error: new Error('Mock failure')})}});
  const content = page.elements['previous-entry'];
  const checkbox = content.children[1].children[0].children[0].children[0];
  checkbox.checked = true; await checkbox.onchange(); await flush();
  assert.equal(checkbox.checked, false);
  assert.equal(page.eval('entriesCache["2026-12-01"][3][0].done'), false);
});

test('delete failure preserves original cloud cache and current draft', async () => {
  const page = await open({cloud: {'account-a': {[dayA]: entry('原始雲端')}}, hooks: {delete: async () => ({error: new Error('Mock failure')})}});
  await go(page, dayA); await page.input('feeling', '本機編輯');
  await page.elements.remove.onclick(); await flush();
  assert.equal(page.eval('entriesCache["2026-12-01"][0]'), '原始雲端');
  assert.equal(page.elements.feeling.value, '本機編輯');
  assert.ok(records(page.idb).some(record => record.data[0] === '本機編輯'));
});

test('delete success cannot remove text typed during delete request', async () => {
  const gate = deferred();
  const page = await open({cloud: {'account-a': {[dayA]: entry('原始雲端')}}, hooks: {delete: () => gate.promise}});
  await go(page, dayA);
  const remove = page.elements.remove.onclick(); await flush();
  await page.input('feeling', '刪除期間新字');
  gate.resolve({error: null}); await remove; await flush();
  assert.equal(page.elements.feeling.value, '刪除期間新字');
  assert.ok(records(page.idb).some(record => record.data[0] === '刪除期間新字'));
});

test('account logout clears visible private content but retains account draft', async () => {
  const page = await open(); await page.input('feeling', '帳號 A 私有草稿');
  await page.elements['logout-btn'].onclick(); await flush();
  assert.equal(page.elements.feeling.value, '');
  assert.equal(page.elements['app-content'].hidden, true);
  assert.ok(records(page.idb).some(record => record.data[0] === '帳號 A 私有草稿'));
  await page.auth('account-b');
  assert.equal(page.elements.feeling.value, '');
  await page.auth('account-a');
  assert.equal(page.elements.feeling.value, '帳號 A 私有草稿');
});

test('cloud read failure still restores local draft without uploading', async () => {
  const idb = createIDB(); const first = await open({idb}); await first.input('feeling', '離線草稿');
  const page = await open({idb, hooks: {select: async () => ({data: null, error: new Error('Mock offline')})}});
  assert.equal(page.elements.feeling.value, '離線草稿');
  assert.equal(writes(page).length, 0);
});

test('corrupt local draft is preserved and reported without pretending saved', async () => {
  const idb = createIDB(); const first = await open({idb}); await first.input('feeling', '測試草稿');
  const record = records(idb)[0]; record.data = null;
  idb.stores.get('drafts').set(record.id, record);
  const page = await open({idb});
  assert.match(page.elements['draft-status'].textContent, /損壞|無法/);
  assert.equal(records(idb).length, 1);
});

test('clear pending cannot reset a newly selected date editor', async () => {
  const page = await open({cloud: {'account-a': {[dayB]: entry('B 雲端')}}});
  await go(page, dayA); await page.input('feeling', 'A 草稿');
  page.idb.control.writeDelay = 100;
  const clearing = page.elements['clear-drafts'].onclick(); await flush(5);
  await go(page, dayB);
  if (page.elements.day.value === dayB && !page.elements.feeling.disabled) {
    await page.input('feeling', 'B 清除等待期間新字');
  }
  await clearing; await flush();
  if (page.elements.day.value === dayB && page.elements.feeling.value === 'B 清除等待期間新字') {
    assert.ok(page.eval('currentDraft'), 'Clear completion must not reset another date draft');
    assert.match(page.elements['draft-status'].textContent, /尚未同步|保存/);
  } else {
    assert.equal(page.elements.day.value, dayA, 'Date navigation must be blocked while clear is pending');
  }
});

test('invalid metadata is retained and reported as corrupt', async () => {
  const idb = createIDB(); const first = await open({idb}); await first.input('feeling', '壞 metadata 草稿');
  const record = records(idb)[0]; record.updatedAt = 123;
  idb.stores.get('drafts').set(record.id, record);
  const page = await open({idb});
  assert.match(page.elements['draft-status'].textContent, /損壞|無法/);
  assert.equal(records(idb).length, 1);
});

test('logout hides and locks editor before pending draft write completes', async () => {
  const page = await open(); page.idb.control.writeDelay = 100;
  page.elements.feeling.value = '登出前最後內容';
  page.elements.feeling.dispatchEvent({type: 'input'});
  const logout = page.elements['logout-btn'].onclick();
  assert.equal(page.elements.feeling.disabled, true);
  assert.equal(page.elements['app-content'].hidden, true);
  await logout; await flush();
  assert.equal(page.elements.feeling.value, '');
  assert.ok(records(page.idb).some(record => record.data[0] === '登出前最後內容'));
});

test('queued old auth event cannot re-open a signed-out account', async () => {
  const page = await open();
  page.emitAuth('account-a', 'SIGNED_IN');
  const logout = page.elements['logout-btn'].onclick();
  await logout; await flush();
  assert.equal(page.eval('currentUser'), null);
  assert.equal(page.elements['app-content'].hidden, true);
});

test('clearing a conflict restores an editable form', async () => {
  const idb = createIDB();
  const first = await open({idb}); await go(first, dayA); await first.input('feeling', '舊草稿');
  const page = await open({idb, cloud: {'account-a': {[dayA]: entry('雲端內容')}}});
  await go(page, dayA);
  assert.equal(page.elements['draft-conflict'].hidden, false);
  await page.elements['clear-drafts'].onclick(); await flush();
  assert.equal(page.elements['draft-conflict'].hidden, true);
  assert.equal(page.elements.feeling.disabled, false);
  await page.input('feeling', '清除後新草稿');
  assert.ok(records(idb).some(record => record.data[0] === '清除後新草稿'));
});

test('background delete refreshes history and previous page without refilling editor', async () => {
  const gate = deferred();
  const page = await open({cloud: {'account-a': {[dayA]: entry('即將刪除 A')}}, hooks: {delete: () => gate.promise}});
  await go(page, dayA);
  const remove = page.elements.remove.onclick(); await flush();
  await go(page, dayB); await page.input('feeling', 'B 保持編輯');
  const revision = page.eval('currentDraft.revision');
  assert.equal(page.elements['previous-date'].textContent, dayA);
  gate.resolve({error: null}); await remove; await flush();
  assert.equal(page.elements.feeling.value, 'B 保持編輯');
  assert.equal(page.eval('currentDraft.revision'), revision);
  assert.equal(page.elements.history.children.some(item => item.children[0].textContent.includes(dayA)), false);
  assert.notEqual(page.elements['previous-date'].textContent, dayA);
});

test('background save refreshes history and previous page without refilling editor', async () => {
  const gate = deferred();
  const page = await open({cloud: {'account-a': {[dayA]: entry('A 舊雲端')}}, hooks: {upsert: () => gate.promise}});
  await go(page, dayA); await page.input('feeling', 'A 新同步內容');
  const save = page.submit(); await flush();
  await go(page, dayB); await page.input('feeling', 'B 保持編輯');
  const revision = page.eval('currentDraft.revision');
  gate.resolve({error: null}); await save; await flush();
  assert.equal(page.elements.feeling.value, 'B 保持編輯');
  assert.equal(page.eval('currentDraft.revision'), revision);
  assert.ok(page.elements.history.children.some(item => item.children[0].textContent.includes('A 新同步內容')));
  assert.ok(page.elements['previous-entry'].children.some(node => node.textContent === 'A 新同步內容'));
});

test('background task completion refreshes previous page after navigation without refilling editor', async () => {
  const gate = deferred(); const oldEntry = entry('A 待辦');
  oldEntry.entry_data[3] = [{text: '完成任務', done: false}];
  const page = await open({cloud: {'account-a': {[dayA]: oldEntry}}, hooks: {upsert: () => gate.promise}});
  const checkbox = page.elements['previous-entry'].children[1].children[0].children[0].children[0];
  checkbox.checked = true; const updating = checkbox.onchange(); await flush();
  await go(page, dayB); await page.input('feeling', 'B 任務等待中新字');
  const revision = page.eval('currentDraft.revision');
  gate.resolve({error: null}); await updating; await flush();
  assert.equal(page.elements.feeling.value, 'B 任務等待中新字');
  assert.equal(page.eval('currentDraft.revision'), revision);
  const updated = page.elements['previous-entry'].children[1].children[0].children[0].children[0];
  assert.equal(updated.checked, true);
});
