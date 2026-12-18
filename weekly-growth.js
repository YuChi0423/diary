(function (root) {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  const groups = [
    ['知識與專業成長', ['累積至少5小時的專注學習', '將至少一項所學應用於實際問題', '完成一項具體且可見的學習成果']],
    ['長期目標與價值創造', ['完成一件有助於長期人生目標的事情', '觀察並記錄至少一項真實需求或商業機會', '採取一項能提高自身專業或經濟價值的行動']],
    ['專注力與時間管理', ['有意識地減少無意義的社群媒體瀏覽', '保護自己的學習時間與個人空間', '避免將大量時間消耗在無意義的爭執上']],
    ['人際關係與情緒管理', ['主動創造有品質的人際交流機會', '在需要時堅定表達自己的需求與界線', '不讓短期情緒破壞長期計畫']],
    ['身心健康與自我照顧', ['維持適合目前身體狀況的運動習慣', '維持充足睡眠與適當休息', '安排一段純粹享受生活的時間']]
  ];
  const reflections = [
    ['Achievement｜成就', '這週最值得肯定自己的事情是什麼？'],
    ['Weakness｜不足', '這週有哪些行為需要改進？'],
    ['Opportunity｜機會', '我發現了什麼新的可能性？'],
    ['Energy｜能量', '哪些人或事情消耗了我過多的時間與情緒？'],
    ['Action｜行動', '下週最重要的三件事情是什麼？']
  ];
  function taipeiDay(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now);
    const get = type => parts.find(p => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  }
  function shift(day, days) {
    const date = new Date(day + 'T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }
  function monday(day = taipeiDay()) {
    return shift(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  }
  function empty() { return {items: Array(15).fill('todo'), priorities: Array.from({length: 3}, () => ({text: '', done: false})), deliverable: '', reflections: Array(5).fill('')}; }
  function valid(data) {
    return data && Array.isArray(data.items) && data.items.length === 15 && data.items.every(x => ['todo', 'done', 'na'].includes(x)) &&
      Array.isArray(data.priorities) && data.priorities.length === 3 && data.priorities.every(x => x && typeof x.text === 'string' && typeof x.done === 'boolean') &&
      typeof data.deliverable === 'string' && Array.isArray(data.reflections) && data.reflections.length === 5 && data.reflections.every(x => typeof x === 'string');
  }
  function completion(data) {
    const total = data.items.filter(x => x !== 'na').length;
    const done = data.items.filter(x => x === 'done').length;
    return {done, total, percent: total ? Math.round(done / total * 100) : null};
  }
  function storage(indexedDB) {
    let opening;
    const db = () => opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('daily-progress-weekly-drafts-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('drafts', {keyPath: 'id'});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { opening = null; reject(new Error('LOCAL_STORAGE')); };
    });
    const run = async (mode, work) => {
      const database = await db();
      return new Promise((resolve, reject) => {
        let result;
        const tx = database.transaction('drafts', mode);
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(new Error('LOCAL_STORAGE'));
        work(tx.objectStore('drafts'), value => { result = value; });
      });
    };
    return {
      list: (project, user, week) => run('readonly', (s, done) => { const r = s.getAll(); r.onsuccess = () => done(r.result.filter(x => x.project === project && x.user === user && x.week === week)); }),
      put: record => run('readwrite', s => s.put(record)),
      remove: record => run('readwrite', s => { const r = s.get(record.id); r.onsuccess = () => { if (r.result?.revision === record.revision) s.delete(record.id); }; }),
      clear: (project, user) => run('readwrite', s => { const r = s.getAll(); r.onsuccess = () => r.result.forEach(x => { if (x.project === project && x.user === user) s.delete(x.id); }); })
    };
  }
  function createModel({cloud, local, project, writer = crypto.randomUUID(), changed = () => {}}) {
    let user = null, epoch = 0, ticket = 0, week = monday(), data = empty(), base = null, cloudKnown = false, ready = false, draft = null;
    let conflicts = [], status = '', queue = Promise.resolve(), localFailed = false, branch = writer, clearing = false, suppressPersistence = false;
    const rescue = new Map();
    const pending = new Set();
    const current = c => user === c.user && epoch === c.epoch;
    const context = () => ({user, epoch, week});
    const notify = () => changed(api.state());
    const scope = (u, w) => [project, u, w, branch].join('|');
    const enqueue = action => { const task = queue.catch(() => {}).then(action); queue = task; return task; };
    function persist() {
      if (!user || !ready || suppressPersistence) return queue.catch(() => {});
      if (!draft && JSON.stringify(data) === JSON.stringify(base?.data ?? empty())) return queue.catch(() => {});
      draft = {id: scope(user, week), project, user, week, writer, revision: crypto.randomUUID(), updatedAt: new Date().toISOString(), baseRevision: base?.revision ?? null, data: copy(data)};
      const record = copy(draft), owner = context();
      return enqueue(() => local.put(record)).then(() => { if (rescue.get(record.id)?.revision === record.revision) rescue.delete(record.id); if (current(owner) && week === owner.week) { localFailed = false; notify(); } }, () => { rescue.set(record.id, record); if (current(owner) && week === owner.week) { localFailed = true; status = '本機草稿保存失敗，請先複製內容；尚未同步。'; notify(); } });
    }
    async function load(target = week) {
      if (clearing && current(clearing)) return;
      const c = context(), id = ++ticket;
      const wasReady = ready, saving = persist(); ready = false; status = '正在載入本週紀錄…'; notify();
      await saving;
      if (!user || !current(c) || id !== ticket) return;
      if (localFailed && wasReady) { ready = true; status = '本機草稿保存失敗，已取消切換。請先複製目前內容。'; notify(); return; }
      week = monday(target); ready = false; data = empty(); base = null; draft = null; conflicts = []; cloudKnown = false; suppressPersistence = false;
      status = '正在載入本週紀錄…'; notify();
      const results = await Promise.allSettled([cloud.get(c.user, week), local.list(project, c.user, week)]);
      if (!current(c) || id !== ticket) return;
      if (results[0].status === 'fulfilled') {
        base = results[0].value;
        if (base && !valid(base.data)) { status = '雲端格式不相容，請保留資料並聯絡管理者。'; notify(); return; }
        cloudKnown = true;
      }
      const localRows = results[1].status === 'fulfilled' ? results[1].value : [];
      for (const record of rescue.values()) if (record.user === c.user && record.week === week) {
        const index = localRows.findIndex(x => x.id === record.id);
        if (index >= 0) localRows[index] = copy(record); else localRows.push(copy(record));
      }
      if (localRows.some(x => !valid(x.data) || typeof x.revision !== 'string' || !Number.isInteger(x.baseRevision) && x.baseRevision !== null)) {
        status = '本機草稿格式無法辨識，未刪除原副本。'; notify(); return;
      }
      data = copy(base?.data ?? empty());
      conflicts = localRows.filter(x => JSON.stringify(x.data) !== JSON.stringify(data));
      if (conflicts.length) {
        status = '找到本機草稿。請比較版本，選擇要繼續編輯的內容。';
      } else {
        ready = true;
        status = !cloudKnown ? '無法讀取雲端；可以寫本機草稿，恢復連線後再比較。' : base ? '已載入雲端紀錄。' : '這週是全新的一頁。';
      }
      if (results[1].status === 'rejected') { localFailed = true; status = '無法讀取本機草稿。請保留裝置資料，勿清除瀏覽器。'; }
      notify();
    }
    const api = {
      state: () => ({user, week, data: copy(data), base: copy(base), conflicts: copy(conflicts), ready, status, hasDraft: !!draft, localFailed, clearing: !!clearing && current(clearing), pending: pending.has(user + '|' + week), cloudKnown}),
      async setUser(next) {
        if (next === user) return;
        const saving = persist();
        user = next; ++epoch; ++ticket; const owner = context(); ready = false; data = empty(); base = null; draft = null; conflicts = []; localFailed = false; suppressPersistence = false; status = ''; notify();
        await saving;
        if (current(owner) && next) await load(monday());
      },
      load,
      edit(next) { if (!ready || !user || !valid(next)) return; suppressPersistence = false; data = copy(next); status = '草稿已保存在此裝置，尚未同步'; persist(); notify(); },
      choose(index) {
        if (!conflicts.length) return;
        if (index !== null && !conflicts[index]) return;
        data = copy(index === null ? base?.data ?? empty() : conflicts[index].data);
        // Explicit selection rebases onto the displayed cloud version; other branches remain intact.
        branch = crypto.randomUUID();
        suppressPersistence = false;
        ready = true; conflicts = []; status = '已選擇版本，請手動儲存同步。'; persist(); notify();
      },
      async save() {
        if (!ready || !user || pending.has(user + '|' + week)) return;
        const c = context(), submitted = copy(data), expected = base?.revision ?? null, viewTicket = ticket, knownAtSubmission = cloudKnown;
        const savingDraft = persist(), record = copy(draft);
        const key = c.user + '|' + c.week;
        pending.add(key); status = '儲存中…'; notify();
        try {
          await savingDraft;
          if (!current(c)) return;
          if (localFailed) throw new Error('LOCAL_STORAGE');
          if (!knownAtSubmission) throw new Error('CLOUD_UNKNOWN');
          const saved = await cloud.save(c.user, c.week, submitted, expected);
          if (!current(c)) return;
          if (record) await enqueue(() => local.remove(record));
          if (!current(c)) return;
          if (week === c.week && ticket === viewTicket) {
            base = saved;
            if (draft?.revision === record?.revision && JSON.stringify(data) === JSON.stringify(submitted)) draft = null;
            status = draft ? '送出版本已儲存；較新的草稿尚未同步。' : '已儲存。';
          }
        } catch (error) {
          if (!current(c) || week !== c.week || ticket !== viewTicket) return;
          if (error.code === 'CONFLICT') {
            let newer;
            try { newer = await cloud.get(c.user, c.week); }
            catch { if (current(c) && week === c.week) status = '發現版本衝突，但無法讀取最新版本；草稿保留，請重新載入比較。'; return; }
            if (!current(c) || week !== c.week || ticket !== viewTicket) return;
            if (newer && !valid(newer.data)) { status = '雲端格式不相容，未使用雲端內容；本機草稿保留。'; return; }
            base = newer; conflicts = [draft ? copy(draft) : {data: copy(data), updatedAt: new Date().toISOString(), revision: '未同步'}]; ready = false; status = '雲端版本已更新，雙方內容都保留。請比較後選擇。';
          } else status = '儲存失敗；本機草稿保留，請檢查連線後重試。';
        } finally { pending.delete(key); if (current(c) && week === c.week) notify(); }
      },
      async clear() {
        if (!user || clearing && current(clearing)) return;
        const c = context(), wasReady = ready;
        clearing = c; ready = false; status = '正在清除此裝置的每週草稿…'; notify();
        try {
          await queue.catch(() => {}); await local.clear(project, c.user);
          for (const [id, record] of rescue) if (record.user === c.user) rescue.delete(id);
          if (current(c) && week === c.week) { draft = null; conflicts = []; ready = true; suppressPersistence = true; status = '已清除此帳號的每週草稿，畫面文字保留。修改後才建立新草稿。'; }
        } catch (error) { if (current(c) && week === c.week) { ready = wasReady; status = '清除每週草稿失敗，原副本保留。'; } throw error; }
        finally { if (clearing === c) clearing = false; if (current(c)) notify(); }
      },
      persist,
      idle: () => queue
    };
    return api;
  }
  function supabaseCloud(sb) {
    return {
      async get(user, week) {
        const result = await sb.from('weekly_growth').select('data,revision,updated_at').eq('user_id', user).eq('week_start', week).maybeSingle();
        if (result.error) throw new Error('CLOUD_READ');
        return result.data;
      },
      async save(user, week, data, revision) {
        const query = revision === null
          ? sb.from('weekly_growth').insert({user_id: user, week_start: week, data})
          : sb.from('weekly_growth').update({data}).eq('user_id', user).eq('week_start', week).eq('revision', revision);
        const result = await query.select('data,revision,updated_at').maybeSingle();
        if (result.error?.code === '23505' || !result.error && !result.data) { const error = new Error('CONFLICT'); error.code = 'CONFLICT'; throw error; }
        if (result.error) throw new Error('CLOUD_SAVE');
        return result.data;
      }
    };
  }
  function createWeeklyGrowth({sb, project, getDiaries, openDiary, showDiary, onWeekChange = () => {}, beforeWeekChange = () => true}) {
    const d = document, host = d.getElementById('weekly-view');
    const node = (tag, text, parent, attrs = {}) => { const x = d.createElement(tag); if (text) x.textContent = text; Object.assign(x, attrs); if (parent) parent.append(x); return x; };
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('weekly-growth-drafts-v1') : null;
    const local = storage(indexedDB), put = local.put;
    local.put = async record => { await put(record); channel?.postMessage({project, user: record.user, week: record.week}); };
    const model = createModel({cloud: supabaseCloud(sb), local, project, changed: renderState});
    const controls = [], itemControls = [], priorityControls = [], reflectionControls = [];
    const heading = node('div', '', host, {className: 'weekly-week row'});
    const prev = node('button', '← 上一週', heading, {type: 'button'});
    const range = node('h2', '', heading);
    const next = node('button', '下一週 →', heading, {type: 'button'});
    const current = node('button', '返回本週', heading, {type: 'button'});
    const summary = node('section', '', host);
    const score = node('p', '', summary, {role: 'status'});
    const bar = node('progress', '', summary, {max: 100, value: 0}); bar.setAttribute('aria-label', '每週成長達成率');
    const priorities = node('section', '', host); node('h2', '本週三大目標｜Weekly Priorities', priorities);
    for (let i = 0; i < 3; i++) {
      const row = node('div', '', priorities, {className: 'weekly-priority'});
      const label = node('label', `Priority ${i + 1}`, row);
      const check = node('input', '', label, {type: 'checkbox'});
      check.setAttribute('aria-label', `Priority ${i + 1} 已完成`);
      const input = node('input', '', row, {type: 'text', maxLength: 2000}); input.setAttribute('aria-label', `Priority ${i + 1} 內容`);
      controls.push(check, input); priorityControls.push({check, input});
      check.onchange = input.oninput = () => editData(value => { value.priorities[i] = {text: input.value, done: check.checked}; });
    }
    groups.forEach(([name, labels], groupIndex) => {
      const details = node('details', '', host, {open: true, className: 'weekly-category'});
      node('summary', `${String(groupIndex + 1).padStart(2, '0')}｜${name}`, details);
      labels.forEach((text, offset) => {
        const i = groupIndex * 3 + offset;
        const row = node('div', '', details, {className: 'weekly-item'});
        const label = node('label', '', row);
        const check = node('input', '', label, {type: 'checkbox'}); node('span', text, label);
        const naLabel = node('label', '', row, {className: 'weekly-na'});
        const na = node('input', '', naLabel, {type: 'checkbox'}); node('span', '不適用', naLabel);
        check.setAttribute('aria-label', text + ' 已完成'); na.setAttribute('aria-label', text + ' 不適用');
        controls.push(check, na); itemControls.push({check, na, row});
        check.onchange = () => editData(value => { value.items[i] = check.checked ? 'done' : 'todo'; });
        na.onchange = () => editData(value => { value.items[i] = na.checked ? 'na' : 'todo'; });
      });
    });
    const deliverableSection = node('section', '', host); node('h2', '本週具體成果｜Weekly Deliverable', deliverableSection);
    const deliverable = node('textarea', '', deliverableSection); deliverable.setAttribute('aria-label', '本週具體成果'); controls.push(deliverable);
    deliverable.oninput = () => editData(value => { value.deliverable = deliverable.value; });
    const reflectionSection = node('section', '', host); node('h2', '每週深度反思｜Weekly Reflection', reflectionSection);
    reflections.forEach(([title, question], i) => {
      const label = node('label', title, reflectionSection); node('small', question, label);
      const textarea = node('textarea', '', label); textarea.setAttribute('aria-label', title); controls.push(textarea); reflectionControls.push(textarea);
      textarea.oninput = () => editData(value => { value.reflections[i] = textarea.value; });
    });
    const diarySection = node('section', '', host); node('h2', '本週日記', diarySection); const diaryList = node('ul', '', diarySection);
    const actions = node('div', '', host, {className: 'row actions'});
    const save = node('button', '儲存本週', actions, {type: 'button', className: 'primary'});
    const reload = node('button', '重新載入／比較草稿', actions, {type: 'button'});
    const message = node('p', '', host, {role: 'status'});
    const notice = node('p', '每週草稿只保存在此瀏覽器，並未加密。手動儲存才同步雲端。', host);
    const conflictPanel = node('section', '', host, {hidden: true, className: 'weekly-conflict'});
    async function navigateWeek(target) {
      const owner = model.state().user;
      if (!owner || !await beforeWeekChange(target) || model.state().user !== owner) return;
      await model.load(target);
    }
    prev.onclick = () => navigateWeek(shift(model.state().week, -7)); next.onclick = () => navigateWeek(shift(model.state().week, 7)); current.onclick = () => navigateWeek(monday());
    save.onclick = () => model.save(); reload.onclick = () => model.load();
    function editData(fn) { const value = model.state().data; fn(value); model.edit(value); }
    function displayVersion(title, record, parent) {
      const article = node('article', '', parent); node('h3', title, article);
      node('p', `日期：${record?.updatedAt ?? record?.updated_at ?? '尚未儲存'} · 版本：${record?.revision ?? '無'}`, article);
      node('pre', JSON.stringify(record?.data ?? empty(), null, 2), article);
    }
    let lastConflict = '';
    function renderState(state) {
      range.textContent = `${state.week} — ${shift(state.week, 6)}`;
      const result = completion(state.data);
      score.textContent = result.total ? `完成 ${result.done}／${result.total} 項 · 達成率 ${result.percent}%` : '尚無可評估項目'; bar.value = result.percent ?? 0;
      priorityControls.forEach(({check, input}, i) => { check.checked = state.data.priorities[i].done; if (input.value !== state.data.priorities[i].text) input.value = state.data.priorities[i].text; });
      itemControls.forEach(({check, na, row}, i) => { check.checked = state.data.items[i] === 'done'; na.checked = state.data.items[i] === 'na'; row.className = 'weekly-item' + (check.checked ? ' is-done' : '') + (na.checked ? ' is-na' : ''); });
      if (deliverable.value !== state.data.deliverable) deliverable.value = state.data.deliverable;
      reflectionControls.forEach((x, i) => { if (x.value !== state.data.reflections[i]) x.value = state.data.reflections[i]; });
      controls.forEach(x => { x.disabled = !state.ready; });
      itemControls.forEach(({check, na}) => { check.disabled = !state.ready || na.checked; });
      save.disabled = !state.ready || state.pending; reload.disabled = !state.user;
      prev.disabled = next.disabled = current.disabled = reload.disabled = !state.user || state.clearing;
      message.textContent = state.status;
      notice.textContent = state.hasDraft ? '草稿已保存在此裝置，尚未同步。草稿並未加密。' : '每週草稿只保存在此瀏覽器，並未加密。手動儲存才同步雲端。';
      conflictPanel.hidden = !state.conflicts.length;
      const signature = JSON.stringify([state.week, state.base, state.conflicts]);
      if (signature !== lastConflict) {
        lastConflict = signature; conflictPanel.replaceChildren();
        if (state.conflicts.length) {
          node('h2', '比較本機與雲端版本', conflictPanel);
          node('p', '下方列出雙方完整內容，差異不會自動合併。未選擇的草稿仍保留。', conflictPanel);
          displayVersion('雲端版本', state.base, conflictPanel);
          node('button', '使用雲端版本繼續編輯', conflictPanel, {type: 'button'}).onclick = () => model.choose(null);
          state.conflicts.forEach((record, index) => { displayVersion('本機草稿 ' + (index + 1), record, conflictPanel); node('button', '恢復此草稿', conflictPanel, {type: 'button'}).onclick = () => model.choose(index); });
        }
      }
      refreshDiaries();
      onWeekChange({user: state.user, week: state.week, ready: state.ready, localFailed: state.localFailed});
    }
    function refreshDiaries() {
      const state = model.state(); diaryList.replaceChildren();
      if (!state.user) return;
      const entries = getDiaries();
      const days = Object.keys(entries).filter(day => day >= state.week && day <= shift(state.week, 6)).sort();
      if (!days.length) node('li', '本週還沒有已儲存的日記。', diaryList);
      days.forEach(day => {
        const entry = entries[day];
        const excerpt = Array.from(entry.slice(0, 3).find(x => typeof x === 'string' && x.trim()) ?? '').slice(0, 80).join('');
        const button = node('button', day + (excerpt ? ' · ' + excerpt : ''), node('li', '', diaryList), {type: 'button'});
        button.onclick = () => { showDiary(); openDiary(day); };
      });
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') model.persist(); });
    root.addEventListener('pagehide', () => model.persist());
    root.addEventListener('beforeunload', event => { const state = model.state(); if (state.hasDraft || state.localFailed) { model.persist(); event.preventDefault(); event.returnValue = ''; } });
    // Reload is always explicit; a remote tab must never overwrite an active editor.
    if (channel) channel.onmessage = event => { const state = model.state(); if (event.data?.project === project && event.data.user === state.user && event.data.week === state.week) message.textContent = '另一個分頁有草稿更新，目前內容保留。可重新載入比較。'; };
    return {setUser: user => model.setUser(user?.id ?? null), refreshDiaries, clearDrafts: () => model.clear(), async prepareLogout() { await model.persist(); return !model.state().localFailed; }, model};
  }
  const exports = {groups, reflections, taipeiDay, monday, shift, empty, valid, completion, storage, createModel, supabaseCloud};
  if (typeof module !== 'undefined' && module.exports) module.exports = exports;
  root.WeeklyGrowth = exports;
  root.createWeeklyGrowth = createWeeklyGrowth;
})(typeof window !== 'undefined' ? window : globalThis);
