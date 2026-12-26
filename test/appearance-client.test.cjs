'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
function fixture(visible=false){
 const h={},remote=[],browsers=[],cursor={visible,show(a){this.visible=a}};
 const mp={events:{add:(k,f)=>h[k]=f,callRemote:(...v)=>remote.push(v)},gui:{cursor,chat:{push(){}}},browsers:{new(){const b={calls:[],call(...v){this.calls.push(v)},destroy(){this.destroyed=true}};browsers.push(b);return b}}};
 const root='../client_packages/regal/';
 const controller=require(root+'appearance-client')(mp,require(root+'atelier-camera'),require(root+'atelier-preview'));
 return {h,remote,browsers,cursor,controller};
}
test('creation-only modal does not steal another cursor and waits for CEF readiness',()=>{
 const a=fixture(true);assert.equal(a.h['regal:style:open'],undefined);a.controller.openCreation({draftId:'draft',rev:0});assert.equal(a.browsers.length,0);assert.equal(a.cursor.visible,true);
 const b=fixture();b.controller.openCreation({draftId:'draft',rev:0});const page=b.browsers[0];assert.equal(b.cursor.visible,true);assert.equal(page.calls.length,0);
 b.h['regal:styleUI:ready']();assert.deepEqual(page.calls,[['regal:styleUI:state','{"rev":0,"mode":"creation"}']]);
 b.h['regal:styleUI:save'](0,'{}');assert.deepEqual(b.remote,[['regal:characters:finish','draft','{}']]);
 b.h['regal:creation:close']();assert.equal(page.destroyed,true);assert.equal(b.cursor.visible,false);
});
test('failed loading releases only owned cursor and cancels editor on server',()=>{
 const b=fixture();b.controller.openCreation({draftId:'draft',rev:0});b.h.browserLoadingFailed(b.browsers[0]);
 assert.equal(b.cursor.visible,false);assert.deepEqual(b.remote,[['regal:characters:cancelDraft','draft']]);
});

function nativeStyle({gameplay=true,ownership=true,foreignOnClose=false,failCamera=false}={}){
 const handlers={},pages=[],events=[],cursor={visible:false,show(v){this.visible=v;}},focus=[];
 let rendering=0;
 const cam={handle:7,setCoord(){},pointAtCoord(){},setActive(v){events.push(['active',v]);},destroy(){events.push(['destroyCam']);}};
 const clone={handle:31,position:{x:3,y:2,z:3},getHeading:()=>15,freezePosition(){},destroy(){events.push(['destroyPed']);}};
 const mp={events:{add:(k,f)=>handlers[k]=f,callRemote:(...v)=>events.push(['remote',...v])},gui:{cursor,chat:{push(){}}},browsers:{new(){const b={calls:[],call(...v){this.calls.push(v);},destroy(){this.destroyed=true;}};pages.push(b);return b;}},
  players:{local:{position:{x:1,y:2,z:3},getHeading:()=>15,dimension:0}},Vector3:class{},cameras:{new(){events.push(['createCam']);if(failCamera)throw Error('internal native details');return cam;}},
  peds:{new(){events.push(['createPed']);return clone;}},game:{joaat:()=>1,cam:{isGameplayRendering:()=>gameplay,...(ownership?{isRendering:h=>rendering===h}:{}),renderScriptCams(v){events.push(['render',v]);rendering=v?cam.handle:0;}},
    ped:Object.fromEntries(['setHeadBlendData','setFaceFeature','setComponentVariation','setHairColor'].map(k=>[k,()=>{}]))}};
 const root='../client_packages/regal/';const controller=require(root+'appearance-client')(mp,require(root+'atelier-camera'),require(root+'atelier-preview'),(...a)=>focus.push(a));
 const {renderCatalog}=require('../packages/rp/appearance/catalog'),raw=JSON.stringify({rev:0,look:{face:'01',hair:'01',tone:'01',kit:'01'},render:renderCatalog()});
 function open(){controller.openCreation({...JSON.parse(raw),draftId:'draft'});handlers['regal:styleUI:ready']();}
 function close(){if(foreignOnClose)rendering=999;handlers['regal:styleUI:cancel']();}
 return {open,close,pages,events,focus,cursor,view:()=>JSON.parse(pages[0].calls.filter(x=>x[0]==='regal:styleUI:view').at(-1)[1]),rendering:()=>rendering};
}
test('actual style entry uses documented exact-handle isRendering fallback if getRendering is absent; never clears another camera',()=>{
 for(const foreignOnClose of [false,true]){
  const f=nativeStyle({foreignOnClose});f.open();assert.deepEqual(f.view(),{camera:true,preview:true});assert.ok(f.events.some(x=>x[0]==='createPed'));
  f.close();assert.equal(f.cursor.visible,false);assert.deepEqual(f.focus,[['appearance',true],['appearance',false]]);
  assert.equal(f.events.some(x=>x[0]==='render'&&x[1]===false),!foreignOnClose);
  assert.equal(f.rendering(),foreignOnClose?999:0);assert.equal(f.events.filter(x=>x[0]==='destroyCam').length,1);assert.equal(f.events.filter(x=>x[0]==='destroyPed').length,1);
 }
});
test('actual style entry emits specific sanitized camera failure reason and never creates clone if ownership or gameplay gate unavailable',()=>{
 for(const [options,reason] of [[{ownership:false},'camera-api'],[{gameplay:false},'camera-busy'],[{failCamera:true},'camera-create']]){
  const f=nativeStyle(options);f.open();assert.deepEqual(f.view(),{camera:false,preview:false,reason});
  assert.equal(f.events.some(x=>x[0]==='createPed'),false);assert.equal(f.events.some(x=>x[0]==='render'),false);f.close();assert.equal(f.cursor.visible,false);assert.deepEqual(f.focus,[['appearance',true],['appearance',false]]);
 }
});
