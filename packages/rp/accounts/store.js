'use strict';
const fs=require('fs'),path=require('path');
const {AuthError,validate,hostHash,matches}=require('./credentials');
async function migrateAccounts(c) {
  // Character migration v1 creates the ledger. Shares the migration lock and transaction policy.
  const sql=fs.readFileSync(path.join(__dirname,'002_accounts.sql'),'utf8');
  await c.tx(async t=>{
    await t.query('SELECT pg_advisory_xact_lock(756721, 1)');
    if((await t.query('SELECT version FROM regal_migrations WHERE version=2')).rows.length) return;
    await t.query(sql);
    await t.query('INSERT INTO regal_migrations (version) VALUES (2)');
  });
}
class Accounts {
  constructor(c) {this.connection=c;}
  async register(platform,login,password) {
    const v=validate(login,password), h=await hostHash(v.password);
    // One account per server-derived platform identity; characters use a separate owner namespace.
    const r=await this.connection.query(
      "INSERT INTO regal_accounts(login,platform_id,scheme,salt,verifier) VALUES($1,$2,'scrypt-v1',$3,$4) ON CONFLICT DO NOTHING RETURNING id::text",
      [v.login,platform,h.salt,h.verifier]);
    if(!r.rows.length) throw new AuthError('INVALID');
    return 'account:'+r.rows[0].id;
  }
  async login(platform,login,password) {
    const v=validate(login,password);
    const r=await this.connection.query('SELECT id::text,platform_id,scheme,salt,verifier FROM regal_accounts WHERE login=$1',[v.login]);
    const row=r.rows[0];
    if(!await matches(v.password,row) || row.platform_id!==platform) throw new AuthError('INVALID');
    return 'account:'+row.id;
  }
}
function loader(getCharacterStore) {
  let ready;
  return ()=> {
    if(!ready) ready=Promise.resolve().then(getCharacterStore).then(async s=>{
      await migrateAccounts(s.connection);
      return new Accounts(s.connection);
    }).catch(e=>{ready=null;throw e;});
    return ready;
  };
}
module.exports={Accounts,migrateAccounts,loader};
