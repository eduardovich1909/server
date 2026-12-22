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
