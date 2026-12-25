'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../client_packages/regal/hud/app.js'),'utf8');
function hud(){
 const handlers={},nodes={};
 const document={getElementById:id=>nodes[id]??={hidden:true,textContent:'',value:0,dataset:{},style:{},setAttribute(){}}};
 vm.runInNewContext(source,{document,mp:{events:{add:(n,f)=>handlers[n]=f}}});
 const draw=(s={v:1,sessionId:42})=>handlers['regal:hud:draw'](JSON.stringify(s));
 const context=(s={})=>handlers['regal:hud:context'](JSON.stringify(s));
 return {nodes,draw,context,handlers};
}
test('real cash string only, zero is real, exact grouped max, cash-only ground visible',()=>{
 const h=hud();h.draw();h.context({cash:'0'});
 assert.equal(h.nodes['cash-row'].hidden,false);assert.equal(h.nodes['cash-value'].textContent,'$ 0');assert.equal(h.nodes.ground.hidden,false);
 h.context({cash:'9007199254740991'});assert.equal(h.nodes['cash-value'].textContent,'$ 9\u202f007\u202f199\u202f254\u202f740\u202f991');
 h.context({cash:'125400'});assert.equal(h.nodes['cash-value'].textContent,'$ 125\u202f400');
 for(const cash of [undefined,null,0,'01','-1','1.00','1e3','9007199254740992',' 1','1\n',{},'x','0'.repeat(16)]){
  h.context({cash});assert.equal(h.nodes['cash-row'].hidden,true);assert.equal(h.nodes['cash-value'].textContent,'');assert.equal(h.nodes.ground.hidden,true);
 }
});
test('cash cannot appear before valid HUD identity; clears on pause, missing context, invalid or changed identity',()=>{
 const h=hud();h.context({cash:'123'});h.draw();assert.equal(h.nodes['cash-row'].hidden,true);
 h.context({cash:'123'});assert.equal(h.nodes['cash-row'].hidden,false);
 h.context({cash:'123',paused:true});assert.equal(h.nodes.hud.hidden,true);assert.equal(h.nodes['cash-value'].textContent,'');
 h.context({});assert.equal(h.nodes['cash-row'].hidden,true);
 h.context({cash:'123'});h.draw({v:1,sessionId:43});assert.equal(h.nodes['cash-row'].hidden,true);
 h.context({cash:'10'});h.handlers['regal:hud:draw']('bad');assert.equal(h.nodes['cash-value'].textContent,'');assert.equal(h.nodes.hud.hidden,true);
 h.draw();h.context({cash:'10'});h.handlers['regal:hud:context']('{');assert.equal(h.nodes['cash-row'].hidden,true);
});
