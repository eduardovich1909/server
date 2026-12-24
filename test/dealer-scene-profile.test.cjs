'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeScene}=require('../client_packages/regal/dealer-scene');
const profile=require('../packages/rp/vehicles/dealer-profile');
const p=(x,y=0,z=30)=>({x,y,z,dimension:0});
const dealer={id:'premium',point:p(0),models:['blista']};
const scene={id:'premium',preview:{...p(10),heading:90},camera:{...p(10,8,33),fov:40},target:p(10,0,31)};
const config={bind:'127.0.0.1',announce:false,port:22005};
const env={REGAL_AUTH_ENABLED:'1',REGAL_TEST_DATABASE_URL:'postgres://test@127.0.0.1/regal_test',REGAL_DEALER_ENABLED:'1',REGAL_DEALER_LOCATIONS:JSON.stringify([dealer])};
test('scene is optional but explicit scene profile requires exact complete coverage and valid local geometry',()=>{
 assert.deepEqual(normalizeScene(scene,dealer),scene);
 assert.deepEqual(profile.resolveProfile(env,config).scenes,[]);
 const e={...env,REGAL_DEALER_SCENES:JSON.stringify([scene])};
 assert.deepEqual(profile.resolveProfile(e,config).scenes,[scene]);assert.deepEqual(profile.options(e,config),[dealer]);
 for(const x of [{...scene,id:'other'},{...scene,preview:{...scene.preview,heading:360}},{...scene,preview:{...scene.preview,x:2}},{...scene,preview:{...scene.preview,x:30}},{...scene,preview:{...scene.preview,dimension:1}},{...scene,camera:{...scene.camera,fov:80}},{...scene,camera:{...scene.camera,x:90}},{...scene,camera:{...scene.camera,y:0,z:30}},{...scene,target:p(0)},{...scene,unknown:'fake'}]){
  assert.equal(normalizeScene(x,dealer),null,JSON.stringify(x));assert.equal(profile.resolveProfile({...e,REGAL_DEALER_SCENES:JSON.stringify([x])},config),null);
 }
 for(const raw of ['','{}','[]',JSON.stringify([scene,scene]),'x'.repeat(17000)])assert.equal(profile.resolveProfile({...env,REGAL_DEALER_SCENES:raw},config),null);
 const second={...dealer,id:'albany',point:p(100)};
 assert.equal(profile.resolveProfile({...e,REGAL_DEALER_LOCATIONS:JSON.stringify([dealer,second])},config),null);
 assert.ok(profile.resolveProfile({...env,REGAL_DEALER_LOCATIONS:JSON.stringify([dealer,second])},config));
});
test('scene reserves preview and camera against existing and adjacent dealer points and vehicle slots, not invented clearance',()=>{
 const e={...env,REGAL_DEALER_SCENES:JSON.stringify([scene])};
 // Point may be far enough from garage kiosk/slot while the preview is not.
 const garage={...e,REGAL_GARAGE_ENABLED:'1',REGAL_GARAGE_BAY:JSON.stringify({kiosk:p(20),slot:p(30),dimension:0,heading:0})};
 assert.ok(profile.options({...garage,REGAL_DEALER_SCENES:undefined},config));
 const cameraConflict={...garage,REGAL_GARAGE_BAY:JSON.stringify({kiosk:p(10,15),slot:p(20,15),dimension:0,heading:0})};
 assert.equal(profile.resolveProfile(cameraConflict,config),null);
 const slotConflict={...garage,REGAL_GARAGE_BAY:JSON.stringify({kiosk:p(35),slot:p(19),dimension:0,heading:0})};
 assert.equal(profile.resolveProfile(slotConflict,config),null);
 const other={...dealer,id:'albany',point:p(17)};
 const otherScene={id:'albany',preview:{...p(27),heading:0},camera:{...p(27,8,33),fov:40},target:p(27,0,31)};
 assert.equal(profile.resolveProfile({...e,REGAL_DEALER_LOCATIONS:JSON.stringify([dealer,other]),REGAL_DEALER_SCENES:JSON.stringify([scene,otherScene])},config),null);
});
