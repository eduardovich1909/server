'use strict';
async function main() {
  const { connect } = require('./database');
  const db = connect(process.env.REGAL_TEST_DATABASE_URL);
  try { await db.store(); console.log('Regal: тестовая схема персонажей готова.'); }
  finally { await db.close(); }
}
if (require.main === module) main().catch(()=>{console.error('Regal: миграция не выполнена. Проверьте conf.json, REGAL_TEST_DATABASE_URL и права тестовой роли.');process.exitCode=1;});
