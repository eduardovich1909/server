'use strict';
// Closed local CEF owner. The existing shared interaction/focus system must
// explicitly supply the admission, lease and authenticated endpoint transport.
// This module does not bind E, register remotes, spawn NPCs or activate itself.
const NS='regal:refuelUI:',WAIT=10000,RAW_LIMIT=16000;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const token=x=>typeof x==='string'&&x.length===32&&/^[0-9a-f]{32}$/.test(x);
function valid(action,args){
 if(action==='close'||action==='refresh')return args.length===0;
 if(action==='quote')return args.length===2&&['Regular','Plus','Premium','Diesel'].includes(args[0])&&Number.isInteger(args[1])&&args[1]>0&&args[1]<=2147483647;
 return (action==='pay'||action==='recover')&&args.length===1&&typeof args[0]==='string'&&args[0].length<=16&&/^[1-9][0-9]*$/.test(args[0]);
}
function installRefuelBrowserOwner(mp,{acquireFocus,isCurrent,releaseFocus,connect,now=Date.now}={}){
 if([acquireFocus,isCurrent,releaseFocus,connect,now].some(x=>typeof x!=='function')||typeof mp?.events?.add!=='function'||typeof mp?.browsers?.new!=='function')throw TypeError('Missing closed refuel browser contract');
 let active=null;
 function current(s){
  if(!s||active!==s||s.closed)return false;
  try{const t=now();if(!Number.isSafeInteger(t)||t<s.last||(!s.ready&&t-s.started>=WAIT)||isCurrent(s.lease,s.admission)!==true||active!==s||s.closed)return false;s.last=t;return true;}catch(_err){return false;}
 }
 function close(s=active){
  if(!s||s.closed)return false;
  let releaseCursor=false;try{releaseCursor=s.cursor&&active===s&&isCurrent(s.lease,s.admission)===true;}catch(_err){}
  s.closed=true;if(active===s)active=null;
  try{s.connection?.close();}catch(_err){}
  try{s.browser?.destroy();}catch(_err){}
  // Recheck because either old connection or browser cleanup can synchronously
  // transfer focus. Never hide a replacement panel's cursor.
  try{if(releaseCursor&&isCurrent(s.lease,s.admission)===true)mp.gui.cursor.show(false,false);}catch(_err){}
  try{releaseFocus(s.lease,s.admission);}catch(_err){}
  return true;
 }
 function guarded(s){if(current(s))return true;close(s);return false;}
 function send(s,name,...args){if(!guarded(s))return false;try{s.browser.call(NS+name,...args);return guarded(s);}catch(_err){close(s);return false;}}
 function bind(s){if(!s.connection||!s.generation||s.bound||!guarded(s))return false;s.bound=true;return send(s,'bind',s.generation);}
 function receive(s,name,g,...args){
  if(!guarded(s)||!s.dom||!token(g))return false;
  if(name===NS+'bind'&&!args.length&&!s.generation){s.generation=g;if(s.connection)return bind(s);return true;}
  if(name!==NS+'state'||g!==s.generation||!s.bound||!s.ready||args.length!==1||typeof args[0]!=='string'||args[0].length>RAW_LIMIT)return false;
  try{const d=JSON.parse(args[0]);if(!obj(d)||!['closed','opening','ready','unavailable','quoting','quoteError','quoted','expired','stale','rejected','insufficient','capacity','paying','unknown','recovering','settled'].includes(d.kind))return false;}catch(_err){return false;}
  return send(s,'state',g,args[0]);
 }
 function open(admission,...extra){
  if(extra.length||active||!obj(admission))return false;
  let lease,t;try{t=now();if(!Number.isSafeInteger(t)||t<0)return false;lease=acquireFocus(admission);if(!obj(lease))return false;}catch(_err){return false;}
  const s={admission,lease,started:t,last:t,browser:null,cursor:false,dom:false,ready:false,bound:false,generation:null,connection:null,closed:false,busy:false};active=s;
  try{if(!guarded(s))return false;s.browser=mp.browsers.new('http://package/regal/refuel/index.html');if(!s.browser||!guarded(s))throw Error('refuel browser');
   s.browser.inputEnabled=true;s.browser.mouseInputEnabled=true;s.cursor=true;mp.gui.cursor.show(true,true);return guarded(s);
  }catch(_err){close(s);return false;}
 }
 mp.events.add('browserDomReady',b=>{
  const s=active;if(!s||b!==s.browser||s.dom||!guarded(s))return;s.dom=true;
  let connection;try{connection=connect({admission:s.admission,lease:s.lease,endpoint:b,receive:(...args)=>receive(s,...args),retire:g=>g===s.generation&&close(s)});}catch(_err){close(s);return;}
  Promise.resolve(connection).then(c=>{
   if(!c||['ready','command','close'].some(k=>typeof c[k]!=='function')){close(s);return;}
   if(!guarded(s)){try{c.close();}catch(_err){}return;}
   s.connection=c;if(s.generation)bind(s);
  }).catch(()=>close(s));
 });
 function work(s,fn){if(s.busy||!guarded(s))return;s.busy=true;try{Promise.resolve(fn()).then(()=>guarded(s),()=>close(s)).finally(()=>{s.busy=false;});}catch(_err){s.busy=false;close(s);}}
 mp.events.add(NS+'ready',(g,...extra)=>{const s=active;if(!s||extra.length||g!==s.generation||!s.bound||s.ready||!guarded(s))return;s.ready=true;work(s,()=>s.connection.ready(g));});
 mp.events.add(NS+'command',(g,action,...args)=>{
  const s=active;if(!s||g!==s.generation||!s.bound||!s.ready||!valid(action,args)||!guarded(s))return;
  if(action==='close'){close(s);return;}work(s,()=>s.connection.command(g,action,...args));
 });
 mp.events.add('browserLoadingFailed',b=>{if(active&&b===active.browser)close(active);});
 for(const name of ['playerDeath','regal:auth:open','regal:characters:open','regal:appearance:open'])mp.events.add(name,()=>close());
 mp.events.add('render',()=>{if(active)guarded(active);});
 return Object.freeze({open,close:()=>close(),pulse:()=>active?guarded(active):false});
}
module.exports={installRefuelBrowserOwner};
