'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseSettings,createSettingsView}=require('../client_packages/regal/phone/settings-view');
const frame=(seq,kind,brightness)=>JSON.stringify({seq,kind,...(brightness===undefined?{}:{brightness})});
function fixture(){
 let current=true;const lease={},els=new Map();
 function getElementById(id){if(!els.has(id))els.set(id,{hidden:false,disabled:false,style:{setProperty(n,v){this[n]=v;}},setAttribute(n,v){this[n]=v;}});return els.get(id);}
 const document={getElementById};return {lease,document,node:getElementById,revoke:()=>current=false,current:()=>current};
}
test('exact Settings DTOs reject unsupported settings, fake persisted status and malformed brightness',()=>{
 for(const raw of [frame(1,'ready',75),frame(2,'pending',50),frame(3,'unknown'),frame(4,'unavailable')])assert.ok(parseSettings(raw));
 for(const raw of [frame(1,'ready',49),frame(1,'pending',101),frame(1,'ready','75'),frame(2,'unknown',75),frame(2,'saved',75),frame(0,'ready',70),'{"seq":1,"kind":"ready","brightness":75,"dnd":true}',null])assert.equal(parseSettings(raw),null);
});
test('inert view needs explicit current lease; no writes or global screen change, pending and unknown distinct',()=>{
 const f=fixture(),view=createSettingsView({...f,accepted:true});
 assert.equal(createSettingsView({...f,accepted:false}),null);
 assert.equal(view.present({},frame(1,'ready',75)),false);
 assert.equal(view.present(f.lease,frame(1,'ready',75)),true);
 assert.equal(f.node('settings-app').hidden,false);assert.equal(f.node('settings-value').textContent,'75%');
 assert.equal(f.node('settings-track').style['--settings-fill'],'50%');assert.equal(f.node('settings-ready-thumb').hidden,false);
 assert.equal(f.node('settings-back').disabled,true);
 assert.equal(view.present(f.lease,frame(2,'pending',80)),true);assert.equal(f.node('settings-status').textContent,'Сохранение…');assert.equal(f.node('settings-pending-thumb').hidden,false);
 assert.equal(view.present(f.lease,frame(1,'ready',75)),false);
 assert.equal(view.present(f.lease,frame(3,'unknown')),true);assert.equal(f.node('settings-value').textContent,'—');assert.equal(f.node('settings-ready-thumb').hidden,true);assert.equal(f.node('settings-pending-thumb').hidden,true);
 assert.equal(f.node('screen').style.filter,undefined);
 f.revoke();assert.equal(view.pulse(f.lease),false);assert.equal(f.node('settings-app').hidden,true);assert.equal(view.present(f.lease,frame(4,'ready',100)),false);
});
test('malformed exact-scope state retires permanently; foreign close cannot retire',()=>{
 const f=fixture(),view=createSettingsView({...f,accepted:true});
 assert.equal(view.present(f.lease,frame(1,'ready',100)),true);assert.equal(view.close({}),false);
 assert.equal(view.present(f.lease,frame(2,'ready',20)),false);assert.equal(f.node('settings-app').hidden,true);
 assert.equal(view.present(f.lease,frame(3,'ready',100)),false);
});

test('one component owns one panel; retired view cannot close a newer lease',()=>{
 const f=fixture(),first=createSettingsView({...f,accepted:true}),secondLease={};
 assert.equal(createSettingsView({...f,lease:secondLease,accepted:true}),null);
 assert.equal(first.present(f.lease,frame(1,'ready',80)),true);assert.equal(first.close(f.lease),true);
 const second=createSettingsView({...f,lease:secondLease,accepted:true});
 assert.equal(second.present(secondLease,frame(1,'ready',90)),true);
 assert.equal(first.close(f.lease),false);assert.equal(f.node('settings-app').hidden,false);assert.equal(f.node('settings-value').textContent,'90%');
});
