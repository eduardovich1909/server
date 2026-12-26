'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');const {Store,migrate}=require('../packages/rp/characters/store');
const {preparePhone,issueIdentity}=require('../packages/rp/phone/identity');const {prepareOwnership,recordAcquisition}=require('../packages/rp/vehicles/ownership');
const {install}=require('../packages/rp/vehicles/session');const host=()=>require('../packages/rp/phone/native-host').createNativePhoneHost;
const id=n=>'phone:12345678-9abc-4def-8abc-'+String(n).padStart(12,'0');
async function fixture(t,{location=false}={}){
  const db=new PGlite();t.after(()=>db.close());const c={query:(...a)=>db.query(...a),tx:f=>db.transaction(f)};await migrate(c);await preparePhone(c);await prepareOwnership(c);const s=new Store(c);
  const a={owner:'alice',characterId:(await s.create('alice','a','Анна','Зорина')).id},b={owner:'bob',characterId:(await s.create('bob','b','Борис','Денисов')).id};
  for(const [p,n] of [[a,1],[b,2]])await issueIdentity(c,{...p,phoneId:id(n)});
  const mine=(await recordAcquisition(c,{...a,acquisitionKey:'fixture:1',model:'blista'})).vehicle;
  const other=(await recordAcquisition(c,{...b,acquisitionKey:'fixture:2',model:'sultan'})).vehicle;
  const handlers=new Map(),outputs=[];let now=100,creates=0,prepares=0,readHook=null,nativePoint={x:12.5,y:4,z:30};
  const p={id:1,health:100,dimension:0,position:{x:0,y:0,z:30},identity:a,focus:{},allowed:true,call:(...args)=>outputs.push(args)};
  const pool=new Map([[1,p]]),mp={players:{at:n=>pool.get(n),exists:x=>pool.get(x.id)===x},events:{add:(name,fn)=>{if(!handlers.has(name))handlers.set(name,new Set());handlers.get(name).add(fn);},remove:(name,fn)=>handlers.get(name)?.delete(fn)}};
  const emit=async(name,...args)=>{for(const f of handlers.get(name)||[])await f(...args);};
  const garage=install(mp,{bay:{dimension:0,kiosk:{x:0,y:0,z:30},slot:{x:8,y:0,z:30},heading:90},getStore:async()=>({connection:{...c,query:async(...args)=>{const out=await c.query(...args);if(readHook&&args[0].includes('FROM regal_owned_vehicles v JOIN'))readHook();return out;}}}),getContext:p=>p.identity,getIdentity:p=>p.identity,now:()=>now,nativeLocationAccepted:location,locationNow:()=>now,prepare:async()=>{prepares++;await prepareOwnership(c);},createAdapter:()=>({spawn:()=>{creates++;return {};},destroy:()=>true,readOwnedLocation:()=>({position:nativePoint,dimension:0}),readOwnedStoppedLocation:()=>({position:nativePoint,dimension:0})})});
  const config={db:c,garage,getIdentity:p=>p.identity,getFocusLease:p=>p.focus,canUsePhone:p=>p.allowed,hasPresented:()=>false,now:()=>now,nativeReadAccepted:true};
  return {c,a,b,p,mine,other,garage,mp,pool,handlers,emit,config,outputs,counts:()=>({creates,prepares}),setReadHook:f=>readHook=f,setNativePoint:p=>nativePoint=p,tick:ms=>now+=ms};
}
test('real same-world installer registry is owner-scoped and never initializes on phone read',async t=>{
  const {p,a,b,mine,other,garage,mp,config,emit,counts,tick,outputs}=await fixture(t);
  assert.equal(await garage.readOwnedRegistryState(p,a,mine.id),null);assert.deepEqual(counts(),{creates:0,prepares:0});
  const h=host()(mp,config);t.after(()=>h.dispose());const opened=await h.open(p);let page=await h.openGarage(p,opened.handle);
  assert.equal(page.vehicles[0].registryState,'unknown');assert.deepEqual(counts(),{creates:0,prepares:0});
  await emit('regal:garage:spawn',p,'fixture',mine.id);assert.deepEqual(counts(),{creates:1,prepares:1});
  assert.equal(await garage.readOwnedRegistryState(p,a,mine.id),'active');
  assert.equal(await garage.readOwnedRegistryState(p,a,other.id),null);assert.equal(await garage.readOwnedRegistryState(p,b,mine.id),null);
  tick(1000);page=await h.refreshGarage(p,page.garage);assert.equal(page.vehicles[0].registryState,'active');assert.equal(page.vehicles[0].routeEnabled,false);
  assert.equal(outputs.length,1); // only existing garage spawn emits a response
  await emit('regal:garage:return',p,'fixture-return',mine.id);tick(1000);page=await h.refreshGarage(p,page.garage);assert.equal(page.vehicles[0].registryState,'stored');assert.equal(outputs.length,2);
});
test('native death/transition/quit, exact focus revocation and disposal leave old handles inert',async t=>{
  const {p,mp,config,handlers,emit,tick}=await fixture(t);
  assert.throws(()=>host()(mp,{...config,nativeReadAccepted:false}));
  const h=host()(mp,config);t.after(()=>h.dispose());assert.throws(()=>host()(mp,config));
  const initial=await h.open(p),lease=p.focus;assert.equal(initial.code,'opened');
  await emit('playerStartEnterVehicle',p);assert.deepEqual(await h.openGarage(p,initial.handle),{code:'denied'});
  assert.deepEqual(await h.open(p),{code:'denied'});await emit('playerEnterVehicle',p);tick(1000);
  p.focus={};const next=await h.open(p);assert.equal(next.code,'opened');assert.equal(h.invalidateFocus(p,lease),false);
  const page=await h.openGarage(p,next.handle);assert.equal(page.code,'garage');
  assert.equal(h.invalidateFocus(p,p.focus),true);assert.deepEqual(await h.refreshGarage(p,page.garage),{code:'denied'});
  assert.deepEqual(await h.open(p),{code:'denied'});p.focus={};tick(1000);const again=await h.open(p);assert.equal(again.code,'opened');
  await emit('playerDeath',p);assert.deepEqual(await h.open(p),{code:'denied'});await emit('playerSpawn',p);p.focus={};tick(1000);assert.equal((await h.open(p)).code,'opened');
  await emit('playerQuit',p);await emit('playerSpawn',p);assert.deepEqual(await h.open(p),{code:'denied'});
  h.dispose();assert.equal(handlers.get('playerQuit').size,1); // existing garage handler preserved
  assert.deepEqual(await h.open(p),{code:'denied'});
});
test('focus changes during SQL and recycled native ID cannot leak ownership snapshot',async t=>{
  const {c,p,mp,pool,config,tick}=await fixture(t);let block=false;
  const db={tx:c.tx,query:async(...args)=>{const out=await c.query(...args);if(block)p.focus={};return out;}};
  const h=host()(mp,{...config,db});t.after(()=>h.dispose());const opened=await h.open(p);block=true;
  assert.deepEqual(await h.openGarage(p,opened.handle),{code:'denied'});block=false;tick(1000);
  const again=await h.open(p);pool.set(1,{...p});assert.deepEqual(await h.openGarage(p,again.handle),{code:'denied'});
});

test('actual registry awaits ownership and denies replaced selected identity; exact focus revoke during projection',async t=>{
  const {p,a,b,mine,garage,mp,config,emit,setReadHook,tick}=await fixture(t);
  await emit('regal:garage:spawn',p,'fixture',mine.id);
  setReadHook(()=>{p.identity=b;});assert.equal(await garage.readOwnedRegistryState(p,a,mine.id),null);
  p.identity=a;setReadHook(null);
  const h=host()(mp,config);t.after(()=>h.dispose());const opened=await h.open(p),lease=p.focus;
  setReadHook(()=>{assert.equal(h.invalidateFocus(p,lease),true);});
  assert.deepEqual(await h.openGarage(p,opened.handle),{code:'denied'});
  setReadHook(null);assert.deepEqual(await h.open(p),{code:'denied'});
  p.focus={};tick(1000);const next=await h.open(p);assert.equal(next.code,'opened');
  assert.equal(h.invalidateFocus(p,lease),false);assert.equal((await h.openGarage(p,next.handle)).vehicles[0].registryState,'active');
});

test('closed native phone route uses exact current inspected owned row, accepted presentation/consent and actual installer location',async t=>{
 const {p,mine,mp,config,emit}=await fixture(t,{location:true});await emit('regal:garage:spawn',p,'fixture',mine.id);
 let presented=false,consent=false,calls=0,proof;
 const h=host()(mp,{...config,nativeWaypointAccepted:true,hasGaragePresented:(who,ticket,shown,identity,generation,lease)=>{assert.equal(who,p);assert.equal(identity,p.identity);assert.equal(lease,p.focus);proof=shown;return presented;},hasRouteConsent:()=>consent,placeWaypoint:async(who,attempt,point,guard)=>{assert.equal(who,p);assert.deepEqual(point,{position:{x:12.5,y:4,z:30},dimension:0});assert.equal(guard(),true);calls++;return {kind:'confirmed',attempt,x:point.position.x,y:point.position.y,dimension:point.dimension};}});t.after(()=>h.dispose());
 assert.equal(h.garageRouteEnabled,true);
 const opened=await h.open(p),page=await h.openGarage(p,opened.handle),row=page.vehicles[0].row;
 const detail=await h.inspectGarageRow(p,page.garage,page.snapshot,row);assert.ok(detail.routeInspection);assert.equal(detail.vehicle.routeEnabled,false);
 assert.deepEqual(await h.requestGarageRoute(p,page.garage,page.snapshot,mine.id,detail.routeInspection),{code:'invalid'});
 assert.deepEqual(await h.requestGarageRoute(p,page.garage,page.snapshot,row,{}),{code:'denied'});
 assert.deepEqual(await h.requestGarageRoute(p,page.garage,page.snapshot,row,detail.routeInspection),{code:'denied'});
 presented=true;consent=true;assert.deepEqual(await h.requestGarageRoute(p,page.garage,page.snapshot,row,detail.routeInspection),{code:'routed'});assert.equal(calls,1);
 assert.equal(proof.vehicle.model,'blista');assert.doesNotMatch(JSON.stringify(proof),/vehicleId|position/);
 assert.deepEqual(await h.requestGarageRoute(p,page.garage,page.snapshot,row,detail.routeInspection),{code:'denied'});assert.equal(calls,1);
});

test('trusted presenter routes only on exact current detail; positive ACK closes exact host, uncertain stays locked through read-only refresh and focus switch',async t=>{
 const {p,mine,mp,config,emit,tick,outputs}=await fixture(t,{location:true});await emit('regal:garage:spawn',p,'fixture',mine.id);
 let confirmed=false,calls=0;const h=host()(mp,{...config,nativeWaypointAccepted:true,hasGaragePresented:()=>true,hasRouteConsent:()=>true,placeWaypoint:async(who,a,q,guard)=>{calls++;assert.equal(guard(),true);return confirmed?{kind:'confirmed',attempt:a,x:q.position.x,y:q.position.y,dimension:q.dimension}:undefined;}});t.after(()=>h.dispose());
 const create=require('../packages/rp/phone/garage-presenter').createGaragePresenter;
 async function fresh(){const events=[],lease=p.focus;const v=create({host:h,player:p,current:()=>p.focus===lease,now:config.now,emit:(...e)=>events.push(e)});await v.start();const gen=events[0][1],state=()=>events.filter(e=>e[0]==='state').at(-1)[2],act=(n,...args)=>v.action(gen,state().seq,n,...args);await act('unlock');await act('garage');await act('inspect',0);return {v,events,gen,state,act};}
 let a=await fresh();assert.equal(a.state().kind,'detail');assert.equal(await a.act('requestCurrentGarageRoute'),false);
 assert.deepEqual(await a.v.requestCurrentGarageRoute(a.gen,a.state().seq,{}),{code:'denied'});
 assert.deepEqual(await a.v.requestCurrentGarageRoute(a.gen,a.state().seq),{code:'unknown'});assert.equal(a.state().kind,'routeUnknown');assert.equal(calls,1);assert.equal(a.events.some(e=>e[0]==='hide'),false);
 tick(1000);await a.act('refresh');await a.act('inspect',0);assert.equal(a.state().kind,'routeUnknown');assert.deepEqual(await a.v.requestCurrentGarageRoute(a.gen,a.state().seq),{code:'denied'});
 await a.act('close');p.focus={};tick(1000);a=await fresh();assert.equal(a.state().kind,'routeUnknown');assert.equal(calls,1);assert.equal(outputs.length,1);
 // A distinct accepted native player/host lifetime is tested separately;
 // an unknown waypoint is never cleared or retried on this same player.
});
test('actual confirmed waypoint closes only the live exact phone',async t=>{
 const {p,mine,mp,config,emit,tick}=await fixture(t,{location:true});await emit('regal:garage:spawn',p,'fixture',mine.id);
 const h=host()(mp,{...config,nativeWaypointAccepted:true,hasGaragePresented:()=>true,hasRouteConsent:()=>true,placeWaypoint:async(who,a,q,guard)=>({kind:'confirmed',attempt:a,x:q.position.x,y:q.position.y,dimension:q.dimension})});t.after(()=>h.dispose());
 const events=[],lease=p.focus,v=require('../packages/rp/phone/garage-presenter').createGaragePresenter({host:h,player:p,current:()=>p.focus===lease,now:config.now,emit:(...e)=>events.push(e)});await v.start();const g=events[0][1],state=()=>events.filter(e=>e[0]==='state').at(-1)[2],act=(n,...args)=>v.action(g,state().seq,n,...args);await act('unlock');await act('garage');await act('inspect',0);
 assert.deepEqual(await v.requestCurrentGarageRoute(g,state().seq),{code:'routed'});assert.equal(events.at(-1)[0],'hide');assert.deepEqual(await h.open(p),{code:'denied'});
});
test('late positive callback after exact focus revocation is unknown, no fresh retry; default gate unavailable',async t=>{
 const {p,mine,mp,config,emit,tick}=await fixture(t,{location:true});await emit('regal:garage:spawn',p,'fixture',mine.id);
 const disabled=host()(mp,config);assert.equal(disabled.garageRouteEnabled,false);disabled.dispose();
 assert.throws(()=>host()(mp,{...config,nativeWaypointAccepted:true}));
 let release,started;const gate=new Promise(r=>release=r),start=new Promise(r=>started=r);
 const h=host()(mp,{...config,nativeWaypointAccepted:true,hasGaragePresented:()=>true,hasRouteConsent:()=>true,placeWaypoint:async(who,a,q,guard)=>{assert.equal(guard(),true);started();await gate;assert.equal(guard(),false);return {kind:'confirmed',attempt:a,x:q.position.x,y:q.position.y,dimension:q.dimension};}});t.after(()=>h.dispose());
 const opened=await h.open(p),page=await h.openGarage(p,opened.handle),row=page.vehicles[0].row,d=await h.inspectGarageRow(p,page.garage,page.snapshot,row);
 const pending=h.requestGarageRoute(p,page.garage,page.snapshot,row,d.routeInspection);await start;assert.equal(h.invalidateFocus(p,p.focus),true);p.focus={};release();assert.deepEqual(await pending,{code:'unknown'});
 tick(1000);const next=await h.open(p),nextPage=await h.openGarage(p,next.handle),nextDetail=await h.inspectGarageRow(p,nextPage.garage,nextPage.snapshot,nextPage.vehicles[0].row);assert.equal(nextDetail.routeLocked,true);assert.equal('routeInspection' in nextDetail,false);
 h.dispose();p.focus={};tick(1000);
 const replacement=host()(mp,{...config,nativeWaypointAccepted:true,hasGaragePresented:()=>true,hasRouteConsent:()=>true,placeWaypoint:()=>{throw Error('must not dispatch');}});t.after(()=>replacement.dispose());
 const fresh=await replacement.open(p),freshPage=await replacement.openGarage(p,fresh.handle),freshDetail=await replacement.inspectGarageRow(p,freshPage.garage,freshPage.snapshot,freshPage.vehicles[0].row);
 assert.equal(freshDetail.routeLocked,true);assert.equal('routeInspection' in freshDetail,false);
});
