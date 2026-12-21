'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const test=require('node:test');
const { PGlite }=require('@electric-sql/pglite');
const { Store,migrate }=require('../packages/rp/characters/store');
const source=(p)=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('new account drafts appearance before persistence and chooses a spawn after the new character is saved',async t=>{
  const db=new PGlite(); t.after(()=>db.close());
  const connection={query:(s,a)=>db.query(s,a),tx:f=>db.transaction(f)};
  await migrate(connection);
  const store=new Store(connection);
  const server=new Map(),client=new Map(),commands=new Map(),waiting=[],views=[],spawns=[],keys=new Map();
  const on=(map,k,f)=>map.set(k,[...(map.get(k)||[]),f]);
  const emit=(map,k,...a)=>(map.get(k)||[]).map(f=>f(...a));
  let cursor=false;
  const clothes=new Map();
  const player={id:4,rgscId:'70101',spawn:p=>spawns.push(p),outputChatBox(){},call:(k,a)=>emit(client,k,...a),
    getClothes:n=>clothes.get(n)||{drawable:0,texture:0,palette:0},
    setClothes:(n,drawable,texture,palette)=>clothes.set(n,{drawable,texture,palette})};
  const serverMp={events:{add:(k,f)=>on(server,k,f),addCommand:(k,f)=>commands.set(k,f)},joaat:()=>1,Vector3:class{
    constructor(x,y,z){Object.assign(this,{x,y,z});}
  }};
  const fromServer=k=>k==='./characters/database'?{connect:()=>({store:async()=>store})}:require('../packages/rp/'+k);
  vm.runInNewContext(source('packages/rp/index.js'),{mp:serverMp,require:fromServer,console,process:{env:{
    REGAL_TEST_DATABASE_URL:'loopback-fixture',REGAL_AUTH_ENABLED:'1',REGAL_SPAWN_SELECTION:'1',
    REGAL_APPEARANCE_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1'
  }}});
  const mp={keys:{bind:(k,down,f)=>keys.set(k,f)},players:{local:{isTypingInTextChat:false}},
    game:{ui:{isPauseMenuActive:()=>false}},events:{
    add:(k,f)=>on(client,k,f),
    callRemote:(k,...a)=>waiting.push(...emit(server,k,player,...a))
  },browsers:{new(url){
    const b={url,calls:[],destroyed:false,call(k,raw){this.calls.push([k,JSON.parse(raw)]);},destroy(){this.destroyed=true;}};
    views.push(b);return b;
  }},gui:{cursor:{get visible(){return cursor;},show(_,v){cursor=v;}},chat:{push(){}}}};
  vm.runInNewContext(source('client_packages/index.js'),{mp,console,setTimeout:()=>1,clearTimeout(){}});
  const flush=async()=>{while(waiting.length)await waiting.shift();};
  const action=async(k,...a)=>{emit(client,k,...a);await flush();};
  await emit(server,'playerReady',player)[0]; await action('playerReady');
  assert.match(views.at(-1).url,/auth\/index/);
  emit(server,'regal:characters:select',player,'pre','1','legion');
  assert.equal(spawns.length,0);
  await action('regal:authUi:ready');
  await action('regal:authUi:submit','register','trial_regal','Fixture only password 1');
  assert.equal(views[0].destroyed,true);
  assert.match(views.at(-1).url,/characters\/index/);
  assert.equal(cursor,true);
  await action('regal:ui:ready');
  assert.deepEqual(views.at(-1).calls.at(-1)[1].spawnPoints.map(x=>x.id),['airport','legion']);
  assert.equal(views.at(-1).calls.at(-1)[1].creationEnabled,true);
  await action('regal:ui:create','new-regal','Ирина','Восток');
  const studio=views.at(-1);
  assert.match(studio.url,/appearance\/index/);
  assert.equal(views[1].destroyed,true);
  assert.equal(spawns.length,0);
  assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_characters')).rows[0].n,0);
  await action('regal:styleUI:ready');
  const draft=studio.calls.find(([key])=>key==='regal:styleUI:state')[1];
  assert.equal(draft.mode,'creation');
  await action('regal:styleUI:save',0,JSON.stringify({...draft.look,hair:'02',kit:'02'}));
  assert.equal(studio.destroyed,true);
  const updatedRoster=views.at(-1);
  assert.match(updatedRoster.url,/characters\/index/);
  await action('regal:ui:ready');
  const list=updatedRoster.calls.at(-1)[1],row=list.characters[0];
  assert.equal(list.recommendedCharacterId,row.id);
  const image=await connection.query('SELECT hair,kit FROM regal_appearance_v1 WHERE character_id=$1',[row.id]);
  assert.deepEqual(image.rows,[{hair:'02',kit:'02'}]);
  assert.equal(spawns.length,0);
  await action('regal:ui:select','spawn-regal',row.id,'legion');
  assert.deepEqual([spawns[0].x,spawns[0].y],[195.17,-933.82]);
  assert.equal(updatedRoster.destroyed,true);
  assert.equal(cursor,false);
  const hud=views.at(-1);assert.match(hud.url,/hud\/index/);
  await action('browserDomReady',hud);
  assert.deepEqual(hud.calls.find(([key])=>key==='regal:hud:draw')?.[1],{v:1,sessionId:4,name:'Ирина Восток'});
  assert.deepEqual(hud.calls.find(([key])=>key==='regal:hud:context')?.[1],{paused:false});
  await action('render'); // Client releases the character modal lock on the next frame.
  keys.get(0x49)();await flush();
  assert.match(views.at(-1).url,/inventory\/index/);
  const inventoryBrowser=views.at(-1);
  player.health=100;
  const invState=()=>inventoryBrowser.calls.filter(([k])=>k==='regal:inventoryUI:state').at(-1)?.[1];
  await action('regal:inventoryUI:ready');
  assert.equal(invState().backpack.equipped,false);
  await action('regal:inventoryUI:claimBag');
  const bagSlot=invState().items.find(item=>item.item==='field_backpack').slot;
  await action('regal:inventoryUI:wear',invState().version,bagSlot);
  assert.equal(invState().backpack.equipped,true);
  assert.deepEqual(clothes.get(5),{drawable:53,texture:9,palette:0});
  clothes.delete(5);emit(server,'playerSpawn',player);
  for(let i=0;i<60&&!clothes.has(5);i++)await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(clothes.get(5),{drawable:53,texture:9,palette:0});
  await action('regal:inventoryUI:stow',invState().version,bagSlot);
  assert.equal(invState().backpack.equipped,false);
  assert.deepEqual(clothes.get(5),{drawable:0,texture:0,palette:0});
  const appearance=commands.get('style');
  // Arrival may still be loading the saved appearance; wait for its isolated SQL read.
  for(let i=0;i<100 && !views.some(v=>v!==studio&&/appearance\/index/.test(v.url));i++){
    if(i===0) {
      // Inventory owns the cursor; appearance must not create another modal over it.
      await appearance(player);
      assert.equal(views.some(v=>v!==studio&&/appearance\/index/.test(v.url)),false);
      const inventory=views.find(v=>/inventory\/index/.test(v.url));
      await action('browserLoadingFailed',inventory);
    } else await appearance(player);
    if(!views.some(v=>v!==studio&&/appearance\/index/.test(v.url))) await new Promise(r=>setTimeout(r,25));
  }
  assert.ok(views.some(v=>v!==studio&&/appearance\/index/.test(v.url)));
});
