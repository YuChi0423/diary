import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {empty, completion, monday, shift, taipeiDay, valid, createModel} = createRequire(import.meta.url)('../weekly-growth.js');
const clone = structuredClone;
function setup(options = {}) {
  const records = new Map(), rows = new Map();
  const local = {
    async put(x) { if (options.localFail) throw Error('quota'); records.set(x.id, clone(x)); },
    async list(project, user, week) { return [...records.values()].filter(x => x.project === project && x.user === user && x.week === week).map(x => clone(x)); },
    async remove(x) { if (records.get(x.id)?.revision === x.revision) records.delete(x.id); },
    async clear(project, user) { for (const [id, r] of records) if (r.project === project && r.user === user) records.delete(id); }
  };
  const cloud = {
    async get(u, w) { if (options.readFail) throw Error('offline'); return clone(rows.get(u + w) ?? null); },
    async save(u, w, data, rev) {
      if (options.wait) await options.wait;
      if (options.saveFail) throw Error('offline');
      const old = rows.get(u + w);
      if ((old?.revision ?? null) !== rev) { const e = Error('conflict'); e.code = 'CONFLICT'; throw e; }
      const row = {data: clone(data), revision: (rev ?? 0) + 1, updated_at: new Date().toISOString()}; rows.set(u + w, row); return clone(row);
    }
  };
  const model = createModel({cloud, local, project: 'fake.invalid', writer: options.writer ?? 'tab-a'});
  return {model, records, rows, cloud, local, options};
}
function edit(model, text) { const d = model.state().data; d.deliverable = text; model.edit(d); }
test('Taipei Monday-Sunday and cross-year weeks', () => {
  assert.equal(monday('2027-01-01'), '2026-12-28'); assert.equal(shift('2026-12-28', 6), '2027-01-03');
  assert.equal(taipeiDay(new Date('2026-12-06T16:00:00Z')), '2026-12-07'); assert.equal(monday('2026-12-06'), '2026-11-30');
});
test('completion includes only applicable items and priorities excluded', () => {
  const d = empty(); d.items[0] = 'done'; d.items[1] = 'na'; d.priorities[0].done = true;
  assert.deepEqual(completion(d), {done: 1, total: 14, percent: 7}); d.items.fill('na'); assert.equal(completion(d).percent, null);
});
test('untrusted malformed priorities do not throw', () => { const d = empty(); d.priorities[0] = null; assert.equal(!!valid(d), false); });
test('toggle, uncheck, na and partial reflections persist without upload', async () => {
  const s = setup(); await s.model.setUser('A'); const d = empty(); d.items[0] = 'done'; d.reflections[0] = 'partial'; s.model.edit(d); await s.model.idle();
  d.items[0] = 'todo'; d.items[1] = 'na'; s.model.edit(d); await s.model.idle(); assert.equal(s.rows.size, 0); assert.deepEqual([...s.records.values()][0].data, d);
});
test('save and reload preserves weekly values', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'result'); await s.model.save(); await s.model.load(); assert.equal(s.model.state().data.deliverable, 'result'); assert.equal(s.model.state().base.revision, 1);
});
test('reload requires explicit draft choice, never silently replaces cloud', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'draft'); await s.model.idle(); await s.model.load(); assert.equal(s.model.state().ready, false); assert.equal(s.model.state().conflicts[0].data.deliverable, 'draft'); assert.equal(s.rows.size, 0);
});
test('choose cloud retains original same-tab branch', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'keep this'); await s.model.idle(); await s.model.load(); s.model.choose(null); await s.model.idle(); assert.ok([...s.records.values()].some(x => x.data.deliverable === 'keep this'));
});
test('week switch retains independent drafts', async () => {
  const s = setup(); await s.model.setUser('A'); const week = s.model.state().week; edit(s.model, 'first'); await s.model.load(shift(week, -7)); edit(s.model, 'second'); await s.model.load(week); assert.equal(s.model.state().conflicts[0].data.deliverable, 'first');
});
test('same account refresh preserves editing and account changes hide old data', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'private A'); await s.model.setUser('A'); assert.equal(s.model.state().data.deliverable, 'private A'); await s.model.setUser('B'); assert.equal(s.model.state().data.deliverable, ''); assert.equal(s.model.state().conflicts.length, 0);
});
test('save failure retains draft', async () => {
  const s = setup({saveFail: true}); await s.model.setUser('A'); edit(s.model, 'retain'); await s.model.save(); assert.match(s.model.state().status, /失敗/); assert.ok([...s.records.values()].some(x => x.data.deliverable === 'retain'));
});
test('typing while save pending is not overwritten', async () => {
  let release; const s = setup({wait: new Promise(r => { release = r; })}); await s.model.setUser('A'); edit(s.model, 'submitted'); const saving = s.model.save(); await s.model.idle(); edit(s.model, 'new typing'); release(); await saving; assert.equal(s.model.state().data.deliverable, 'new typing'); assert.ok(s.model.state().hasDraft); assert.equal([...s.rows.values()][0].data.deliverable, 'submitted');
});
test('pending save cannot refill another week', async () => {
  let release; const s = setup({wait: new Promise(r => { release = r; })}); await s.model.setUser('A'); const w = s.model.state().week; edit(s.model, 'old'); const saving = s.model.save(); await s.model.idle(); await s.model.load(shift(w, 7)); edit(s.model, 'new week'); release(); await saving; assert.equal(s.model.state().data.deliverable, 'new week'); assert.equal(s.model.state().week, shift(w, 7));
});
test('late old account save cannot modify new account view', async () => {
  let release; const s = setup({wait: new Promise(r => { release = r; })}); await s.model.setUser('A'); edit(s.model, 'A'); const saving = s.model.save(); await s.model.idle(); await s.model.setUser('B'); edit(s.model, 'B'); release(); await saving; assert.equal(s.model.state().data.deliverable, 'B');
});
test('CAS collision preserves cloud and local for explicit comparison', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'local'); const w = s.model.state().week; const remote = empty(); remote.deliverable = 'remote'; s.rows.set('A' + w, {data: remote, revision: 1}); await s.model.save(); assert.equal(s.model.state().conflicts[0].data.deliverable, 'local'); assert.equal(s.model.state().base.data.deliverable, 'remote'); assert.equal(s.model.state().ready, false);
});
test('conflict refetch failure resolves safely with retained draft', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'local'); s.cloud.save = async () => { const e = Error('conflict'); e.code = 'CONFLICT'; throw e; }; s.options.readFail = true; await assert.doesNotReject(s.model.save()); assert.match(s.model.state().status, /無法讀取最新版本/); assert.ok(s.model.state().hasDraft);
});
test('local quota failure prevents cloud save', async () => {
  const s = setup({localFail: true}); await s.model.setUser('A'); edit(s.model, 'keep visible'); await s.model.save(); assert.equal(s.rows.size, 0); assert.equal(s.model.state().data.deliverable, 'keep visible'); assert.ok(s.model.state().localFailed);
});
test('failed local persistence cancels navigation without losing visible text', async () => {
  const s = setup(); await s.model.setUser('A'); const week = s.model.state().week; s.options.localFail = true; edit(s.model, 'irreplaceable'); await s.model.load(shift(week, 7)); assert.equal(s.model.state().week, week); assert.equal(s.model.state().data.deliverable, 'irreplaceable'); assert.equal(s.model.state().ready, true);
});
test('clear does not resurrect data on lifecycle persistence, but later edits save', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'remove local'); await s.model.idle(); await s.model.clear(); await s.model.persist(); assert.equal(s.records.size, 0); assert.equal(s.model.state().data.deliverable, 'remove local'); edit(s.model, 'new edit'); await s.model.idle(); assert.equal(s.records.size, 1);
});
test('clear affects only current account', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'A'); await s.model.setUser('B'); edit(s.model, 'B'); await s.model.idle(); await s.model.clear(); assert.ok([...s.records.values()].some(x => x.user === 'A')); assert.ok(![...s.records.values()].some(x => x.user === 'B'));
});
test('malformed conflict cloud data never becomes editable state', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'keep'); s.cloud.save = async () => { const e = Error(); e.code = 'CONFLICT'; throw e; }; s.cloud.get = async () => ({data: {priorities: [null]}, revision: 2}); await assert.doesNotReject(s.model.save()); assert.equal(s.model.state().data.deliverable, 'keep'); assert.match(s.model.state().status, /格式不相容/);
});
test('account A local quota failure cannot prevent B loading or reveal A', async () => {
  const s = setup(); await s.model.setUser('A'); s.options.localFail = true; edit(s.model, 'A rescue'); await s.model.load(shift(s.model.state().week, 7)); await assert.doesNotReject(s.model.setUser('B')); assert.equal(s.model.state().user, 'B'); assert.equal(s.model.state().data.deliverable, ''); assert.equal(s.model.state().ready, true); await s.model.setUser('A'); assert.equal(s.model.state().conflicts[0].data.deliverable, 'A rescue');
});
test('account change while clearing old account cannot leave new editor locked', async () => {
  const s = setup(); await s.model.setUser('A'); edit(s.model, 'A'); await s.model.idle();
  let release; const gate = new Promise(resolve => { release = resolve; }); const originalClear = s.local.clear;
  s.local.clear = async (...args) => { await gate; return originalClear(...args); };
  const clearing = s.model.clear(); await s.model.setUser('B'); release(); await clearing;
  assert.equal(s.model.state().user, 'B'); assert.equal(s.model.state().ready, true); assert.equal(s.model.state().data.deliverable, '');
});
