'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module'),{randomBytes}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const entry=path.join(__dirname,'../packages/rp/index.js'),load=createRequire(entry);

test('fresh authenticated appearance-created character publishes initial persisted hydration after late native spawn',async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  let hydrationQueries=0;
  const connection={
    query(sql,args){
      if(typeof sql==='string'&&sql.startsWith('SELECT COALESCE(h.thirst,100)'))hydrationQueries++;
      return pg.query(sql,args);
    },
    tx:fn=>pg.transaction(fn)
  };
  const {Store,migrate}=load('./characters/store');
  let storeReady;
  const database={store:()=>storeReady||(storeReady=migrate(connection).then(()=>new Store(connection)))};
  const events=new Map(),frames=[];
  let now=1000,tick,initialRead,readCalls=0,inventory;
  const player={
    id:1,rgscId:'404',health:100,armour:0,model:0,dimension:0,vehicle:null,position:{x:0,y:0,z:0},
    spawn(v){this.position=v;},outputChatBox(){},setHeadBlend(){},setClothes(){},setHairColor(){},setFaceFeature(){},
    call(event,args){frames.push([event,...args]);}
  };
  const mp={
    players:{length:1,at:id=>id===player.id?player:null,exists:p=>p===player},
    events:{add:(name,fn)=>events.set(name,[...(events.get(name)||[]),fn]),addCommand(){}},
    joaat:()=>123,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}}
  };
  const env={
    REGAL_QA_DATABASE_URL:'postgresql://fixture@127.0.0.1/regal_qa',REGAL_AUTH_ENABLED:'1',REGAL_SPAWN_SELECTION:'1',
    REGAL_APPEARANCE_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',REGAL_INVENTORY_MOVE_ENABLED:'1',
    REGAL_THIRST_ENABLED:'1',REGAL_BACKPACK_ENABLED:'1',REGAL_BACKPACK_VISUAL_ENABLED:'1'
  };
  // Only native observations, clock, local config and connection transport
  // are fixtures. Observe the actual inventory promise without replacing
  // its SQL/result; every account/appearance/store/boot path is real code.
  function resolve(key){
    if(key==='./characters/database')return {connect:()=>database};
    if(key==='fs')return {readFileSync:()=>JSON.stringify({bind:'127.0.0.1',port:22105,announce:false})};
    if(key==='./inventory'){
      const module=load(key);
      return {...module,install(...args){
        inventory=module.install(...args);
        return {...inventory,readThirst(...input){readCalls++;initialRead=inventory.readThirst(...input);return initialRead;}};
      }};
    }
    return load(key);
  }
  vm.runInNewContext(fs.readFileSync(entry,'utf8'),{
    mp,process:{env},console:{warn(){},error(){}},Date:{now:()=>now},
    setInterval:fn=>(tick=fn,1),clearInterval(){},require:resolve
  });
  async function emit(event,...args){
    now+=1000;
    await Promise.all((events.get(event)||[]).map(fn=>fn(player,...args)));
  }
  const received=(event,predicate)=>frames.some(([name,raw])=>name===event&&predicate(JSON.parse(raw)));
  const login='qa_'+randomBytes(6).toString('hex'),password=randomBytes(18).toString('hex');
  await emit('playerReady');
  await emit('regal:auth:submit','register',login,password);
  assert.ok(received('regal:auth:state',s=>s.status==='authenticated'));
  await emit('regal:characters:list');
  await emit('regal:characters:create','create','Test','Actor');
  assert.ok(received('regal:characters:state',s=>s.status==='draft'));
  await emit('regal:characters:finish','create',JSON.stringify(load('./appearance/catalog').defaults));
  const characters=(await connection.query('SELECT id::text,owner_id FROM regal_characters')).rows;
  assert.equal(characters.length,1);
  const row=characters[0];
  assert.ok(/^account:[1-9][0-9]*$/.test(row.owner_id));
  assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_appearance_v1')).rows[0].n,1);
  await emit('regal:characters:select','select',row.id,'airport');
  assert.ok(received('regal:characters:state',s=>s.status==='selected'));
  assert.equal(readCalls,0);
  // Native playerSpawn can arrive after showIdentity and before the first
  // 500ms HUD sample. There is no initialized living minute to delay.
  await emit('playerSpawn');
  now+=500;tick();
  assert.equal(readCalls,1,'late spawn must not postpone the first owned hydration read');
  assert.deepEqual(await initialRead,{thirst:100,revision:'0'});
  await Promise.resolve();
  assert.ok(received('regal:hud:identity',s=>s.thirst===100));
  assert.equal(hydrationQueries,1);
  assert.deepEqual((await connection.query('SELECT version FROM regal_migrations WHERE version IN (40,41,42,43,44) ORDER BY version')).rows.map(r=>r.version),[40,41,42,43,44]);
  assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_character_hydration')).rows[0].n,0);
  assert.equal((await connection.query('SELECT count(*)::int AS n FROM regal_inventory_slots')).rows[0].n,0);
  assert.equal(await inventory.readThirst('foreign-owner',row.id),null);
  await emit('playerQuit');
});
