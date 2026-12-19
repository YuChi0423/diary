/* Local category adapter. It never writes to Supabase or moves existing diaries. */
(() => {
  'use strict';
  const TABS_CONFIG = window.TABS_CONFIG;
  if (!Array.isArray(TABS_CONFIG) || !TABS_CONFIG.length) return;
  // Older categories stay addressable through the directory, using their original storage IDs.
  const LEGACY_TABS = ['10','11','12'].map(id => Object.freeze({id,name:'',title:'',accentColor:'#D8D4CE',tintBg:'#F4F2EF',textColor:'#443E38'}));
  const ALL_TABS = [...TABS_CONFIG,...LEGACY_TABS];
  const categoryTitle = (values, id) => Object.prototype.hasOwnProperty.call(values, id) ? values[id] : (window.DEFAULT_CATEGORY_TITLES?.[id] ?? ALL_TABS.find(tab => tab.id === id)?.title ?? '');
  const PREFIX = 'diary-index-sheet-v1';
  const fresh = () => ({note:'', reflection:'', tasks:[]});
  const validData = data => data && typeof data.note === 'string' && typeof data.reflection === 'string' && Array.isArray(data.tasks) && data.tasks.every(task => typeof task?.text === 'string' && typeof task.done === 'boolean');
  const keyFor = (project, user, tab, day) => [PREFIX, project, user, tab, day].map(encodeURIComponent).join('|');
  const weekDates = day => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) return [];
    const date = new Date(day + 'T12:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== day) return [];
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return Array.from({length:7}, (_, i) => { const d = new Date(date); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0,10); });
  };
  window.TABS_CONFIG = TABS_CONFIG;
  window.IndexSheetUtils = {keyFor, weekDates, validData};
  function init() {
    const bridge = window.diarySheetBridge;
    if (!bridge || !document.getElementById('index-tabs')) return;
    const $ = id => document.getElementById(id);
    const root = $('diary-view'), title = $('category-title'), date = $('day');
    const local = $('local-notebook-panel'), cloud = $('cloud-diary-panel'), weekly = $('weekly-view'), archive = $('weekly-local-archive');
    let userId = null, project = bridge.state().projectId, selected = '01', localDay = '', names = {}, titleBaseline = '';
    let localData = fresh(), lastRaw = null, dirty = false, blocked = false, namesBlocked = false, switching = false, epoch = 0;
    const writer = crypto.randomUUID(), memoryRecovery = new Map();
    let selectedDateByTab = {}, viewStateBlocked = false, cloudInitialized = false, dateTicket = 0, weeklySyncing = 0;
    const taipeiToday = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());

    let historyGeneration=0,weeklyHistoryReadSeq=0,weeklyHistoryPending=null,weeklyHistoryCache=null,weeklyHistoryOwner='',weeklyHistorySignature='';
    const mainHistory=window.HistoryList&&$('history-section')?window.HistoryList.create({host:$('history-section'),list:$('history'),empty:$('empty'),onOpen:(day,scope)=>{if(scope===historyScope('main'))return changeDate(day);}}):null;
    const archiveHistory=window.HistoryList&&$('archive-history-section')?window.HistoryList.create({host:$('archive-history-section'),list:$('archive-history'),empty:$('archive-history-empty'),onOpen:(day,scope)=>{if(selected==='02'&&scope===historyScope('archive'))return changeDate(day);}}):null;
    function historyScope(kind){return [project,userId,selected,selected==='01'?bridge.state().day:localDay,kind].join('|');}
    function localHistoryEntries(tab){
      const prefix=keyFor(project,userId,tab,'');const out={};
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;
        const tail=key.slice(prefix.length);if(tail.includes('|')||!weekDates(tail).length)continue;
        const raw=localStorage.getItem(key);let record;try{record=JSON.parse(raw);}catch{continue;}
        if(record?.schema===1&&record.project===project&&record.userId===userId&&record.tab===tab&&record.day===tail&&validData(record.data))out[tail]=record.data;
      }return out;
    }
    async function refreshHistory(force=false){
      if(!mainHistory)return;
      const scope=historyScope('main'),owner=userId,ticket=epoch,generation=historyGeneration;let awaited=null;
      mainHistory.setScope(scope);
      if(!owner){mainHistory.update([],scope);archiveHistory?.update([],historyScope('archive'));return;}
      $('empty').textContent='目前沒有其他已儲存紀錄。';
      if($('archive-history-section'))$('archive-history-section').hidden=selected!=='02';
      const still=()=>owner===userId&&ticket===epoch&&generation===historyGeneration&&scope===historyScope('main');
      try{
        if(selected==='01'){mainHistory.update(window.HistoryList.rows(bridge.getDiaryHistory?.()||{},'diary',bridge.state().day),scope);return;}
        if(selected!=='02'){mainHistory.update(window.HistoryList.rows(localHistoryEntries(selected),'local',localDay),scope);return;}
        if(archiveHistory)try{archiveHistory.update(window.HistoryList.rows(localHistoryEntries('02'),'local',localDay),historyScope('archive'));}catch{archiveHistory.error('先前分類筆記暫時無法更新，已保留列表。',historyScope('archive'));}
        const cacheOwner=[project,userId].join('|');
        if(weeklyHistoryOwner===cacheOwner&&weeklyHistoryCache)mainHistory.update(window.HistoryList.rows(weeklyHistoryCache,'weekly',weekDates(localDay)[0]),scope);
        if(weeklyHistoryOwner===cacheOwner&&weeklyHistoryCache&&!force)return;
        if(force||!weeklyHistoryPending||weeklyHistoryPending.owner!==cacheOwner)weeklyHistoryPending={owner:cacheOwner,seq:++weeklyHistoryReadSeq,promise:bridge.fetchWeeklyHistory?bridge.fetchWeeklyHistory():Promise.resolve({})};
        awaited=weeklyHistoryPending;const entries=await awaited.promise;
        if(owner!==userId||ticket!==epoch||generation!==historyGeneration||awaited.seq!==weeklyHistoryReadSeq)return;
        weeklyHistoryOwner=cacheOwner;weeklyHistoryCache=entries;
        if(!still()){if(selected==='02')refreshHistory();return;}
        mainHistory.update(window.HistoryList.rows(entries,'weekly',weekDates(localDay)[0]),scope);
      }catch{if(still())mainHistory.error('過往紀錄暫時無法更新，已保留先前載入的列表。',scope);}
      finally{if(awaited&&weeklyHistoryPending===awaited)weeklyHistoryPending=null;}
    }
    const localStatus = text => { $('local-status').textContent = text; };
    const namesKey = () => keyFor(project, userId, 'titles', 'all');
    const viewKey = () => keyFor(project, userId, 'view', 'selected-dates');
    const noteKey = () => keyFor(project, userId, selected, localDay);
    const validDates = value => value && typeof value==='object' && !Array.isArray(value) && Object.entries(value).every(([id,day])=>ALL_TABS.some(tab=>tab.id===id)&&weekDates(day).length);
    function rememberDate(tab,day){
      if(!userId||!weekDates(day).length)return false;
      if(viewStateBlocked){$('sheet-notice').textContent='此裝置的分類日期設定無法讀取；目前內容保留，請先複製並檢查儲存空間。';return false;}
      if(selectedDateByTab[tab]===day)return true;
      try{const raw=localStorage.getItem(viewKey()),latest=raw?JSON.parse(raw):{};if(!validDates(latest))throw Error('Invalid view state');latest[tab]=day;localStorage.setItem(viewKey(),JSON.stringify(latest));selectedDateByTab=latest;return true;}
      catch{$('sheet-notice').textContent='分類日期尚未保存在此裝置，畫面與原文已保留。請釋出儲存空間後重試。';return false;}
    }
    function savedDays(tab){
      if(tab==='01')return (bridge.getSavedDays?.()||[]).filter(day=>weekDates(day).length);
      const prefix=keyFor(project,userId,tab,'').slice(0,-1)+'|',days=[];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;
        const tail=key.slice(prefix.length);if(tail.includes('|'))continue;
        const day=decodeURIComponent(tail);if(!weekDates(day).length)continue;
        let record;try{record=JSON.parse(localStorage.getItem(key));}catch{continue;}
        if(record?.schema===1&&record.project===project&&record.userId===userId&&record.tab===tab&&record.day===day&&validData(record.data)&&(record.data.note.trim()||record.data.reflection.trim()||record.data.tasks.some(task=>task.text.trim()||task.done)))days.push(day);
      }
      return days;
    }
    function preferredDate(tab){if(weekDates(selectedDateByTab[tab]).length)return selectedDateByTab[tab];try{return savedDays(tab).sort().at(-1)||taipeiToday();}catch{$('sheet-notice').textContent='此裝置的紀錄日期無法讀取，原文未變動。';return taipeiToday();}}
    const validRecord = record => record?.schema===1 && record.project===project && record.userId===userId && record.tab===selected && record.day===localDay && typeof record.revision==='string' && typeof record.updatedAt==='string' && validData(record.data);
    const fieldData = () => ({note:$('local-note').value, reflection:$('local-reflection').value, tasks:Array.from($('local-tasks').children).map(row => ({text:row.querySelector('textarea').value,done:row.querySelector('input').checked}))});
    const setLocalDisabled = disabled => local.querySelectorAll('input,textarea,button').forEach(el => { el.disabled = disabled; });
    function clearLocal() {
      $('local-note').value = ''; $('local-reflection').value = ''; $('local-tasks').replaceChildren();
      $('legacy-local-content').hidden=true;$('legacy-local-content').open=false;
      $('local-conflict').replaceChildren(); $('local-conflict').hidden = true;
      localData = fresh(); lastRaw = null; dirty = blocked = false; localStatus('');
    }
    const visibleTitle = id => id === selected ? title.value : categoryTitle(names, id);
    let tabOrder = TABS_CONFIG.map(tab=>tab.id), orderOwner, orderDrag;
    const orderKey = () => keyFor(project,userId||'anonymous','view','tab-order');
    function loadTabOrder(){
      const owner=orderKey();if(owner===orderOwner)return;
      orderDrag?.cancel();orderOwner=owner;tabOrder=TABS_CONFIG.map(tab=>tab.id);
      try{const raw=localStorage.getItem(owner);if(raw&&window.TabOrder)tabOrder=window.TabOrder.normalize(JSON.parse(raw));}catch{/* Sorting falls back without touching notes or saved preferences. */}
    }
    function orderedTabs(){return tabOrder.map(id=>TABS_CONFIG.find(tab=>tab.id===id)).filter(Boolean);}
    function commitTabOrder(next){
      if(orderOwner!==orderKey())return;
      tabOrder=window.TabOrder.normalize(next);
      try{localStorage.setItem(orderOwner,JSON.stringify(tabOrder));}
      catch{$('sheet-notice').textContent='排序已在本頁生效，但無法保存在此裝置。';}
      drawTabs();
    }
    function drawTabs() {
      loadTabOrder();orderDrag?.cancel();
      const tabs = orderedTabs().map(config => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'index-tab';
        button.style.setProperty('--tab-color',config.accentColor); button.style.setProperty('--tab-ink',config.textColor);
        button.dataset.tab = config.id; button.setAttribute('aria-current', selected === config.id ? 'page' : 'false');
        button.setAttribute('aria-label', visibleTitle(config.id) ? config.id+' '+visibleTitle(config.id) : config.id+'（未命名）');
        const label = document.createElement('span'); label.className='index-tab-label'; label.dataset.named=String(Boolean(visibleTitle(config.id))); label.textContent=visibleTitle(config.id)||config.id; button.append(label);
        const tip = document.createElement('span'); tip.className='tab-tooltip'; tip.textContent=visibleTitle(config.id) || config.id+'（未命名）';
        button.append(tip); button.onclick=()=>selectTab(config.id);
        button.onkeydown=event=>{ if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault(); const i=tabOrder.indexOf(config.id),count=tabOrder.length;const n=event.key==='Home'?0:event.key==='End'?count-1:(i+(event.key==='ArrowDown'?1:count-1))%count;$('index-tabs').children[n].focus();} };
        return button;
      });
      $('index-tabs').replaceChildren(...tabs);
      const directoryButton=config=>{
        const button=document.createElement('button');button.type='button';
        button.setAttribute('aria-current',selected===config.id?'page':'false');
        const number=document.createElement('span');number.className='directory-number';number.textContent=config.id;number.style.setProperty('--tab-color',config.accentColor);number.style.setProperty('--tab-ink',config.textColor);
        const text=document.createElement('span');text.textContent=visibleTitle(config.id)||config.id+'（未命名）';button.append(number,text);
        button.onclick=async()=>{if(await selectTab(config.id))closeDirectory();};return button;
      };
      const legacy=document.createElement('details');legacy.className='legacy-categories';
      const summary=document.createElement('summary');summary.textContent='先前分類 10–12';legacy.append(summary,...LEGACY_TABS.map(directoryButton));
      $('category-directory').replaceChildren(...orderedTabs().map(directoryButton),legacy);
      if(!orderDrag&&window.TabOrder)orderDrag=window.TabOrder.create({container:$('index-tabs'),getOrder:()=>[...tabOrder],onCommit:commitTabOrder});
    }
    function closeDirectory(){ $('category-directory').hidden=true;$('category-directory-toggle').setAttribute('aria-expanded','false'); }
    function showPanels(){
      cloud.hidden=selected!=='01';weekly.hidden=selected!=='02';archive.hidden=selected==='01';local.hidden=selected==='01';
      $('weekly-local-archive-title').hidden=selected!=='02';archive.open=selected!=='02';
    }
    function drawHeading() {
      showPanels();
      const config=ALL_TABS.find(tab=>tab.id===selected);
      root.style.setProperty('--sheet-text',config.textColor);root.style.setProperty('--sheet-accent',config.accentColor);root.style.setProperty('--sheet-tint',config.tintBg);
      title.value=categoryTitle(names, selected);titleBaseline=title.value;title.placeholder='點擊設定 '+selected+' 分類名稱';
      date.value=selected==='01'?(cloudInitialized?(bridge.state().day||localDay):(selectedDateByTab['01']||localDay)):localDay;
      date.disabled=!userId||(selected==='01'&&!cloudInitialized);
      drawWeekdays();drawTabs();
      $('sheet-notice').textContent=selected==='01'?'01 · 原有雲端日記，按「儲存這一天」同步。':selected==='02'?'02 · 周計劃，使用「儲存本週」同步 Weekly Growth。':'分類 '+selected+' · 此裝置筆記，自動保存在此瀏覽器。';
    }
    function drawWeekdays() {
      const days=weekDates(date.value),labels=['M','T','W','T','F','S','S'];
      let contentDays=[];try{if(selected!=='01'||cloudInitialized)contentDays=savedDays(selected);}catch{}
      $('sheet-today').hidden=date.value===taipeiToday();
      $('sheet-weekdays').replaceChildren(...days.map((day,index)=>{
        const button=document.createElement('button');button.type='button';button.textContent=labels[index];button.setAttribute('aria-label',day+' '+['星期一','星期二','星期三','星期四','星期五','星期六','星期日'][index]);
        if(day===date.value)button.setAttribute('aria-current','date');
        if(contentDays.includes(day)){button.dataset.hasContent='true';const dot=document.createElement('span');dot.className='weekday-content-dot';dot.setAttribute('aria-hidden','true');button.append(dot);}
        button.onclick=()=>changeDate(day);return button;
      }));
      refreshHistory();
    }
    function saveTitle() {
      if(!userId || namesBlocked)return title.value===titleBaseline;
      if(title.value===titleBaseline)return true;
      try {
        const raw=localStorage.getItem(namesKey()), latest=raw?JSON.parse(raw):{};
        if(!latest || typeof latest!=='object' || Array.isArray(latest) || Object.values(latest).some(value=>typeof value!=='string'))throw Error('Invalid titles');
        const current=categoryTitle(latest, selected);
        if(current!==titleBaseline && current!==title.value){$('sheet-notice').textContent='其他分頁已修改此分類名稱。目前輸入保留，請複製後重新載入比較。';return false;}
        latest[selected]=title.value;localStorage.setItem(namesKey(),JSON.stringify(latest));names=latest;titleBaseline=title.value;drawTabs();return true;
      }catch{$('sheet-notice').textContent='分類名稱尚未保存，請先複製文字並重試。';return false;}
    }
    title.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();if(saveTitle())title.blur();}if(event.key==='Escape'){event.preventDefault();title.value=titleBaseline;drawTabs();title.blur();}};
    title.onblur=saveTitle;
    title.oninput=drawTabs;
    function conflict(raw) {
      blocked=true;const panel=$('local-conflict');panel.hidden=false;panel.replaceChildren();
      const notice=document.createElement('p');notice.textContent='此分類與日期有另一份版本。目前輸入已保留，不會覆寫另一份。請比較後選擇。';panel.append(notice);
      const view=document.createElement('pre');view.style.whiteSpace='pre-wrap';view.style.overflowWrap='anywhere';
      let other=null;try{other=raw?JSON.parse(raw):null;}catch{}
      view.textContent=validRecord(other)?'另一版本 · '+other.updatedAt+'\n筆記：'+other.data.note+'\n反思：'+other.data.reflection+'\n待辦：'+other.data.tasks.map(t=>(t.done?'☑ ':'☐ ')+t.text).join('\n'):'另一版本已刪除或格式損壞，原副本仍保留。';panel.append(view);
      if(validRecord(other)){
        const load=document.createElement('button');load.type='button';load.textContent='保留目前副本，載入另一版本';load.onclick=()=>{try{if(localStorage.getItem(noteKey())!==lastRaw && localStorage.getItem(noteKey())!==raw){conflict(localStorage.getItem(noteKey()));return;}localStorage.setItem(noteKey()+'|recovery|'+crypto.randomUUID(),JSON.stringify({schema:1,project,userId,tab:selected,day:localDay,revision:crypto.randomUUID(),data:fieldData(),updatedAt:new Date().toISOString()}));lastRaw=localStorage.getItem(noteKey());localData=other.data;dirty=true;blocked=false;renderLocal();panel.hidden=true;localStatus('已載入比較版本；原輸入副本仍保留。請按儲存確認此版本。');}catch{localStatus('無法保留目前副本，尚未切換。請先複製內容。');}};panel.append(load);
      }
      const keep=document.createElement('button');keep.type='button';keep.textContent='保留另一副本，使用目前內容';keep.onclick=()=>{try{if(localStorage.getItem(noteKey())!==raw){conflict(localStorage.getItem(noteKey()));return;}if(raw)localStorage.setItem(noteKey()+'|recovery|'+crypto.randomUUID(),raw);lastRaw=raw;blocked=false;if(saveLocal()){panel.hidden=true;}}catch{localStatus('無法保留另一副本，兩份原文尚未變動。');}};panel.append(keep);
    }
    function saveLocal() {
      if(!userId || selected==='01')return true;
      if(blocked){localStatus('尚有版本衝突，請先比較或複製內容。');return false;}
      const data=fieldData();
      if(!dirty && JSON.stringify(data)===JSON.stringify(localData))return true;
      try{
        const existing=localStorage.getItem(noteKey());if(existing!==lastRaw){conflict(existing);return false;}
        const record={schema:1,project,userId,tab:selected,day:localDay,revision:crypto.randomUUID(),updatedAt:new Date().toISOString(),data};
        const raw=JSON.stringify(record);
        // Keep each editor's latest branch before publishing the shared head.
        // Even simultaneous localStorage writers retain both complete versions.
        localStorage.setItem(noteKey()+'|branch|'+writer,raw);
        localStorage.setItem(noteKey(),raw);lastRaw=raw;localData=data;dirty=false;localStatus('已保存在此裝置 · 未同步至雲端');drawWeekdays();return true;
      }catch{dirty=true;localStatus('此裝置儲存失敗，原文仍在畫面。請複製內容，或釋出儲存空間後重試。');return false;}
    }
    function addLocalTask(task={text:'',done:false}) {
      const row=document.createElement('div');row.className='local-task';
      const check=document.createElement('input');check.type='checkbox';check.checked=task.done;check.setAttribute('aria-label','標記分類待辦已完成');
      const text=document.createElement('textarea');text.value=task.text;text.rows=1;text.setAttribute('aria-label','分類待辦內容');text.placeholder='寫下一件待辦';
      const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','移除分類待辦');
      const changed=()=>{dirty=true;saveLocal();};check.onchange=changed;text.oninput=changed;remove.onclick=()=>{row.remove();changed();};
      row.append(check,text,remove);$('local-tasks').append(row);return text;
    }
    function renderLocal(){
      $('local-note').value=localData.note;$('local-reflection').value=localData.reflection;$('local-tasks').replaceChildren();localData.tasks.forEach(addLocalTask);setLocalDisabled(false);
      $('legacy-local-content').hidden=!(localData.tasks.length||localData.reflection.length);$('legacy-local-content').open=false;
    }
    function loadLocal(){
      clearLocal();setLocalDisabled(false);
      try{
        const raw=localStorage.getItem(noteKey());lastRaw=raw;
        if(raw){const record=JSON.parse(raw);if(!validRecord(record))throw Error('Invalid note');localData=record.data;}
        renderLocal();localStatus(raw?'已載入此裝置筆記 · 未同步至雲端':'尚無此日分類筆記，輸入後自動保存在此裝置。');
      }catch{blocked=true;setLocalDisabled(true);localStatus('此裝置筆記無法讀取或格式損壞。原副本已保留，未以空白覆寫。');}
    }
    async function prepareLeave(){
      if(!saveTitle())return false;
      if(selected!=='01'){
        if(!saveLocal())return false;
        if(selected==='02' && bridge.prepareWeeklyLeave && !await bridge.prepareWeeklyLeave()){$('sheet-notice').textContent='每週草稿尚未安全保存，已保留目前畫面，請先複製內容或重試。';return false;}
        return true;
      }
      await bridge.persistDraft();return !bridge.state().draftError;
    }
    async function selectTab(id){
      if(!userId||switching||!ALL_TABS.some(tab=>tab.id===id))return false;
      if(id===selected)return true;
      const owner=userId,ticket=epoch;switching=true;
      try{
        if(!await prepareLeave() || owner!==userId||ticket!==epoch)return false;
        bridge.hideTaskPopup();const targetDay=preferredDate(id);
        if(!rememberDate(selected,date.value)||!rememberDate(id,targetDay))return false;
        if(id==='01' && targetDay!==bridge.state().day){await bridge.switchDay(targetDay);if(owner!==userId||ticket!==epoch||bridge.state().day!==targetDay)return false;}
        if(id==='02'&&bridge.enterWeekly){
          if(selected!=='01')setLocalDisabled(true);weeklySyncing++;
          let entered;try{entered=await bridge.enterWeekly(targetDay);}finally{weeklySyncing--;if(owner===userId&&ticket===epoch)setLocalDisabled(false);}
          if(!entered||owner!==userId||ticket!==epoch)return false;
        }
        try{const raw=localStorage.getItem(namesKey()),latest=raw?JSON.parse(raw):{};if(!latest||typeof latest!=='object'||Array.isArray(latest)||Object.values(latest).some(value=>typeof value!=='string'))throw Error('Invalid titles');names=latest;}catch{$('sheet-notice').textContent='分類名稱無法讀取，原輸入仍保留。';return false;}
        selected=id;localDay=targetDay;cloud.hidden=id!=='01';local.hidden=id==='01';if(id!=='01')loadLocal();else clearLocal();drawHeading();return true;
      }finally{switching=false;}
    }
    async function changeDate(day){
      const old=selected==='01'?bridge.state().day:localDay, owner=userId,ticket=epoch,tab=selected,request=++dateTicket;
      if(!weekDates(day).length){date.value=old;return;}
      if(tab==='02'){
        if(!await prepareLeave()||owner!==userId||ticket!==epoch||tab!==selected||request!==dateTicket){if(owner===userId&&ticket===epoch)date.value=localDay;return;}
      }
      if(!saveTitle()||!saveLocal()||!rememberDate(tab,day)){date.value=old;return;}
      if(selected==='01'){await bridge.switchDay(day);if(owner===userId&&ticket===epoch&&tab===selected&&request===dateTicket){date.value=bridge.state().day;selectedDateByTab['01']=date.value;drawWeekdays();}return;}
      if(tab==='02'&&bridge.enterWeekly){
        setLocalDisabled(true);weeklySyncing++;let entered;
        try{entered=await bridge.enterWeekly(day);}finally{weeklySyncing--;if(owner===userId&&ticket===epoch)setLocalDisabled(false);}
        if(owner!==userId||ticket!==epoch||tab!==selected||request!==dateTicket)return;
        if(!entered){date.value=old;rememberDate(tab,old);return;}
      }
      localDay=day;date.value=day;loadLocal();drawWeekdays();
    }
    date.onchange=()=>changeDate(date.value);
    $('sheet-today').onclick=()=>changeDate(taipeiToday());
    $('local-note').oninput=$('local-reflection').oninput=()=>{dirty=true;saveLocal();};
    $('local-add-task').onclick=()=>{const input=addLocalTask();dirty=true;saveLocal();input.focus();};
    $('local-save').onclick=()=>{dirty=true;saveLocal();};
    $('local-versions').onclick=()=>{
      const panel=$('local-conflict');panel.replaceChildren();panel.hidden=false;
      const heading=document.createElement('p');heading.textContent='此帳號、分類與日期的保留版本（不會自動覆寫目前文字）';panel.append(heading);
      try{
        const prefix=noteKey()+'|', seen=new Set();let found=0;
        for(let i=0;i<localStorage.length;i++){
          const key=localStorage.key(i);if(!key?.startsWith(prefix))continue;
          const raw=localStorage.getItem(key);let record;try{record=JSON.parse(raw);}catch{continue;}
          if(!validRecord(record)||seen.has(record.revision))continue;seen.add(record.revision);found++;
          const button=document.createElement('button');button.type='button';button.textContent=record.updatedAt+' · '+record.data.note.slice(0,24);button.onclick=()=>conflict(raw);panel.append(button);
        }
        if(!found)heading.textContent='此日尚無其他保留版本。';
        const close=document.createElement('button');close.type='button';close.textContent='關閉';close.onclick=()=>{panel.hidden=true;};panel.append(close);
      }catch{localStatus('保留版本無法讀取，原文未改動。');}
    };
    $('local-remove').onclick=()=>{
      if(!userId||!confirm('刪除 '+localDay+' 分類 '+selected+' 的此裝置筆記？不影響雲端日記。'))return;
      try{const raw=localStorage.getItem(noteKey());if(raw!==lastRaw){conflict(raw);return;}if(raw)localStorage.setItem(noteKey()+'|recovery|'+crypto.randomUUID(),raw);localStorage.removeItem(noteKey());clearLocal();renderLocal();drawWeekdays();localStatus('已刪除此日分類筆記；刪除前副本保留於此裝置。');}catch{localStatus('刪除失敗，原文仍保留。');}
    };
    $('category-directory-toggle').onclick=()=>{const open=$('category-directory').hidden;$('category-directory').hidden=!open;$('category-directory-toggle').setAttribute('aria-expanded',String(open));};
    document.addEventListener('pointerdown',event=>{if(!$('category-directory').contains(event.target)&&!$('category-directory-toggle').contains(event.target))closeDirectory();});
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeDirectory();});
    window.addEventListener('storage',event=>{
      if(!userId)return;
      if(selected!=='01'&&event.key===noteKey()&&event.newValue!==lastRaw)conflict(event.newValue);
      if(event.key===namesKey()){$('sheet-notice').textContent='其他分頁已更新分類名稱；目前編輯保持原樣，重新切換分類時會核對版本。';}
    });
    window.addEventListener('beforeunload',event=>{if(dirty||blocked||title.value!==titleBaseline){event.preventDefault();event.returnValue='';}});
    const api={
      setUser(user){
        const next=user?.id||null;if(next===userId)return;
        ++historyGeneration;++weeklyHistoryReadSeq;weeklyHistoryPending=null;weeklyHistoryCache=null;weeklyHistoryOwner='';weeklyHistorySignature='';
        if(userId && (dirty||blocked||title.value!==titleBaseline))memoryRecovery.set(userId,{tab:selected,day:localDay,data:selected==='01'?null:fieldData(),title:title.value,titleBaseline,blocked,lastRaw});
        ++epoch;++dateTicket;userId=next;selected='01';localDay='';names={};titleBaseline='';namesBlocked=false;switching=false;selectedDateByTab={};viewStateBlocked=false;cloudInitialized=false;
        clearLocal();title.value='';closeDirectory();cloud.hidden=false;local.hidden=true;
        if(userId)try{const raw=localStorage.getItem(namesKey());const result=raw?JSON.parse(raw):{};if(!result||typeof result!=='object'||Array.isArray(result)||Object.values(result).some(value=>typeof value!=='string'))throw Error('Invalid names');names=result;}catch{namesBlocked=true;$('sheet-notice').textContent='分類名稱無法讀取，原資料保留。';}
        if(userId)try{const raw=localStorage.getItem(viewKey());const result=raw?JSON.parse(raw):{};if(!validDates(result))throw Error('Invalid view state');selectedDateByTab=result;}catch{viewStateBlocked=true;}
        drawHeading();title.disabled=!userId||namesBlocked;date.disabled=!userId||(selected==='01'&&!cloudInitialized);setLocalDisabled(!userId);
        if(namesBlocked)$('sheet-notice').textContent='分類名稱無法讀取，原資料已保留，未以空白覆寫。';
        if(viewStateBlocked)$('sheet-notice').textContent='分類日期設定無法讀取，原設定與筆記已保留。';
        const recovery=userId&&memoryRecovery.get(userId);
        if(recovery){
          if(recovery.tab!=='01'){
            selected=recovery.tab;localDay=recovery.day;selectedDateByTab[selected]=localDay;cloud.hidden=true;local.hidden=false;
            loadLocal();const storedAtRestore=lastRaw;
            localData=recovery.data;lastRaw=recovery.lastRaw;dirty=true;blocked=false;renderLocal();drawHeading();
            if(storedAtRestore!==lastRaw){conflict(storedAtRestore);localStatus('已恢復尚未保存的原文；此裝置另有較新版本，請先比較，未自動覆寫。');}
            else localStatus('已恢復此帳號尚未保存的畫面內容，請儲存；其他版本仍保留。');
          }
          title.value=recovery.title;titleBaseline=recovery.titleBaseline;
          memoryRecovery.delete(userId);
        }
      },
      setDay(day){if(selected==='01'&&weekDates(day).length){localDay=day;date.value=day;if(cloudInitialized)rememberDate('01',day);drawWeekdays();}},
      async cloudReady(){
        if(!userId||cloudInitialized)return;
        const owner=userId,ticket=epoch;cloudInitialized=true;date.disabled=false;
        if(selected!=='01')return;
        const targetDay=preferredDate('01');if(!rememberDate('01',targetDay))return;
        if(bridge.state().day!==targetDay)await bridge.switchDay(targetDay);
        if(owner===userId&&ticket===epoch&&selected==='01'){localDay=bridge.state().day;date.value=localDay;drawWeekdays();}
      },
      selectTab, changeDate, refreshHistory,
      async beforeWeeklyNavigate(day){
        const owner=userId,ticket=epoch;
        if(selected!=='02')return true;
        if(!weekDates(day).length||!await prepareLeave()||owner!==userId||ticket!==epoch||selected!=='02')return false;
        const target=weekDates(localDay)[0]===weekDates(day)[0]?localDay:weekDates(day)[0];
        return rememberDate('02',target);
      },
      weekChanged(state){
        if(selected!=='02'||weeklySyncing||state.user!==userId||state.localFailed||!weekDates(state.week).length)return;
        const ws=bridge.getWeeklyState?.();const signature=[state.user,state.week,ws?.base?.revision??'none'].join('|');if(signature!==weeklyHistorySignature){weeklyHistorySignature=signature;refreshHistory(true);}
        if(weekDates(localDay)[0]===state.week)return;
        if(!saveLocal()||!rememberDate('02',state.week))return;
        localDay=state.week;date.value=localDay;loadLocal();drawWeekdays();
      },
      prepareLogout:prepareLeave,
      async openCloudDiary(day){
        const owner=userId,ticket=epoch;
        if(!weekDates(day).length||!await prepareLeave()||owner!==userId||ticket!==epoch)return false;
        if(!rememberDate('01',day))return false;
        await bridge.switchDay(day);
        if(owner!==userId||ticket!==epoch||bridge.state().day!==day)return false;
        selected='01';localDay=day;clearLocal();drawHeading();return true;
      },
      state:()=>({userId,selected,localDay,dirty,blocked,selectedDateByTab:{...selectedDateByTab},viewStateBlocked}),
    };
    window.indexSheet=api;
    const initial=bridge.state();api.setUser(initial.userId?{id:initial.userId}:null);if(initial.day)api.setDay(initial.day);drawHeading();if(initial.ready)api.cloudReady();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
