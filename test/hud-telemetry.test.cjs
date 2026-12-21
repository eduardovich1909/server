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
test('microphone state requires an available native voice subsystem and never guesses from absence',()=>{
  const make=require('../client_packages/regal/hud-telemetry');
  const mp={players:{local:{isVoiceActive:true}},game:{},voiceChat:{isAllowed:true,muted:false}};
  const sample=make(mp);
  assert.equal(sample().mic,'speaking');
  mp.voiceChat.muted=true;assert.equal(sample().mic,'muted');
  mp.voiceChat.isAllowed=false;assert.equal(sample().mic,undefined);
  mp.voiceChat.isAllowed=true;mp.voiceChat.muted=false;mp.players.local.isVoiceActive=false;
  assert.equal(sample().mic,'ready');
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
