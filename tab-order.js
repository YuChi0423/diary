/* Stable tab identities; only visual ordering is delegated here. */
(function(root){
'use strict';
const IDS=Array.from({length:9},(_,i)=>String(i+1).padStart(2,'0'));
function normalize(value){const result=[];for(const id of Array.isArray(value)?value:[])if(IDS.includes(id)&&!result.includes(id))result.push(id);return result.concat(IDS.filter(id=>!result.includes(id)));}
function create({container,getOrder,onCommit,view=root}){
 let gesture=null,suppressUntil=0,destroyed=false;
 const listeners=[];
 const listen=(target,type,fn,options)=>{target.addEventListener(type,fn,options);listeners.push(()=>target.removeEventListener(type,fn,options));};
 const now=()=>Date.now();
 function clearTimer(){if(gesture?.timer){view.clearTimeout(gesture.timer);gesture.timer=null;}}
 function clean(){clearTimer();if(!gesture)return;for(const item of gesture.items){item.el.style.transform=item.transform;item.el.style.transition=item.transition;item.el.classList.remove('tab-sort-dragging','tab-sort-shifting');}container.classList.remove('tab-sort-active');gesture=null;}
 function finish(commit=false){
  if(!gesture)return;const g=gesture;const order=g.next.slice();const changed=g.active&&order.some((id,i)=>id!==g.order[i]);
  if(g.active)suppressUntil=now()+1000;
  clean();if(commit&&changed)onCommit(order);
 }
 function cancel(){finish(false);}
 function start(event,x,y,kind,id){
  if(destroyed||gesture)return;
  const button=event.target.closest?.('.index-tab[data-tab]');
  if(!button||!container.contains(button))return;
  const order=normalize(getOrder());if(!order.includes(button.dataset.tab))return;
  const elements=Array.from(container.querySelectorAll('.index-tab[data-tab]'));
  const items=order.map(tab=>{const el=elements.find(e=>e.dataset.tab===tab);if(!el)return null;return {id:tab,el,rect:el.getBoundingClientRect(),transform:el.style.transform,transition:el.style.transition};}).filter(Boolean);
  if(items.length!==IDS.length)return;
  gesture={kind,id,tab:button.dataset.tab,x,y,lastY:y,order,next:order.slice(),items,active:false,timer:null};
  if(kind==='touch')gesture.timer=view.setTimeout(()=>{if(gesture?.kind==='touch'){clearTimer();activate();}},400);
 }
 function activate(){
  if(!gesture||gesture.active)return;
  gesture.active=true;clearTimer();container.classList.add('tab-sort-active');
  for(const item of gesture.items){item.el.classList.add(item.id===gesture.tab?'tab-sort-dragging':'tab-sort-shifting');item.el.style.transition=item.id===gesture.tab?'none':'transform 170ms ease';}
  preview(gesture.lastY);
 }
 function preview(y){
  const g=gesture;if(!g?.active)return;
  const other=g.items.filter(i=>i.id!==g.tab);
  let index=other.filter(i=>y>i.rect.top+i.rect.height/2).length;
  const next=other.map(i=>i.id);next.splice(index,0,g.tab);g.next=next;
  const from=g.items.find(i=>i.id===g.tab);
  for(const item of g.items){
   if(item.id===g.tab)item.el.style.transform='translateY('+(y-g.y)+'px) translateX(-4px) scale(1.04)';
   else {const target=g.items[next.indexOf(item.id)];item.el.style.transform='translateY('+(target.rect.top-item.rect.top)+'px)';}
  }
 }
 function move(x,y,event){
  const g=gesture;if(!g)return;g.lastY=y;
  if(!g.active){if(g.kind==='touch'&&Math.hypot(x-g.x,y-g.y)>8){cancel();return;}if(g.kind!=='touch'&&Math.abs(y-g.y)>6)activate();}
  if(g.active){if(event.cancelable)event.preventDefault();preview(y);}
 }
 listen(container,'pointerdown',event=>{if(event.pointerType==='touch'||event.button!==0||event.isPrimary===false)return;start(event,event.clientX,event.clientY,'pointer',event.pointerId);});
 listen(view,'pointermove',event=>{if(gesture?.kind==='pointer'&&event.pointerId===gesture.id)move(event.clientX,event.clientY,event);});
 listen(view,'pointerup',event=>{if(gesture?.kind==='pointer'&&event.pointerId===gesture.id)finish(true);});
 listen(view,'pointercancel',event=>{if(gesture?.kind==='pointer'&&event.pointerId===gesture.id)cancel();});
 listen(container,'touchstart',event=>{if(event.touches.length!==1){cancel();return;}const t=event.changedTouches[0];if(t)start(event,t.clientX,t.clientY,'touch',t.identifier);},{passive:true});
 listen(view,'touchmove',event=>{
  if(gesture?.kind!=='touch')return;if(event.touches.length!==1){cancel();return;}
  const t=Array.from(event.touches).find(t=>t.identifier===gesture.id);if(t)move(t.clientX,t.clientY,event);
 },{passive:false});
 listen(view,'touchend',event=>{if(gesture?.kind==='touch'&&Array.from(event.changedTouches).some(t=>t.identifier===gesture.id))finish(true);},{passive:true});
 listen(view,'touchcancel',cancel,{passive:true});
 listen(view,'blur',cancel);
 listen(container,'click',event=>{if(now()<suppressUntil){suppressUntil=0;event.preventDefault();event.stopImmediatePropagation();}},{capture:true});
 return {cancel,destroy(){cancel();destroyed=true;for(const remove of listeners)remove();}};
}
root.TabOrder={normalize,create};
})(typeof window!=='undefined'?window:globalThis);
