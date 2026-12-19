(function(root){
'use strict';
const text=x=>typeof x==='string'?x.trim():'';
function dayOK(x){try{return /^\d{4}-\d{2}-\d{2}$/.test(x||'')&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;}catch{return false;}}
const tasks=x=>Array.isArray(x)?x:typeof x==='string'?x.split(/[、\n]+/).map(value=>({text:value,done:false})):[];
function summarize(data,type='diary'){
 let bodies=[],count=0,items=[];
 if(type==='weekly'){
  if(!data||typeof data!=='object')return null;
  const priorities=Array.isArray(data.priorities)?data.priorities:[],reflections=Array.isArray(data.reflections)?data.reflections:[];
  bodies=[data.deliverable,...priorities.map(x=>x?.text),...reflections].map(text);
  count=bodies.filter(Boolean).length+(Array.isArray(data.items)?data.items.filter(x=>x==='done'||x==='na').length:0)+priorities.filter(x=>x?.done&&!text(x.text)).length;
 }else{
  if(type==='diary'){if(!Array.isArray(data))return null;bodies=data.slice(0,3).map(text);items=tasks(data[3]);}
  else{if(!data||typeof data!=='object')return null;bodies=[data.note,data.reflection].map(text);items=tasks(data.tasks);}
  count=bodies.filter(Boolean).length+items.filter(x=>text(x?.text)||x?.done===true).length;bodies.push(...items.map(x=>text(x?.text)));
 }
 if(!count)return null;const body=bodies.find(Boolean);
 return body?Array.from(body.replace(/\s+/gu,' ')).slice(0,64).join(''):`（含 ${count} 項紀錄）`;
}
function rows(entries,type,current){return Object.entries(entries||{}).filter(([day])=>dayOK(day)&&day!==current).map(([day,data])=>({day,preview:summarize(data,type)})).filter(row=>row.preview!==null).sort((a,b)=>b.day.localeCompare(a.day));}
function pageSlice(rows,expanded,page){const total=Math.ceil(rows.length/5),current=Math.min(Math.max(0,page),Math.max(0,total-1));return {page:current,total,rows:expanded?rows.slice(current*5,current*5+5):rows.slice(0,2)};}
function create({host,list,empty,onOpen}){
 let scope='',all=[],expanded=false,page=0;
 const controls=document.createElement('div');controls.className='history-controls';
 const notice=document.createElement('p');notice.className='history-warning';notice.setAttribute('role','status');host.append(controls,notice);
 function button(label,action,attrs={}){const b=document.createElement('button');b.type='button';b.textContent=label;Object.assign(b,attrs);b.onclick=action;return b;}
 function draw(){
  if(all.length<=2){expanded=false;page=0;}const view=pageSlice(all,expanded,page);page=view.page;const drawnScope=scope;
  list.replaceChildren(...view.rows.map(row=>{const li=document.createElement('li'),b=button('',()=>{if(drawnScope===scope)return onOpen(row.day,drawnScope);});b.className='history-record';
   const date=document.createElement('time');date.textContent=row.day;date.dateTime=row.day;
   const preview=document.createElement('span');preview.textContent=row.preview;preview.className='history-preview';b.append(date,preview);li.append(b);return li;}));
  empty.hidden=all.length>0;controls.replaceChildren();
  if(all.length<=2)return;
  if(!expanded){controls.append(button(`展開更多（共 ${all.length} 則）`,()=>{expanded=true;page=0;draw();},{className:'history-text-control'}));return;}
  if(all.length>5){
   const pager=document.createElement('div');pager.className='history-pager';
   const move=delta=>{page+=delta;draw();if((host.querySelector('h2,h3')||host).getBoundingClientRect?.().top<0)host.scrollIntoView({behavior:typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});};
   const prev=button('‹',()=>move(-1),{disabled:page===0});prev.setAttribute('aria-label','上一頁');
   const next=button('›',()=>move(1),{disabled:page>=view.total-1});next.setAttribute('aria-label','下一頁');
   const count=document.createElement('span');count.textContent=`${page+1} / ${view.total}`;count.setAttribute('aria-live','polite');pager.append(prev,count,next);controls.append(pager);
  }
  controls.append(button('收合',()=>{expanded=false;page=0;draw();},{className:'history-text-control'}));
 }
 const api={setScope(next){if(next!==scope){scope=next;all=[];expanded=false;page=0;notice.textContent='';draw();}},
 update(next,nextScope){api.setScope(nextScope);all=next;notice.textContent='';draw();},
 error(message,nextScope){api.setScope(nextScope);notice.textContent=message;},
 state:()=>({scope,expanded,page,count:all.length,visible:pageSlice(all,expanded,page).rows.map(x=>x.day)})};return api;
}
root.HistoryList={summarize,rows,pageSlice,create};
})(typeof window!=='undefined'?window:globalThis);
