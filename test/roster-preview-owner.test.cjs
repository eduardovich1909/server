'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRosterPreviewOwner}=require('../client_packages/regal/roster-preview-owner');
const {validate}=require('../packages/rp/appearance/catalog');
const look={face:'01',hair:'02',tone:'03',kit:'02'};
function fixture(){
 const lease=Object.freeze({}),scene=Object.freeze({modelHash:123}),choice=Object.freeze({characterId:'12',requestId:'one'});
 let context={lease,scene,choice,focused:true},ped=null,camera=null;
 const calls=[],state=new Map(),native={
  verifyScene:(l,s)=>l===lease&&s===scene,
  pedState:p=>state.get(p)||'absent',cameraState:c=>state.get(c)||'absent',
  createPed:(l,s)=>{assert.equal(l,lease);assert.equal(s,scene);assert.equal(ped,null);calls.push('ped');ped={};state.set(ped,'owned');return ped;},
  paint:(p,v)=>{assert.equal(p,ped);assert.deepEqual(v,look);calls.push('paint');return true;},
  createCamera:(l,s,p)=>{assert.equal(l,lease);assert.equal(s,scene);assert.equal(p,ped);assert.equal(camera,null);calls.push('camera');camera={};state.set(camera,'owned');return camera;},
  activate:(c,p)=>{assert.equal(c,camera);assert.equal(p,ped);calls.push('activate');return true;},
  rendering:c=>c===camera&&state.get(c)==='owned',
  reveal:(p,c)=>{assert.equal(p,ped);assert.equal(c,camera);calls.push('reveal');return true;},
  zoom:(c,p,v)=>{assert.equal(c,camera);assert.equal(p,ped);calls.push(['zoom',v]);return true;},
  hide:p=>{calls.push('hide');return true;},
  releaseCamera:c=>{assert.equal(c,camera);calls.push('release-camera');state.delete(c);camera=null;return true;},
  releasePed:p=>{assert.equal(p,ped);calls.push('release-ped');state.delete(p);ped=null;return true;}
 };
 const ctl=createRosterPreviewOwner({getContext:()=>context,native,validateLook:validate,synchronousRevocation:true});
 const frame=(c=choice)=>({status:'ready',characterId:c.characterId,requestId:c.requestId,rev:1,look});
 return {native,ctl,lease,scene,choice,frame,calls,state,get ped(){return ped;},get camera(){return camera;},get context(){return context;},setContext:v=>context=v,accept:(r=frame(),c=choice)=>ctl.accept(lease,c,r)};
}
test('only explicit accepted saved look creates one hidden local ped and exact camera, zoom requires current owned pair',()=>{
 const f=fixture();assert.equal(f.ctl.zoom(45),false);assert.equal(f.accept(),true);
 assert.deepEqual(f.calls,['ped','paint','camera','activate','reveal']);assert.equal(f.ctl.zoom(70),true);assert.deepEqual(f.calls.at(-1),['zoom',70]);
 assert.equal(f.accept(),false);assert.equal(f.ctl.zoom(101),false);
 f.ctl.close();assert.deepEqual(f.calls.slice(-3),['hide','release-camera','release-ped']);assert.equal(f.ctl.isIdle(),true);
 assert.equal(f.accept(),false);
});
test('unaccepted scene, wrong correlation, malformed look, unknown/zero revision never creates native resources',()=>{
 for(const patch of [{rev:0},{look:{...look,kit:'fake'}},{requestId:'old'},{characterId:'99'},{status:'unavailable'},{extra:'private'}]){
  const f=fixture();assert.equal(f.accept({...f.frame(),...patch}),false);assert.deepEqual(f.calls,[]);
 }
 const f=fixture();f.native.verifyScene=()=>false;assert.equal(f.accept(),false);assert.deepEqual(f.calls,[]);
});
test('new explicit card same scene closes old resources; stale old result cannot close or replace newer preview',()=>{
 const f=fixture();assert.equal(f.accept(),true);const next=Object.freeze({characterId:'13',requestId:'two'});
 f.setContext({...f.context,choice:next});f.ctl.pulse();assert.equal(f.ctl.isIdle(),true);
 assert.equal(f.accept(f.frame(next),next),true);const ped=f.ped,camera=f.camera;
 assert.equal(f.accept(),false);assert.equal(f.ped,ped);assert.equal(f.camera,camera);assert.equal(f.ctl.zoom(30),true);
});
test('foreign or unknown native ownership never destroys foreign resource or creates another',()=>{
 const f=fixture();assert.equal(f.accept(),true);f.state.set(f.camera,'foreign');f.ctl.pulse();
 assert.equal(f.calls.includes('release-camera'),false);assert.equal(f.ctl.isIdle(),false);
 const next=Object.freeze({characterId:'13',requestId:'two'});f.setContext({...f.context,choice:next});assert.equal(f.accept(f.frame(next),next),false);
 assert.equal(f.calls.filter(x=>x==='camera').length,1);
});
test('context loss or reentrant close during native paint never reveals, zooms or creates late camera',()=>{
 for(const loss of [f=>f.setContext({...f.context,focused:false}),f=>f.ctl.close()]){
  const f=fixture(),paint=f.native.paint;f.native.paint=(...a)=>{const ok=paint(...a);loss(f);return ok;};
  assert.equal(f.accept(),false);assert.equal(f.calls.includes('camera'),false);assert.equal(f.calls.includes('reveal'),false);assert.equal(f.ctl.zoom(50),false);assert.equal(f.ctl.isIdle(),true);
 }
});
test('unknown create result quarantines owner; no automatic replacement',()=>{
 const f=fixture();f.native.createPed=()=>{f.calls.push('uncertain');throw Error('native unknown');};
 assert.equal(f.accept(),false);assert.equal(f.ctl.isIdle(),false);
 const next=Object.freeze({characterId:'13',requestId:'two'});f.setContext({...f.context,choice:next});assert.equal(f.accept(f.frame(next),next),false);assert.deepEqual(f.calls,['uncertain']);
});
test('stale frame with newer choice argument cannot consume the new matching intent or hide its active preview',()=>{
 const f=fixture();assert.equal(f.accept(),true);const next=Object.freeze({characterId:'13',requestId:'two'});
 f.setContext({...f.context,choice:next});
 assert.equal(f.accept(f.frame(),next),false);
 assert.equal(f.accept(f.frame(next),next),true);
 const p=f.ped;assert.equal(f.accept(f.frame(),next),false);assert.equal(f.ped,p);assert.equal(f.ctl.zoom(40),true);
});
test('explicit close retires the old lease, not merely the old card token',()=>{
 const f=fixture();assert.equal(f.accept(),true);f.ctl.close();
 const next=Object.freeze({characterId:'13',requestId:'two'});f.setContext({...f.context,choice:next});
 assert.equal(f.accept(f.frame(next),next),false);assert.equal(f.calls.filter(x=>x==='ped').length,1);
});
test('ownership uncertainty keeps bounded cleanup and quarantines without duplicate native objects',()=>{
 const f=fixture();assert.equal(f.accept(),true);
 f.native.releaseCamera=c=>{assert.equal(c,f.camera);f.calls.push('uncertain-release');return false;};
 f.ctl.close();for(let i=0;i<10;i++)f.ctl.pulse();
 assert.equal(f.calls.filter(x=>x==='uncertain-release').length,3);assert.equal(f.ctl.isIdle(),false);assert.equal(f.ctl.zoom(50),false);
});
test('native camera ownership missing after activation never reveals and foreign camera is left alone',()=>{
 const f=fixture();f.native.activate=c=>{f.state.set(c,'foreign');return true;};
 assert.equal(f.accept(),false);assert.equal(f.calls.includes('reveal'),false);assert.equal(f.calls.includes('release-camera'),false);assert.equal(f.ctl.isIdle(),false);
});
test('matching unavailable response closes existing resources; no stale visual action follows',()=>{
 const f=fixture();assert.equal(f.accept(),true);assert.equal(f.accept({status:'unavailable',characterId:'12',requestId:'one'}),false);
 assert.equal(f.ctl.isIdle(),true);assert.equal(f.ctl.zoom(40),false);
});
test('focus loss retires the lease; reconnection requires a genuinely new trusted lease',()=>{
 const f=fixture();assert.equal(f.accept(),true);f.setContext({...f.context,focused:false});f.ctl.pulse();assert.equal(f.ctl.isIdle(),true);
 const next=Object.freeze({characterId:'13',requestId:'two'});f.setContext({...f.context,focused:true,choice:next});assert.equal(f.accept(f.frame(next),next),false);
});
test('rendering callback that loses exact camera or ped ownership cannot issue reveal',()=>{
 for(const kind of ['camera','ped']){
  const f=fixture(),render=f.native.rendering;
  f.native.rendering=c=>{const was=render(c);f.state.set(f[kind],'foreign');return was;};
  assert.equal(f.accept(),false);assert.equal(f.calls.includes('reveal'),false);
  assert.equal(f.calls.includes('release-'+kind),false);assert.equal(f.ctl.isIdle(),false);
 }
});
test('rendering callback that loses exact camera or ped ownership cannot issue zoom',()=>{
 for(const kind of ['camera','ped']){
  const f=fixture();assert.equal(f.accept(),true);const render=f.native.rendering;
  f.native.rendering=c=>{const was=render(c);f.state.set(f[kind],'foreign');return was;};
  assert.equal(f.ctl.zoom(70),false);assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='zoom'),false);
  assert.equal(f.calls.includes('release-'+kind),false);assert.equal(f.ctl.isIdle(),false);
 }
});
test('scene revalidation after rendering may lose ownership; no reveal before final pair proof',()=>{
 const f=fixture(),verify=f.native.verifyScene,render=f.native.rendering;let rendered=false;
 f.native.rendering=c=>{rendered=true;return render(c);};
 f.native.verifyScene=(...a)=>{if(rendered)f.state.set(f.camera,'foreign');return verify(...a);};
 assert.equal(f.accept(),false);assert.equal(f.calls.includes('reveal'),false);assert.equal(f.calls.includes('release-camera'),false);
});
test('synchronous lease revocation inside final ownership observation suppresses native action',()=>{
 const f=fixture(),cameraState=f.native.cameraState,render=f.native.rendering;let rendered=false;
 f.native.rendering=c=>{rendered=true;return render(c);};
 f.native.cameraState=c=>{const s=cameraState(c);if(rendered){rendered=false;f.ctl.close();}return s;};
 assert.equal(f.accept(),false);assert.equal(f.calls.includes('reveal'),false);assert.equal(f.ctl.isIdle(),true);
});
