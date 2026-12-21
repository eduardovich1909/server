'use strict';
// Run with the exact embedded-server Node release; does not launch RAGE:MP.
const assert=require('assert').strict;
const fs=require('fs');
const path=require('path');
const vm=require('vm');
const {wrap}=require('module');
const root=path.join(__dirname,'..');

function syntax(dir) {
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()) syntax(file);
    else if(entry.isFile() && /\.(js|cjs)$/.test(entry.name)){
      new vm.Script(wrap(fs.readFileSync(file,'utf8')),{filename:path.relative(root,file)});
    }
  }
}

async function check(){
  assert.equal(process.versions.node,'14.10.1','Проверка рассчитана на точную версию игрового рантайма.');
  syntax(path.join(root,'packages'));
  assert.equal(require('pg/package.json').version,'8.16.3');
  assert.equal(typeof require('pg').Pool,'function');
  const credentials=require('../packages/rp/accounts/credentials');
  const testPassword='Regal disposable engine fixture!';
  const record=await credentials.hostHash(testPassword);
  assert.equal(await credentials.matches(testPassword,{...record,scheme:'scrypt-v1'}),true);
  assert.equal(await credentials.matches(testPassword+'x',{...record,scheme:'scrypt-v1'}),false);
  const url=process.env.REGAL_ENGINE_DISPOSABLE_PG_URL;
  if(url){
    const conf={bind:'127.0.0.1',announce:false};
    const {testConfig}=require('../packages/rp/characters/domain');
    const config=testConfig(url,conf);
    const pg=new (require('pg').Client)(config);
    try {await pg.connect();assert.equal((await pg.query('SELECT 1::int AS ok')).rows[0].ok,1);}
    finally{await pg.end();}
  }
  console.log('Node 14.10.1: синтаксис серверных ресурсов, pg 8.16.3 и проверка пароля пройдены'+(url?', PostgreSQL ответил.':'. PostgreSQL и GTA не запускались.'));
}

check().catch(e=>{console.error(e.message);process.exitCode=1;});
