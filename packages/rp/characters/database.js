'use strict';
const fs = require('fs');
const path = require('path');
const { testConfig } = require('./domain');
const { Store, migrate } = require('./store');

function connect(value, config = JSON.parse(fs.readFileSync(path.resolve('conf.json'), 'utf8').replace(/^\uFEFF/, '')), qa = false) {
  const opts = testConfig(value, config, qa);
  const { Pool } = require('pg');
  const pool = new Pool(opts);
  pool.on('error', () => console.error('[Regal] Соединение с тестовой БД прервано.'));
  const connection = { query:(s,p)=>pool.query(s,p), tx:async(f,beforeCommit)=>{
    if(beforeCommit!==undefined&&typeof beforeCommit!=='function')throw TypeError('Invalid transaction guard');
    const c=await pool.connect(); let discard=false;
    try {
      await c.query('BEGIN');const out=await f(c);
      if(beforeCommit===undefined)await c.query('COMMIT');
      else{
        // Opt-in synchronous guard in the same continuation as submission.
        // Capture the trusted driver callable first; no await or accessor
        // after authorization before invoking the original COMMIT receiver.
        const commit=c.query;
        if(typeof commit!=='function'||beforeCommit()!==undefined)throw TypeError('Invalid synchronous transaction guard');
        await Reflect.apply(commit,c,['COMMIT']);
      }
      return out;
    }
    catch (e) { try { await c.query('ROLLBACK'); } catch (_) { discard=true; } throw e; }
    finally { c.release(discard); }
  }};
  let ready;
  return { store:()=>{
    if (!ready) ready=migrate(connection).then(()=>new Store(connection)).catch(e=>{ready=null;throw e;});
    return ready;
  }, health:async()=>{try{const r=await pool.query({text:'SELECT 1 AS ok',query_timeout:1000});return r?.rows?.length===1&&r.rows[0].ok===1;}catch(_){return false;}}, close:()=>pool.end() };
}
module.exports = { connect };
