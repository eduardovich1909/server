'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const test=require('node:test');
const assert=require('node:assert/strict');
function fixture() {
  const events=new Map(),out=[],pages=[];
  let cursor=false;
  const mp={events:{add(k,f){events.set(k,[...(events.get(k)||[]),f]);},callRemote:(...v)=>out.push(v)},
    browsers:{new(url){const p={url,frames:[],destroyed:false,destroy(){this.destroyed=true;},call(name,raw){this.frames.push([name,JSON.parse(raw)]);}};pages.push(p);return p;}},
    gui:{cursor:{get visible(){return cursor;},show(_,v){cursor=v;}},chat:{push(){}}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../client_packages/index.js'),'utf8'),{mp,setTimeout:()=>1,clearTimeout(){}});
  return {pages,out,visible:()=>cursor,emit:(k,...args)=>{for(const f of events.get(k)||[])f(...args);}};
}
const draft={status:'draft',requestId:'new-1',draftId:'new-1',rev:0,look:{face:'01',hair:'01',tone:'01',kit:'01'},options:{}};
test('name request hands off to the real atelier, finish waits for success, then focuses the owned new slot',()=>{
  const a=fixture(),run=a.emit;
  run('regal:characters:open');run('regal:ui:ready');
  run('regal:ui:create','new-1','Анна','Север');
  run('regal:characters:state',JSON.stringify({...draft,requestId:'wrong'}));
  assert.equal(a.pages.length,1);
  run('regal:characters:state',JSON.stringify(draft));
  assert.equal(a.pages[0].destroyed,true);
  assert.match(a.pages[1].url,/appearance\/index/);assert.equal(a.visible(),true);
  run('regal:styleUI:ready');
  assert.equal(a.pages[1].frames[0][1].mode,'creation');
  run('regal:styleUI:save',0,'{"face":"01"}');
  assert.deepEqual(a.out.at(-1),['regal:characters:finish','new-1','{"face":"01"}']);
  assert.equal(a.pages[1].destroyed,false);
  run('regal:creation:close');run('regal:characters:open','24');run('regal:ui:ready');
  const character={id:'24',slot:1,firstName:'Анна',lastName:'Север'};
  run('regal:characters:state',JSON.stringify({status:'ready',characters:[character],creationEnabled:true}));
  assert.equal(a.pages[1].destroyed,true);
  assert.equal(a.pages[2].frames[0][1].recommendedCharacterId,'24');
  assert.ok(a.out.every(([k])=>k!=='regal:characters:select'));
});
test('escape cancels only the current appearance draft and old standalone editor no longer opens',()=>{
  const a=fixture(),run=a.emit;
  run('regal:characters:open');run('regal:ui:ready');
  run('regal:ui:create','new-1','Анна','Север');run('regal:characters:state',JSON.stringify(draft));
  run('regal:styleUI:ready');run('regal:styleUI:cancel');
  assert.deepEqual(a.out.at(-1),['regal:characters:cancelDraft','new-1']);
  assert.equal(a.pages[1].destroyed,true);
  const pages=a.pages.length,remotes=a.out.length;run('regal:style:open',JSON.stringify({rev:2,look:draft.look}));run('regal:styleUI:ready');
  run('regal:styleUI:save',2,'{"face":"01"}');
  assert.equal(a.pages.length,pages);assert.equal(a.out.length,remotes);
});
