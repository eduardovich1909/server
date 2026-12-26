'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const test=require('node:test');
const entry=fs.readFileSync(path.join(__dirname,'../packages/rp/index.js'),'utf8');
function launch(env,config) {
  const commands=new Map(),event=new Map(),chat=[],transport=[];
  const player={id:5,rgscId:'70101',spawn(){},outputChatBox:s=>chat.push(s),call:(name,args)=>transport.push([name,args])};
  let time=0;
  const store={select:async(owner,id)=>({id,firstName:'Анна',lastName:'Север'})};
  const mocks={
    ...(config?{fs:{readFileSync:()=>JSON.stringify(config)},path}:{}),
    './characters/database':{connect:()=>({store:async()=>store})},
    './accounts/store':{loader:()=>({})},
    './accounts/session':{installAuth:(mp,accounts,verified)=>({ready:verified,owner:()=>'account:1'})}
  };
  const mp={events:{
    add(k,f){event.set(k,[...(event.get(k)||[]),f]);},
    addCommand(k,f){assert.equal(commands.has(k),false,'one command handler per command');commands.set(k,f);}
  },joaat:()=>1,Vector3:class {}};
  vm.runInNewContext(entry,{mp,console,process:{env},Date:{now:()=>time},
    require:k=>mocks[k]??require('../packages/rp/'+k)});
  return {commands,chat,transport,event,tick(ms){time+=ms;},
    command:k=>commands.get(k)(player),
    emit:async(k,...args)=>Promise.all((event.get(k)||[]).map(f=>f(player,...args)))};
}
test('legacy character mode explains unavailable commands with no account, inventory or reward enabled',async()=>{
  const a=launch({REGAL_TEST_DATABASE_URL:'never-print-this-value'});
  await a.emit('playerReady');
  await a.command('help');
  const help=a.chat.join('\n');
  assert.match(help,/аэропорт.+площадь Легиона/i);
  assert.match(help,/Инвентарь.+входом по паролю/i);
  assert.match(help,/Пункт прибытия: выключен/i);
  assert.match(help,/Курьер: выключен/i);
  assert.doesNotMatch(help,/never-print-this-value|REGAL_/);
  a.chat.length=0;
  assert.equal(a.commands.has('inv'),false);assert.equal(a.commands.has('style'),false);
  await a.emit('regal:inventory:requestOpen');await a.emit('regal:inventory:requestOpen');
  assert.equal(a.chat.length,1);
  assert.match(a.chat[0],/входом по паролю/i);
  a.tick(1100);await a.emit('regal:inventory:requestOpen');
  assert.equal(a.chat.length,2);
  assert.equal(a.transport.some(([k])=>k==='regal:inventory:open'||k==='regal:style:open'),false);
});
test('selecting a character unlocks guidance and real inventory only when configured',async()=>{
  const a=launch({REGAL_TEST_DATABASE_URL:'fixture',REGAL_AUTH_ENABLED:'1',REGAL_INVENTORY_ENABLED:'1',
    REGAL_WELCOME_SUPPLY_ENABLED:'1',REGAL_SPAWN_SELECTION:'0'});
  await a.emit('playerReady');
  await a.emit('regal:inventory:requestOpen');
  assert.match(a.chat.at(-1),/Сначала выберите персонажа/i);
  assert.equal(a.transport.some(([k])=>k==='regal:inventory:open'),false);
  await a.emit('regal:characters:select','char','5');
  await a.command('help');
  const help=a.chat.join('\n');
  assert.match(help,/Инвентарь: клавиша I/i);
  assert.match(help,/Пункт прибытия: выключен/i);
  assert.equal(a.event.has('regal:welcome:claim'),false);
  assert.equal(a.transport.some(([k])=>k==='regal:welcome:point'),false);
  await a.emit('regal:inventory:requestOpen');
  assert.ok(a.transport.some(([k])=>k==='regal:inventory:open'));
  assert.equal(a.commands.has('style'),false);assert.equal(a.commands.has('inv'),false);
});
test('appearance editor is creation only; legacy command and save remotes absent',async()=>{
  const a=launch({REGAL_TEST_DATABASE_URL:'fixture',REGAL_AUTH_ENABLED:'1',REGAL_APPEARANCE_ENABLED:'1'});
  await a.emit('playerReady');
  assert.equal(a.commands.has('style'),false);assert.equal(a.event.has('regal:style:save'),false);await a.command('help');assert.match(a.chat.join('\n'),/Редактор внешности: при создании персонажа/);
  assert.equal(a.transport.some(([k])=>k==='regal:style:open'),false);
});

test('courier help reflects effective adapter state, not just requested flag',async()=>{
  const env={REGAL_TEST_DATABASE_URL:'postgresql://regal_fixture@127.0.0.1:35432/regal_test',REGAL_AUTH_ENABLED:'1',REGAL_COURIER_ENABLED:'1'};
  const a=launch(env,{bind:'127.0.0.1',announce:false});
  await a.emit('playerReady');await a.command('help');
  assert.match(a.chat.join('\n'),/Курьер: сначала выберите персонажа/i);
  await a.emit('regal:characters:select','char','5');a.tick(1100);await a.command('help');
  assert.match(a.chat.at(-1),/Курьер:.+клавиша E.+маршрут/i);
  assert.ok(a.transport.some(([k])=>k==='regal:courier:available'));
  const b=launch({...env,REGAL_COURIER_ROUTE:'invalid'},{bind:'127.0.0.1',announce:false});
  await b.command('help');assert.match(b.chat.at(-1),/Курьер: недоступен/i);
  assert.doesNotMatch(b.chat.join('\n'),/postgresql|REGAL_|invalid/);
});
