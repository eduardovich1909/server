'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict'),test=require('node:test');
const src=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');

test('client samples its own street and only a verified driver vehicle with km/h and native states',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  const car={handle:11,model:22,getClass:()=>6,getPedInSeat:()=>33,getSpeed:()=>20.2,gear:3,rpm:.713,
    getIsEngineRunning:()=>true,getDoorLockStatus:()=>2,getLightsState:()=>({lightsOn:1,highbeamsOn:1})};
  const local={handle:33,vehicle:car,position:{x:1,y:2,z:3}};
  let addressCalls=0, zone='STRAW';
  const mp={players:{local},game:{vehicle:{getVehicleModelNumberOfSeats:()=>2},
    pathfind:{getStreetNameAtCoord:()=>{addressCalls++;return {streetName:71};}},
    zone:{getNameOfZone:()=>zone},gxt:{get:()=> 'Строберри'},
    ui:{getStreetNameFromHashKey:()=> 'Дэвис-авеню',isPauseMenuActive:()=>false}}};
  let t=1000;const sample=make(mp,()=>t);
  assert.deepEqual(sample(),{vehicle:{speed:73,gear:3,rpm:71,engine:true,locked:true,lights:'high'},street:'Дэвис-авеню',district:'Строберри',paused:false});
  t+=100;car.getPedInSeat=()=>133;assert.equal(sample().vehicle,undefined);assert.equal(addressCalls,1);
  t+=1000;local.position=null;assert.equal(sample().street,undefined);
  mp.game.ui.isPauseMenuActive=()=>true;assert.equal(sample().paused,true);
});
test('unknown states are absent and planner never queries driver seat for an unsupported or unseatable model',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  let queried=0;const car={handle:4,model:7,getClass:()=>11,getPedInSeat:()=>{queried++;return 8;},getSpeed:()=>0,gear:0,getIsEngineRunning:()=>null,getDoorLockStatus:()=>3,getLightsState:()=>null};
  const mp={players:{local:{handle:8,vehicle:car}},game:{vehicle:{getVehicleModelNumberOfSeats:()=>0}}};
  const sample=make(mp);assert.equal(sample().vehicle,undefined);assert.equal(queried,0);
  mp.game.vehicle.getVehicleModelNumberOfSeats=()=>2;assert.deepEqual(sample().vehicle,{speed:0,gear:undefined,rpm:undefined,engine:undefined,locked:undefined,lights:undefined});
  car.getClass=()=>16;assert.equal(sample().vehicle,undefined);assert.equal(queried,1);
});
test('server reports actual player pool online count, not the HUD-subscribed subset; updates only changed values',()=>{
  const mp={players:{length:2},joaat:()=>1,Vector3:class{},events:{add:(k,f)=>ev[k]=f,addCommand(){}}};
  let tick;const ev={},sent=[]; const player={id:0,spawn(){},outputChatBox(){},call(k,[s]){sent.push(JSON.parse(s));}};
  vm.runInNewContext(src('packages/rp/index.js'),{mp,require:k=>require('../packages/rp/'+k),setInterval:f=>(tick=f,1),clearInterval:()=>{}});
  ev.playerReady(player);tick();assert.equal(sent.length,1);assert.equal(sent[0].online,2);
  mp.players.length=3;tick();assert.equal(sent.length,2);assert.equal(sent[1].online,3);
  mp.players.length=-1;tick();assert.equal(sent.length,3);assert.equal(Object.hasOwn(sent[2],'online'),false);
});
test('HUD does not read or advertise native microphone status before Regal voice chat exists',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  let voiceReads=0;
  const mp={players:{local:{isVoiceActive:true}},game:{},get voiceChat(){voiceReads++;return {isAllowed:true,muted:false};}};
  const sample=make(mp);
  assert.equal(sample().mic,undefined);
  assert.equal(voiceReads,0);
});

test('radar visibility uses only the native Boolean and does not change radar settings',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  const ui={isPauseMenuActive:()=>false,displayRadar(){assert.fail('read only');}};
  const sample=make({players:{local:{}},game:{ui}});
  assert.equal(sample().radarHidden,undefined);
  ui.isRadarHidden=()=>false;
  assert.equal(sample().radarHidden,false);
  ui.isRadarHidden=()=>true;
  assert.equal(sample().radarHidden,true);
  ui.isRadarHidden=()=>{throw Error('native unavailable');};
  assert.equal(sample().radarHidden,undefined);
  ui.isRadarHidden=()=>1;
  assert.equal(sample().radarHidden,undefined);
});

test('world display uses native GTA clock and whitelisted current weather, never extrapolates',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  let hours=23, minutes=59, from=0x36A83D84, to=from, now=0, reads=0;
  let pause=false;
  const game={clock:{getHours:()=>hours,getMinutes:()=>{reads++;return minutes;}},
    gameplay:{getPrevWeatherTypeHashName:()=>from,getNextWeatherTypeHashName:()=>to},
    ui:{isPauseMenuActive:()=>pause}};
  const sample=make({players:{local:{}},game},()=>now);
  assert.equal(sample().clock,'23:59');assert.equal(sample().weather,'clear');
  now=100;hours=0;minutes=0;to=0x54A69840;
  assert.equal(sample().clock,'23:59');assert.equal(reads,1);
  now=1100;assert.equal(sample().clock,'00:00');assert.equal(sample().weather,'changing');
  now=2200;from=to;assert.equal(sample().weather,'rain');
  now=3300;from=to=0xBB898D2D|0;assert.equal(sample().weather,'overcast');
  pause=true;assert.deepEqual(sample(),{paused:true});pause=false;
  hours=25;from=to=987;const changed=sample();
  assert.equal(changed.clock,undefined);assert.equal(changed.weather,undefined);
});

test('HUD native date shares Calendar Gregorian rules, zero-based month, rollover and pause invalidation',()=>{
 const make=require('../client_packages/regal/hud-telemetry');let y=2000,m=1,d=29,t=0,pause=false,reads=0;
 const clock={getDayOfMonth:()=>{reads++;return d;},getMonth:()=>m,getYear:()=>y,getHours:()=>12,getMinutes:()=>45};
 const mp={players:{local:{}},game:{clock,ui:{isPauseMenuActive:()=>pause},gameplay:{getPrevWeatherTypeHashName:()=>0x36A83D84,getNextWeatherTypeHashName:()=>0x36A83D84}},gui:{cursor:{visible:false}}};
 const sample=make(mp,()=>t);assert.equal(sample().date,'29.02.2000');assert.equal(reads,1);
 d=1;m=2;t=999;assert.equal(sample().date,'29.02.2000');assert.equal(reads,1);
 t=1000;assert.equal(sample().date,'01.03.2000');assert.equal(reads,2);
 y=1900;m=1;d=29;t=2000;let state=sample();assert.equal(state.date,undefined);assert.equal(state.clock,'12:45');assert.equal(state.weather,'clear');
 y=2024;d=29;t=3000;assert.equal(sample().date,'29.02.2024');
 pause=true;assert.deepEqual(sample(),{paused:true});pause=false;m=12;assert.equal(sample().date,undefined);
 m=0;d=1;t=4000;assert.equal(sample().date,'01.01.2024');
 mp.gui.cursor.visible=true;assert.deepEqual(sample(),{paused:true});mp.gui.cursor.visible=false;delete clock.getYear;assert.equal(sample().date,undefined);
 const {readWorld}=make;assert.equal(readWorld(mp.game).date,undefined);
});

test('HUD and Calendar reuse one date validator; native date does not depend on valid time or weather',()=>{
 const dates=require('../client_packages/regal/world-date'),wire=require('../client_packages/regal/phone/state-wire');
 assert.equal(wire.validWorldDate,dates.validWorldDate);assert.equal(wire.daysInMonth,dates.daysInMonth);
 const make=require('../client_packages/regal/hud-telemetry'),game={clock:{getDayOfMonth:()=>31,getMonth:()=>11,getYear:()=>2025}};
 assert.deepEqual(make.readWorld(game),{date:'31.12.2025'});
 game.clock={getDayOfMonth:()=>1,getMonth:()=>0,getYear:()=>2026};assert.deepEqual(make.readWorld(game),{date:'01.01.2026'});
 game.clock.getDayOfMonth=()=>{throw Error('native unavailable');};assert.deepEqual(make.readWorld(game),{});
});
