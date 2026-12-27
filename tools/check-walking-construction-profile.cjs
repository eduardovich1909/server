'use strict';
const fs=require('fs');
const profile=require('../packages/rp/jobs/walking-construction-profile');
const result=ready=>({configReady:ready,nativeAccepted:false,activationAllowed:false,mode:'walking-construction',issues:ready?[]:['closed-profile']});
function inspect(env,config){return result(Boolean(profile.options(env,config)));}
if(require.main===module){
 let r=result(false);
 try{
  if(process.argv.length!==3)throw Error();
  const file=process.argv[2],st=fs.statSync(file);if(!st.isFile()||st.size>65536)throw Error();
  r=inspect(process.env,JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')));
 }catch(_){}
 process.stdout.write(JSON.stringify(r)+'\n');process.exitCode=r.configReady?0:1;
}
module.exports={inspect};
