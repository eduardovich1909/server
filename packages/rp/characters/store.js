'use strict';
const fs = require('fs');
const path = require('path');
const { RuleError, personName, requestId, characterId } = require('./domain');
const columns = 'id::text AS id, slot, first_name AS "firstName", last_name AS "lastName"';

async function migrate(connection) {
  const sql = fs.readFileSync(path.join(__dirname, 'migrations', '001_characters.sql'), 'utf8');
  await connection.tx(async t => {
    // All versions use the same transaction-scoped migration lock.
    await t.query('SELECT pg_advisory_xact_lock(756721, 1)');
    await t.query('CREATE TABLE IF NOT EXISTS regal_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    if ((await t.query('SELECT version FROM regal_migrations WHERE version=1')).rows.length) return;
    // Statements are repository-owned; no user input is interpolated.
    for (const statement of sql.split(';').map(s=>s.trim()).filter(Boolean)) await t.query(statement);
    await t.query('INSERT INTO regal_migrations (version) VALUES (1)');
  });
}
class Store {
  constructor(connection) { this.connection = connection; }
  async list(owner) {
    return (await this.connection.query('SELECT '+columns+' FROM regal_characters WHERE owner_id=$1 ORDER BY slot', [owner])).rows;
  }
  create(owner, key, given, family) {
    return this.insert(owner,key,given,family);
  }
  async createWithAppearance(owner,key,given,family,raw,isCurrent) {
    const look=require('../appearance/catalog').validate(raw);
    const {prepareWardrobe,writeLook}=require('../appearance/store');
    if(!this.creationSchema) {
      this.creationSchema=prepareWardrobe(this.connection).catch(error=>{this.creationSchema=null;throw error;});
    }
    await this.creationSchema;
    if(!isCurrent()) return null;
    return this.insert(owner,key,given,family,{
      isCurrent,
      write:(t,id)=>writeLook(t,id,1,look),
      replay:async(t,id)=>{
        const exists=(await t.query('SELECT 1 FROM regal_appearance_v1 WHERE character_id=$1',[id])).rows[0];
        if(!exists)throw new RuleError('Этот запрос уже обработан в другом режиме создания.');
      }
    });
  }
  async insert(owner, key, given, family, appearance) {
    key = requestId(key); given = personName(given); family = personName(family);
    try {
      return await this.connection.tx(async t => {
        if(appearance && !appearance.isCurrent())return null;
        await t.query('INSERT INTO regal_character_owners(owner_id) VALUES ($1) ON CONFLICT DO NOTHING', [owner]);
        await t.query('SELECT owner_id FROM regal_character_owners WHERE owner_id=$1 FOR UPDATE', [owner]);
        const existing = (await t.query('SELECT '+columns+', create_request FROM regal_characters WHERE owner_id=$1 ORDER BY slot', [owner])).rows;
        const replay = existing.find(row => row.create_request === key);
        if (replay) {
          if (replay.firstName !== given || replay.lastName !== family) throw new RuleError('Этот запрос уже обработан с другим именем.');
          if(appearance)await appearance.replay(t,replay.id);
          return { id:replay.id, slot:replay.slot, firstName:replay.firstName, lastName:replay.lastName };
        }
        const slot = [1,2].find(s=>!existing.some(row=>row.slot === s));
        if (!slot) throw new RuleError('Оба бесплатных слота заняты.');
        if(appearance && !appearance.isCurrent())return null;
        const created=(await t.query('INSERT INTO regal_characters (owner_id,slot,first_name,last_name,name_key,create_request) VALUES ($1,$2,$3,$4,$5,$6) RETURNING '+columns,
          [owner,slot,given,family,(given+' '+family).toLowerCase(),key])).rows[0];
        if(appearance)await appearance.write(t,created.id);
        return created;
      });
    } catch (e) {
      if(e.code === '23505' && e.constraint === 'regal_character_name_unique') throw new RuleError('Такое сочетание имени и фамилии уже занято.');
      throw e;
    }
  }
  async select(owner, id) {
    const row=(await this.connection.query('SELECT '+columns+' FROM regal_characters WHERE owner_id=$1 AND id=$2', [owner, characterId(id)])).rows[0];
    if (!row) throw new RuleError('Персонаж не найден в ваших слотах.');
    return row;
  }
}
module.exports = { Store, migrate };
