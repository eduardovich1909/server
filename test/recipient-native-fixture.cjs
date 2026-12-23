'use strict';
function nativeRecipients(failAt=0){
 const entities=new Map(),created=[];let calls=0;
 const native={joaat:()=>123,Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}},peds:{new:(model,position,opts)=>{
  calls++;if(calls===failAt)throw Error('spawn failed');
  const id=calls,p={id,model,position,dimension:opts.dimension,opts,destroy(){entities.delete(id);}};
  entities.set(id,p);created.push(p);return p;
 },exists:p=>entities.get(p.id)===p,at:id=>entities.get(id)}};
 return {native,entities,created};
}
module.exports={nativeRecipients};
