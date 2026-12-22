'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.join(__dirname,'../client_packages/regal/hud');
test('courier HUD renders only confirmed state; proximity prompt yields to existing interactions',()=>{
  const nodes=new Map(),events=new Map();
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))nodes.set(id,{textContent:'',hidden:true,value:0,dataset:{},setAttribute(){},removeAttribute(){}});
  vm.runInNewContext(fs.readFileSync(path.join(root,'app.js'),'utf8'),{
    document:{getElementById:id=>nodes.get(id)},mp:{events:{add:(name,fn)=>events.set(name,fn)}}
  });
  const n=id=>nodes.get(id);
  const draw=value=>events.get('regal:hud:draw')(JSON.stringify(value));
  const context=value=>events.get('regal:hud:context')(JSON.stringify(value));
  draw({v:1,sessionId:1});
  context({});assert.equal(n('courier-task').hidden,true);
  context({courier:{kind:'pickup',reward:'250',near:true,route:true}});
  assert.equal(n('courier-task').hidden,false);assert.equal(n('courier-title').textContent,'Забрать посылку');
  assert.equal(n('courier-reward').textContent,'Вознаграждение $250');assert.equal(n('courier-action').hidden,false);
  context({welcome:true,courier:{kind:'pickup',reward:'250',near:true}});
  assert.equal(n('courier-action').hidden,true);assert.equal(n('welcome-prompt').hidden,false);
  context({courier:{kind:'delivery',reward:'250',near:false,route:false}});
  assert.equal(n('courier-detail').hidden,true);assert.equal(n('courier-action').hidden,true);
  context({courier:{kind:'delivery',reward:'250',near:true,route:true}});
  assert.equal(n('courier-detail').textContent,'Маршрут на карте');assert.equal(n('courier-action-text').textContent,'Передать посылку');
  context({courier:{kind:'paid',reward:'250',near:true,route:false}});
  assert.equal(n('courier-title').textContent,'Доставка выполнена');assert.equal(n('courier-reward').textContent,'+ $250');
  assert.equal(n('courier-action').hidden,true);
  context({courier:{kind:'paid',reward:'9007199254740992'}});assert.equal(n('courier-task').hidden,true);
  context({paused:true,courier:{kind:'delivery',reward:'250'}});assert.equal(n('hud').hidden,true);
  draw({});assert.equal(n('courier-task').hidden,true);
});
test('professional HUD shows only real job ID, address, price and single delivery; no batch or fake warehouse price',()=>{
 const nodes=new Map(),events=new Map();const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))nodes.set(id,{textContent:'',hidden:true,value:0,dataset:{},setAttribute(){},removeAttribute(){}});
 vm.runInNewContext(fs.readFileSync(path.join(root,'app.js'),'utf8'),{document:{getElementById:id=>nodes.get(id)},mp:{events:{add:(name,fn)=>events.set(name,fn)}}});
 const n=id=>nodes.get(id),context=value=>events.get('regal:hud:context')(JSON.stringify(value));
 events.get('regal:hud:draw')('{"v":1,"sessionId":1}');
 context({delivery:{kind:'warehouse',near:true,route:true}});assert.equal(n('delivery-task').hidden,false);assert.equal(n('delivery-price').hidden,true);assert.equal(n('delivery-action-text').textContent,'Выбрать заказ');
 const job={kind:'delivery',jobId:'a'.repeat(32),address:'Адрес стенда',type:'documents',reward:'150',xp:5,distance:100,near:true,route:true};
 context({delivery:job});assert.equal(n('delivery-number').textContent,'#AAAAAA');assert.equal(n('delivery-address').textContent,'Адрес стенда');assert.equal(n('delivery-price').textContent,'$150');assert.equal(n('delivery-progress').textContent,'Доставлено  0/1');assert.equal(n('delivery-action-text').textContent,'Передать посылку');
 context({deliveryOffice:true,delivery:job});assert.equal(n('delivery-action').hidden,true);
 context({delivery:{kind:'paid',jobId:job.jobId,reward:'150',xp:5}});assert.equal(n('delivery-paid').hidden,false);assert.equal(n('delivery-task').hidden,true);assert.equal(n('delivery-paid-progress').textContent,'Доставлено 1 из 1');assert.equal(n('delivery-paid-xp').textContent,'+5 XP');assert.equal(n('delivery-action').hidden,true);
 context({delivery:{...job,reward:'bad'}});assert.equal(n('delivery-task').hidden,true);
});
test('recovery HUD renders only confirmed remaining duration and offers E only when free',()=>{
 const nodes=new Map(),events=new Map();const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 for(const [,id] of html.matchAll(/\bid="([^"]+)"/g))nodes.set(id,{textContent:'',hidden:true,value:0,dataset:{},setAttribute(){},removeAttribute(){}});
 vm.runInNewContext(fs.readFileSync(path.join(root,'app.js'),'utf8'),{document:{getElementById:id=>nodes.get(id)},mp:{events:{add:(name,fn)=>events.set(name,fn)}}});
 const n=id=>nodes.get(id),context=value=>events.get('regal:hud:context')(JSON.stringify(value));
 events.get('regal:hud:draw')('{"v":1,"sessionId":1}');
 const restore={kind:'restored',jobId:'a'.repeat(32),address:'Адрес стенда',type:'documents',reward:'150',xp:5,remainingSeconds:121,near:true,route:true};
 context({delivery:restore});assert.equal(n('delivery-restored').hidden,false);assert.equal(n('delivery-task').hidden,true);assert.match(n('delivery-restored-time').textContent,/2 мин/);assert.equal(n('delivery-restored-action').hidden,false);
 context({deliveryOffice:true,delivery:restore});assert.equal(n('delivery-restored-action').hidden,true);
 context({delivery:{...restore,remainingSeconds:-1}});assert.equal(n('delivery-restored').hidden,true);
});
