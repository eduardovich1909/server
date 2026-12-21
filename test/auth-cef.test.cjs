'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const dir=path.join(__dirname,'../client_packages/regal/auth');
const UI='regal:authUi:';
function mount(online=true){
 const fields=new Map(), listeners=new Map(), sent=[];
 const doc={getElementById(id){if(!fields.has(id))fields.set(id,{value:'',attrs:{},actions:{},setAttribute(k,v){this.attrs[k]=String(v);},removeAttribute(k){delete this.attrs[k];},addEventListener(k,f){this.actions[k]=f;},focus(){doc.focus=this;}});return fields.get(id);}};
 const timers=new Map();let n=0;
 vm.runInNewContext(fs.readFileSync(path.join(dir,'app.js'),'utf8'),{window:online?{mp:{trigger:(...a)=>sent.push(a),events:{add:(k,f)=>listeners.set(k,f)}}}:{},document:doc,setTimeout:fn=>(timers.set(++n,fn),n),clearTimeout:i=>timers.delete(i)});
 return {el:id=>doc.getElementById(id),sent,state:(status,code)=>listeners.get(UI+'state')(JSON.stringify({status,code})),act:(id,kind)=>doc.getElementById(id).actions[kind]({preventDefault(){}}),expire:()=>[...timers.values()].forEach(f=>f())};
}
test('real bridge readiness is required; offline page never submits',()=>{
 const a=mount(false);a.el('login').value='example';a.el('password').value='test-only-password';a.act('form','submit');assert.equal(a.sent.length,0);assert.equal(a.el('submit').disabled,true);assert.match(a.el('notice').textContent,/игровом клиенте/);
 const b=mount();assert.deepEqual(b.sent,[[UI+'ready']]);assert.equal(b.el('submit').disabled,true);b.state('ready');assert.equal(b.el('submit').disabled,false);
});
test('registration checks confirmation and clears both password fields before waiting',()=>{
 const a=mount();a.state('ready');a.act('registerMode','click');a.el('login').value='Player_123';a.el('password').value='test-only-password';a.el('confirm').value='bad';a.act('form','submit');assert.equal(a.sent.length,1);assert.equal(a.el('confirm').attrs['aria-invalid'],'true');
 a.el('confirm').value=a.el('password').value;a.act('form','submit');a.act('form','submit');assert.deepEqual(a.sent,[[UI+'ready'],[UI+'submit','register','Player_123','test-only-password']]);assert.equal(a.el('confirm').value,'');assert.equal(a.el('password').value,'');assert.equal(a.el('submit').disabled,true);
 a.state('error','INVALID');assert.equal(a.el('login').value,'Player_123');assert.equal(a.el('submit').disabled,false);assert.doesNotMatch(a.el('notice').textContent,/test-only-password/);
});
test('login preserves spaces in password, timeout never repeats request, and only known errors appear',()=>{
 const a=mount();a.state('ready');a.el('login').value='Player_1';a.el('password').value=' 🎲test-only-password ';a.act('form','submit');assert.equal(a.sent[1][3],' 🎲test-only-password ');a.expire();a.act('form','submit');assert.equal(a.sent.length,2);assert.equal(a.el('submit').disabled,true);
 a.state('error','untrusted_error_text');assert.doesNotMatch(a.el('notice').textContent,/untrusted_error_text/);assert.equal(a.el('submit').disabled,false);
});

test('auth page opts out of selection for its labels, preserving editable input selection',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../client_packages/regal/auth/style.css'),'utf8');
 assert.match(css,/(?:^|\n)body\{[^}]*user-select:none/);
 assert.match(css,/(?:^|\n)input\{[^}]*user-select:text/);
});
