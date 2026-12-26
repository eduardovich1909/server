'use strict';
// State-machine tests of the shipped page script, not a live GTA or pixel verification.
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../client_packages/regal/characters/app.js'),'utf8');
function app(online=true){
 const els={}, requests=[], listeners={}, timers=new Map();let tid=0, focus=null;
 class Element{
   constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.attrs={};this.value='';this.textContent='';this.hidden=false;}
   addEventListener(k,f){this.handlers[k]=f;} appendChild(e){this.children.push(e);return e;} replaceChildren(){this.children=[];} get lastChild(){return this.children.at(-1);}
   setAttribute(k,v){this.attrs[k]=v;} removeAttribute(k){delete this.attrs[k];} focus(){focus=this;} querySelector(){return this.children.find(x=>x.tag==='button'&&!x.disabled);} reset(){els.first.value='';els.last.value='';}
   fire(k,init={}){if(!this.disabled)this.handlers[k]?.({preventDefault(){},...init});}
 }
 const doc=new Element('doc');doc.body=new Element('body');doc.createElement=t=>new Element(t);doc.getElementById=k=>els[k]||(els[k]=new Element(k));
 const api={trigger:(...args)=>requests.push(args),events:{add:(k,f)=>listeners[k]=f}};
 vm.runInNewContext(src,{window:online?{mp:api}:{},document:doc,setTimeout:(fn)=>{const k=++tid;timers.set(k,fn);return k;},clearTimeout:k=>timers.delete(k)});
 return {e:els,req:requests,doc,send:s=>listeners['regal:ui:state'](JSON.stringify(s)),timeout:()=>[...timers.values()][0](),focus:()=>focus};
}
const ready=(characters=[],requestId)=>({status:'ready',characters,requestId});
const c={id:'a17',slot:1,firstName:'Артём',lastName:'Хейз'};
test('standalone page honestly reports no connection, never fabricates slots',()=>{const a=app(false);assert.match(a.e.status.textContent,/Нет соединения/);assert.equal(a.e.list.hidden,true);assert.equal(a.req.length,0);});
test('create, reject wrong correlation, accept server confirmation, then select',()=>{
 const a=app();assert.deepEqual(a.req,[['regal:ui:ready']]);a.send(ready());assert.equal(a.e.list.children.length,3);assert.equal(a.e.list.children[2].tag,'div');
 a.e.list.children[0].fire('click');assert.equal(a.focus(),a.e.first);a.e.first.value='A1';a.e.last.value='Хейз';a.e.form.fire('submit');
 assert.equal(a.req.length,1);assert.equal(a.e.first.attrs['aria-invalid'],'true');a.e.first.value='Артём';a.e.form.fire('submit');a.e.form.fire('submit');
 const [event,id,f,l]=a.req[1];assert.equal(event,'regal:ui:create');assert.equal(f,c.firstName);assert.equal(l,c.lastName);assert.equal(a.req.length,2);
 a.send(ready([c],'wrong'));assert.equal(a.e.submit.disabled,true);
 a.send(ready([c],id));assert.equal(a.e.play.hidden,false);assert.equal(a.focus(),a.e.play);a.e.play.fire('click');assert.equal(a.req[2][0],'regal:ui:select');assert.equal(a.req[2][2],c.id);assert.equal(a.e.play.disabled,true);
});
test('server errors preserve draft; Escape returns to slots; timeout reload never automatically repeats a mutation',()=>{
 const a=app();a.send(ready());a.e.list.children[0].fire('click');a.e.first.value='Ivan';a.e.last.value='Petrov';a.e.form.fire('submit');let id=a.req[1][1];
 a.send({status:'error',requestId:id,message:'Имя занято',characters:[]});assert.equal(a.e.first.value,'Ivan');assert.equal(a.e.status.textContent,'Имя занято');assert.equal(a.e.submit.disabled,false);
 a.doc.fire('keydown',{key:'Escape'});assert.equal(a.e.form.hidden,true);
 a.e.list.children[0].fire('click');a.e.first.value='Oleg';a.e.last.value='Volkov';a.e.form.fire('submit');id=a.req[2][1];a.timeout();a.e.retry.fire('click');assert.deepEqual(a.req[3],['regal:ui:list']);a.send(ready([c],id));assert.equal(a.e.list.hidden,true);a.send(ready([c]));assert.equal(a.e.list.hidden,false);assert.equal(a.req.length,4);
});
test('spawn cards present authoritative labels and send only the chosen point ID',()=>{
 const a=app();
 a.send({...ready([c]),spawnPoints:[{id:'airport',label:'Аэропорт',hint:'Прибытие'},{id:'legion',label:'Площадь',hint:'Центр'}]});
 a.e.list.children[0].fire('click');
 assert.equal(a.e['spawn-wrap'].hidden,false);
 const options=a.e['spawn-options'].children;
 assert.equal(options.length,2);
 assert.equal(options[0].children[0].checked,true);
 options[1].children[0].fire('change');
 assert.equal(a.e['spawn-hint'].textContent,'Центр');
 a.e.play.fire('click');
 assert.deepEqual(a.req.at(-1).slice(2),[c.id,'legion']);
});

test('guided intake presents the appearance step without changing the existing create event',()=>{
 const a=app();a.send({...ready(),creationEnabled:true});a.e.list.children[0].fire('click');
 assert.equal(a.e['submit-label'].textContent,'К внешности');
 assert.equal(a.e['entry-steps'].hidden,false);
 a.e.first.value='Артём';a.e.last.value='Хейз';a.e.form.fire('submit');
 assert.equal(a.req[1][0],'regal:ui:create');
 assert.deepEqual(a.req[1].slice(2),['Артём','Хейз']);
 assert.match(a.e.status.textContent,/редактор/);
});

test('roster only preselects a recommended owned character and asks for the arrival point',()=>{
 const spawnPoints=[{id:'airport',label:'Аэропорт',hint:'Прибытие'}];
 const unknown=app();unknown.send({...ready([c]),creationEnabled:true,recommendedCharacterId:'other',spawnPoints});
 assert.equal(unknown.e.play.hidden,true);
 const a=app();a.send({...ready([c]),creationEnabled:true,recommendedCharacterId:c.id,spawnPoints});
 assert.equal(a.e.play.hidden,false);
 assert.equal(a.e['spawn-wrap'].hidden,false);
 assert.equal(a.e['step-place'].attrs['aria-current'],'step');
 a.e.play.fire('click');assert.deepEqual(a.req[1].slice(2),[c.id,'airport']);
});

test('bottom roster mode is isolated from creation, locked third is inert and only actual selection enables play',()=>{
 const a=app();assert.equal(a.doc.body.className,'roster-mode');
 a.send({...ready([c]),spawnPoints:[{id:'airport',label:'Аэропорт',hint:'Прибытие'},{id:'legion',label:'Площадь Легиона',hint:'Центр'}]});
 assert.equal(a.doc.body.className,'roster-mode');assert.equal(a.e.play.hidden,true);assert.equal(a.e['spawn-wrap'].hidden,true);
 const first=a.e.list.children[0],third=a.e.list.children[2];
 assert.equal(first.children[1].children[0].textContent,'Артём Хейз');
 assert.equal(third.tag,'div');assert.equal(third.attrs['aria-disabled'],'true');assert.equal(third.children[1].children[1].textContent,'Заблокирован');
 third.fire('click');assert.equal(a.req.length,1);
 first.fire('click');assert.equal(a.req.length,1);assert.equal(a.e.list.children[0].attrs['aria-pressed'],'true');assert.equal(a.e.play.hidden,false);
 a.e.play.fire('click');assert.equal(a.e.play.disabled,true);assert.equal(a.e.list.children[0].disabled,true);
 a.timeout();assert.equal(a.doc.body.className,'roster-mode');assert.equal(a.e.list.hidden,true);assert.equal(a.e.play.hidden,true);
 a.e.retry.fire('click');a.send(ready([c]));
 a.e.list.children[1].fire('click');assert.equal(a.doc.body.className,'creation-mode');assert.equal(a.e.form.hidden,false);
 a.doc.fire('keydown',{key:'Escape'});assert.equal(a.doc.body.className,'roster-mode');
});
