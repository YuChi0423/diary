import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fakeClient = `
<script>
window.__DIARY_TEST__ = true;
const fakeCloud = {
  'preview-a': {'2026-12-01': {entry_data: ['示範反思 A', '練習停一下', '完成一小步', [{text:'散步五分鐘',done:false}], 'reflect'], updated_at:'2026-12-01T12:00:00Z'}},
  'preview-b': {'2026-12-01': {entry_data: ['示範反思 B', '', '', [], 'other'], updated_at:'2026-12-01T13:00:00Z'}}
};
const fakeWeekly = {};
let fakeUser = 'preview-a';
let fakeAuthCallback;
const fakeSession = () => fakeUser ? {user:{id:fakeUser,email:fakeUser+'@example.invalid'}} : null;
window.fakeDiary = {
  fail: false, delay: false, calls: [],
  auth(user) { fakeUser=user; fakeAuthCallback?.('SIGNED_IN',fakeSession()); },
  refresh() { fakeAuthCallback?.('TOKEN_REFRESHED',fakeSession()); },
};
window.supabase = {createClient: () => ({
  auth: {
    getSession:async()=>({data:{session:fakeSession()}}),
    onAuthStateChange(callback){fakeAuthCallback=callback;},
    signOut:async()=>{fakeUser=null;fakeAuthCallback?.('SIGNED_OUT',null);return {};},
    signInWithPassword:async()=>{fakeUser='preview-a';fakeAuthCallback?.('SIGNED_IN',fakeSession());return {};}
  },
  from(table){
    let kind,payload; const filters={};
    const query={
      select(){kind??='select';return query;},order(){return query;},
      eq(key,value){filters[key]=value;return query;},
      upsert(value){kind='upsert';payload=structuredClone(value);return query;},
      insert(value){kind='insert';payload=structuredClone(value);return query;},
      update(value){kind='update';payload=structuredClone(value);return query;},
      maybeSingle(){return query;},
      delete(){kind='delete';return query;},
      then(resolve,reject){
        const account=payload?.user_id??filters.user_id??fakeUser;
        const run=async()=>{
          fakeDiary.calls.push({kind,account,date:payload?.entry_date??filters.entry_date});
          if(fakeDiary.delay)await new Promise(done=>setTimeout(done,3000));
          if(fakeDiary.fail)return {data:null,error:new Error('模擬雲端失敗')};
          if(table==='weekly_growth'){
            const rows=fakeWeekly[account]??={};
            const week=payload?.week_start??filters.week_start;
            if(kind==='select')return {data:structuredClone(rows[week]??null),error:null};
            if(kind==='insert'&&rows[week])return {data:null,error:{code:'23505'}};
            if(kind==='update'&&rows[week]?.revision!==filters.revision)return {data:null,error:null};
            if(account!==fakeUser)return {data:null,error:new Error('Mock ownership denied')};
            const row={data:structuredClone(payload.data),revision:(rows[week]?.revision??0)+1,updated_at:new Date().toISOString()};
            rows[week]=row;return {data:structuredClone(row),error:null};
          }
          const entries=fakeCloud[account]??={};
          if(kind==='select')return {data:Object.entries(entries).map(([entry_date,row])=>({entry_date,...structuredClone(row)})),error:null};
          if(kind==='upsert')entries[payload.entry_date]={entry_data:structuredClone(payload.entry_data),updated_at:payload.updated_at};
          if(kind==='delete')delete entries[filters.entry_date];
          return {error:null};
        };
        return run().then(resolve,reject);
      }
    };return query;
  }
})};
</script>`;
const panel = `<aside style="position:relative;padding:12px;margin:12px;border:2px dashed #52695e;background:#f5faf5;font:14px system-ui">
<strong>本機驗收預覽 · 全部為假資料</strong><p>不連線 Supabase 或 Bark。草稿使用此預覽的獨立瀏覽器資料庫命名空間。</p>
<button type="button" onclick="fakeDiary.auth('preview-a')">假帳號 A</button>
<button type="button" onclick="fakeDiary.auth('preview-b')">假帳號 B</button>
<button type="button" onclick="fakeDiary.refresh()">模擬登入狀態更新</button>
<label><input type="checkbox" onchange="fakeDiary.fail=this.checked">模擬雲端失敗</label>
<label><input type="checkbox" onchange="fakeDiary.delay=this.checked">模擬延遲三秒</label>
</aside>`;
const html = source
  .replace(/<script\s+src="https:\/\/cdn\.jsdelivr[^\"]+"><\/script>/, fakeClient)
  .replace('<script src="weekly-growth.js"></script>', '<script>' + fs.readFileSync(new URL('../weekly-growth.js', import.meta.url), 'utf8') + '</script>')
  .replace('<link rel="stylesheet" href="weekly-growth.css">', '<style>' + fs.readFileSync(new URL('../weekly-growth.css', import.meta.url), 'utf8') + '</style>')
  .replace(/const SUPABASE_URL = '[^']*';/, "const SUPABASE_URL = 'https://preview-only.invalid';")
  .replace(/const SUPABASE_ANON_KEY = '[^']*';/, "const SUPABASE_ANON_KEY = 'FAKE_PREVIEW_KEY';")
  .replace(/<link[^>]+rel="(?:icon|apple-touch-icon)"[^>]*>/g, '')
  .replace('<main>', panel + '<main>');
if (/supabase\.co|sb_publishable_|cdn\.jsdelivr/.test(html)) throw new Error('Preview still contains production configuration');
fs.writeFileSync(new URL('./preview.html', import.meta.url), html);
console.log('Generated isolated fake-data preview.');
