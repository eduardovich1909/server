'use strict';
const {isLocalPlayerAlive}=require('./phone/native-client');
// Closed native session bridge. No browser, key binding, boot registration or
// optimistic money/vehicle changes. A future showroom owns its actual focus.
module.exports=function installDealer(mp,{isMenuOpen=()=>false,ownsFocus=()=>false,now=Date.now,normalizeScene=require('./dealer-scene').normalizeScene}={}){
 const NS='regal:dealer:',INTERVAL=1150,WAIT=8000,TTL=30000,MAX_READS=3,MAX_UNRESOLVED=8;
 const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
 const id=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
 const model=v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,31}$/.test(v);
 const char=v=>typeof v==='string'&&/^[1-9][0-9]{0,9}$/.test(v)&&Number(v)<=2147483647;
 const vehicle=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&(v.length<19||v<='9223372036854775807');
 const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number(v)<=9007199254740991;
 const price=v=>amount(v)&&v!=='0';
 const label=v=>typeof v==='string'&&v.trim().length>0&&v.length<=64&&!/[\x00-\x1f\x7f]/.test(v);
 const parse=raw=>{try{return typeof raw==='string'&&raw.length<=16384?JSON.parse(raw):null;}catch(_){return null;}};
 const point=p=>p&&p.dimension===0&&[p.x,p.y,p.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)?{x:p.x,y:p.y,z:p.z,dimension:0}:null;
 const distance=(a,b)=>a&&b&&a.dimension===b.dimension?Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z):Infinity;
 const denials=new Set(['position','denied','invalid','priceChanged','insufficient','conflict','busy']);
 const unresolved=new Map();let selected=null,locations=[],generation=null,lastClosed=null,offer=null,pending=null,receipt=null,receiptToken=null,recovery=null,error=null,seq=0,lastRemote=-Infinity,hadFocus=false;
 const intent=()=>selected?unresolved.get(selected):null;
 function near(target){try{const p=mp.players.local,v=p.position;return !!selected&&!!target&&!p.vehicle&&isLocalPlayerAlive(p)&&p.dimension===target.point.dimension&&[v.x,v.y,v.z].every(Number.isFinite)&&distance({x:v.x,y:v.y,z:v.z,dimension:p.dimension},target.point)<=4;}catch(_){return false;}}
 function controls(){try{const p=mp.players.local,t=p.isTypingInTextChat;return (typeof t==='function'?t.call(p):t)===false&&mp.gui.chat?.active!==true&&!mp.game.ui.isPauseMenuActive()&&mp.game.ui.isTextChatActive?.()!==true;}catch(_){return false;}}
 function free(){try{return controls()&&!isMenuOpen()&&mp.gui.cursor.visible===false;}catch(_){return false;}}
 function focused(){try{return controls()&&isMenuOpen()===true&&ownsFocus()===true&&mp.gui.cursor.visible===true;}catch(_){return false;}}
 const present=()=>free()||focused();
 function pointsOf(data){
  if(!Array.isArray(data)||data.length<1||data.length>7)return [];
  const out=[],seen=new Set();for(const d of data){const p=point(d?.point);if(!p||!id(d.id)||seen.has(d.id)||out.some(x=>distance(p,x.point)<=8))return [];seen.add(d.id);out.push({id:d.id,point:p});}return out;
 }
 function offerOf(d,r){
  if(d?.code!=='offers'||d.dealerId!==r.target.id||!hex(d.sessionId)||!Number.isSafeInteger(d.expiresAt)||d.expiresAt<=0||!amount(d.balance)||!Array.isArray(d.offers)||d.offers.length>25)return null;
  const rows=new Map(),tokens=new Set();for(const o of d.offers){if(!model(o?.model)||rows.has(o.model)||!label(o.label)||!price(o.price)||!hex(o.quoteId)||tokens.has(o.quoteId))return null;tokens.add(o.quoteId);rows.set(o.model,{model:o.model,label:o.label,price:o.price,quoteId:o.quoteId});}
  // The host and player's wall clocks may differ. The local send time is a
  // conservative lower bound on server creation; never extend its 30 s TTL.
  return {target:r.target,sessionId:d.sessionId,until:r.at+TTL,balance:d.balance,rows,scene:rows.size&&d.scene?normalizeScene(d.scene,r.target):null};
 }
 function receiptOf(d,s){const r=d?.receipt,v=r?.vehicle;return v&&vehicle(v.id)&&model(v.model)&&label(v.label)&&price(r.price)&&amount(r.balanceAfter)&&(!s||v.model===s.model&&r.price===s.price)?{vehicle:{id:v.id,model:v.model,label:v.label},price:r.price,balanceAfter:r.balanceAfter}:null;}
 function showReceipt(r,token){receipt=r;receiptToken=token;error=null;recovery=null;}
 function clearReceipt(){receipt=null;receiptToken=null;}
 function beginRecovery(){recovery={attempts:0,nextAt:now()};error=null;}
 const receiptView=()=>receipt?{receipt:{...receipt,vehicle:{...receipt.vehicle}}}:{};
 function sendClose(key){if(key)try{mp.events.callRemote(NS+'close',key);}catch(_){}}
 function close(){
  if(generation){lastClosed=generation;sendClose(generation);}generation=null;offer=null;hadFocus=false;
  if(pending&&['open','buy'].includes(pending.action))pending=null;
 }
 function reset(){close();pending=null;selected=null;locations=[];clearReceipt();recovery=null;error=null;lastClosed=null;lastRemote=-Infinity;}
 function send(action,args,extra={}){
  const t=now();if(!selected||pending||t-lastRemote<INTERVAL)return false;
  const key='dealer_'+t.toString(36)+'_'+(++seq).toString(36)+'_'+Math.random().toString(36).slice(2,10);
  const req={key,action,character:selected,at:t,deadline:t+WAIT,...extra};pending=req;lastRemote=t;
  if(action==='open')generation=key;
  try{mp.events.callRemote(NS+action,key,...args);}catch(_){if(pending===req){pending=null;uncertain(action);}}
  return true; // Transport failure is not proof that the server did not commit.
 }
 function uncertain(action){
  if(action==='ack'){beginRecovery();return;}
  if(action==='recover'){if(recovery)recovery.nextAt=now()+INTERVAL;return;}
  if(action==='settle'){if(intent())intent().nextAt=now()+INTERVAL;return;}
  close();if(action==='open')error='unavailable';
 }
 function recover(){
  if(!recovery||pending||recovery.attempts>=MAX_READS||now()<recovery.nextAt||now()-lastRemote<INTERVAL)return false;
  recovery.attempts++;recovery.nextAt=now()+INTERVAL;return send('recover',[]);
 }
 function settle(){
  const s=intent();if(!s||pending||s.attempts>=MAX_READS||now()<s.nextAt||now()-lastRemote<INTERVAL)return false;
  s.attempts++;s.nextAt=now()+INTERVAL;return send('settle',[s.quoteId]);
 }
 function tick(){
  if(!selected)return;
  const t=now();if(pending&&t>=pending.deadline){const action=pending.action;pending=null;uncertain(action);}
  if(generation){const target=offer?.target||pending?.target,owned=focused();
   if(!target||!near(target)||!present()||hadFocus&&!owned||offer&&t>=offer.until)close();else if(owned)hadFocus=true;}
  if(recovery&&!pending)recover();else if(intent()&&!pending)settle();
 }
 function interaction(){tick();if(!selected||pending||generation||intent()||receipt||recovery||!free()||now()-lastRemote<INTERVAL||unresolved.size>=MAX_UNRESOLVED)return null;return locations.find(near)?.id??null;}
 function resumeInteraction(){tick();return selected&&(receipt||intent()||recovery)&&free()?locations.find(near)?.id??null:null;}
 function previewContext(){
  tick();if(!offer?.scene||pending||intent()||receipt||recovery||!focused()||!near(offer.target))return null;
  return Object.freeze({dealerId:offer.target.id,point:Object.freeze({...offer.target.point}),scene:offer.scene,models:Object.freeze([...offer.rows.keys()])});
 }
 function atPoint(target){return near(locations.find(d=>d.id===target))&&focused();}
 function interact(expected){const target=interaction();if(!target||expected!==undefined&&expected!==target)return false;const d=locations.find(x=>x.id===target);error=null;if(lastClosed)sendClose(lastClosed);return send('open',[d.id],{target:d});}
 function choose(value,...extra){
  tick();const row=offer?.rows.get(value);if(extra.length||!row||pending||intent()||receipt||recovery||!focused()||!near(offer.target)||now()>=offer.until||now()-lastRemote<INTERVAL||unresolved.size>=MAX_UNRESOLVED)return false;
  if(Number(row.price)>Number(offer.balance))return false;
  const frozen={quoteId:row.quoteId,model:row.model,price:row.price,attempts:0,nextAt:now()+INTERVAL};unresolved.set(selected,frozen);
  return send('buy',[offer.sessionId,row.quoteId],{target:offer.target});
 }
 function retrySettlement(){tick();const s=intent();if(!s||pending||s.attempts<MAX_READS||now()-lastRemote<INTERVAL)return false;s.attempts=0;s.nextAt=now();return settle();}
 function retryRecovery(){tick();if(!recovery||pending||recovery.attempts<MAX_READS||now()-lastRemote<INTERVAL)return false;recovery.attempts=0;recovery.nextAt=now();return recover();}
 function acknowledge(...args){
  tick();if(args.length||!receipt||!hex(receiptToken)||pending||recovery||intent()||!focused()||now()-lastRemote<INTERVAL)return false;
  try{if(!isLocalPlayerAlive(mp.players.local))return false;}catch(_){return false;}
  return send('ack',[receiptToken],{token:receiptToken});
 }
 mp.events.add(NS+'points',raw=>{if(!selected)return;const next=pointsOf(parse(raw));if(JSON.stringify(next)!==JSON.stringify(locations)){close();locations=next;}});
 mp.events.add('regal:characters:state',raw=>{const d=parse(raw);if(d?.status!=='selected')return;if(!char(d.characterId)){reset();return;}if(selected!==d.characterId){reset();selected=d.characterId;}});
 for(const name of ['regal:auth:open','regal:characters:open'])mp.events.add(name,reset);
 for(const name of ['regal:appearance:open','playerDeath'])mp.events.add(name,close);
 mp.events.add(NS+'result',(key,raw)=>{
  if(!pending||pending.key!==key||pending.character!==selected||now()>=pending.deadline)return;
  const req=pending,d=parse(raw);pending=null;
  if(req.action==='ack'){
   if(req.token===receiptToken&&d?.code==='acknowledged'){clearReceipt();error=null;return;}
   beginRecovery();return;
  }
  if(req.action==='recover'){
   if(!recovery)return;
   if(d?.code==='none'){clearReceipt();recovery=null;error=null;return;}
   const r=d?.code==='pendingReceipt'&&hex(d.quoteId)?receiptOf(d):null;
   if(r&&(d.quoteId!==receiptToken||JSON.stringify(r)===JSON.stringify(receipt))){showReceipt(r,d.quoteId);return;}
   recovery.nextAt=now()+INTERVAL;return;
  }
  if(req.action==='open'){
   if(d?.code==='recoveryRequired'){close();beginRecovery();return;}
   const n=offerOf(d,req);if(!generation||!near(req.target)||!present()||!n||now()>=n.until){close();error='unavailable';return;}offer=n;return;
  }
  const s=intent();if(!s)return;
  const expected=req.action==='buy'?['purchased','replayed']:['settled'];
  const confirmed=expected.includes(d?.code)?receiptOf(d,s):null;
  if(confirmed){unresolved.delete(selected);close();showReceipt(confirmed,s.quoteId);return;}
  if(req.action==='buy'){
   close();if(d?.code==='recoveryRequired'){unresolved.delete(selected);beginRecovery();return;}if(denials.has(d?.code)){unresolved.delete(selected);error=d.code;return;}
  }
  // No valid matching receipt is NOT proof of failure; retain exact token.
  s.nextAt=now()+INTERVAL;
 });
 function sample(){
  tick();if(!selected)return undefined;
  if(pending?.action==='ack')return {kind:'acknowledging',...receiptView(),near:false};
  if(recovery)return {kind:pending?.action==='recover'||recovery.attempts<MAX_READS?'recovering':'recoveryUnknown',...receiptView(),near:false};
  if(receipt)return {kind:'purchased',...receiptView(),near:false};
  const s=intent();if(s)return {kind:pending?.action==='buy'?'buying':pending?.action==='settle'||s.attempts<MAX_READS?'settling':'unknown',near:false};
  if(offer)return {kind:'offers',dealerId:offer.target.id,balance:offer.balance,remainingMs:Math.max(0,offer.until-now()),offers:[...offer.rows.values()].map(({model,label,price})=>({model,label,price})),near:false};
  if(pending?.action==='open')return {kind:'opening',near:false};
  const action=interaction();return error?{kind:'error',code:error,near:!!action,...(action?{action}:{})}:{kind:'idle',near:!!action,...(action?{action}:{})};
 }
 return Object.freeze({sample,interaction,resumeInteraction,previewContext,atPoint,interact,choose,close,retrySettlement,retryRecovery,acknowledge,dismiss:()=>{error=null;}});
};
