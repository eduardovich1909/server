'use strict';
// Developer-only static preflight. Does not launch/download a server or change files.
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const { createRequire } = require('node:module');
const {QA_PORT,QA_DATABASE,runtimeEnv}=require('../packages/rp/characters/qa-profile');
const {testConfig}=require('../packages/rp/characters/domain');
const {verifyBuildProof}=require('./qa-build-proof.cjs');
const binaryName = () => process.platform === 'win32' ? 'ragemp-server.exe' : 'ragemp-server';
const ignored = /^(?:node_modules|\.git|\.env(?:\..*)?|conf\.json)$/i;
const localConfig = { bind: '127.0.0.1', port: 22005, announce: false, 'enable-nodejs': true };

function inspect(root,qa,env) {
  const expectedConfig={...localConfig,port:qa?QA_PORT:localConfig.port};
  let conf;
  const issues = [];
  const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
  if (!['win32', 'linux'].includes(process.platform)) {
    return ['Проверка рассчитана на Windows или Linux.'];
  }
  if (!stat(root)?.isDirectory()) return ['Папка локального сервера не найдена.'];
  const binary = binaryName();
  const exe = path.join(root, binary);
  try {
    const info = stat(exe);
    if (!info?.isFile() || !info.size) throw new Error();
    fs.accessSync(exe, process.platform === 'win32' ? fs.constants.R_OK : fs.constants.X_OK);
  } catch {
    issues.push(binary + ': ожидается штатный исполняемый файл для этой ОС.');
  }

  try {
    const configPath = path.join(root, 'conf.json');
    if (!stat(configPath)?.isFile()) throw new Error();
    conf = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
    for (const [key, expected] of Object.entries(expectedConfig)) {
      if (conf?.[key] !== expected) issues.push('conf.json: ' + key + ' не совпадает с локальным шаблоном.');
    }
    if(qa && (conf?.['fastdl-host'] || conf?.fqdn))
      issues.push('conf.json: QA не использует внешние адреса загрузки ресурсов.');
  } catch {
    issues.push('conf.json: требуется читаемый файл в формате JSON.');
  }

  // Match the source tree staged by stage-runtime; do not read local dependencies or secrets.
  function compare(rel) {
    const src = path.join(project, rel), dest = path.join(root, rel);
    const expected = stat(src), actual = stat(dest);
    if (expected?.isDirectory() && actual?.isDirectory()) {
      const sourceNames = new Set(fs.readdirSync(src).filter(child => !ignored.test(child)));
      for (const child of sourceNames) compare(path.join(rel, child));
      for (const child of fs.readdirSync(dest)) {
        if (!ignored.test(child) && !sourceNames.has(child)) {
          issues.push(JSON.stringify(path.join(rel, child)) + ': лишний ресурс, которого нет в рабочей копии.');
        }
      }
    } else if (!expected?.isFile() || !actual?.isFile() || expected.size !== actual.size ||
               !fs.readFileSync(src).equals(fs.readFileSync(dest))) {
      issues.push(rel + ': отсутствует или отличается от рабочей копии.');
    }
  }
  if (!stat(path.join(root, 'packages'))?.isDirectory()) issues.push('packages: требуется обычная папка.');
  else {
    compare(path.join('packages', 'rp'));
    if(qa && fs.readdirSync(path.join(root,'packages')).some(child=>child!=='rp'))
      issues.push('packages: выделенная QA-установка допускает только пакет rp.');
  }
  if (stat(path.join(project, 'client_packages'))) compare('client_packages');
  if (stat(path.join(root, 'packages', 'freeroam')) && !stat(path.join(project, 'packages', 'freeroam'))) {
    issues.push('packages/freeroam: исключите демопакет из изолированной тестовой установки.');
  }
  const url=qa?env.REGAL_QA_DATABASE_URL:env.REGAL_TEST_DATABASE_URL;
  if (qa || url) {
    const name=qa?'REGAL_QA_DATABASE_URL':'REGAL_TEST_DATABASE_URL';
    const database=qa?QA_DATABASE:'regal_test';
    try { testConfig(url,conf,qa); }
    catch {
      issues.push(name+': требуется закрытый PostgreSQL на 127.0.0.1, отдельная база '+database+', без параметров.');
    }
    try {
      const entry = path.join(root, 'packages', 'rp', 'index.js');
      const resolved = fs.realpathSync(createRequire(entry).resolve('pg'));
      const relative = path.relative(fs.realpathSync(root), resolved);
      if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw new Error();
    } catch {
      issues.push('pg: драйвер должен разрешаться из packages/rp внутри тестовой установки.');
    }
  }
  return issues;
}

function readTarget(args, tool) {
  const usage = 'Использование: node tools/' + tool + ' [--qa --commit SHA] "папка серверных файлов RAGE:MP"';
  if (args.length === 1 && args[0] === '--help') { console.log(usage); return { status: 0 }; }
  const qa=args[0]==='--qa';
  const expectedSha=qa&&args[1]==='--commit'?args[2]:undefined;
  const positional=qa?args.slice(3):args;
  if (qa&&!expectedSha || positional.length !== 1 || !positional[0] || positional[0].startsWith('-')) { console.error(usage); return { status: 2 }; }
  try {
    const root = path.resolve(positional[0]);
    const env=runtimeEnv(process.env,qa);
    const issues = inspect(root,qa,env);
    let qaProof;
    if(qa&&!issues.length)try{
      const file=path.join(root,'regal-qa-build.json'),info=fs.lstatSync(file);
      if(!info.isFile()||info.size>1024)throw Error();
      const proof=JSON.parse(fs.readFileSync(file,'utf8'));
      qaProof=verifyBuildProof(project,root,proof,expectedSha);
    }catch(_){issues.push('REGAL QA: не подтверждён точный SHA и состав подготовленных ресурсов.');}
    for (const issue of issues) console.error(issue);
    return issues.length ? { status: 1 } : { root,env,port:qa?QA_PORT:localConfig.port,...(qa?{qaProof}:{}) };
  } catch {
    console.error('Не удалось прочитать файлы проекта или установки. Проверьте путь и права чтения.');
    return { status: 1 };
  }
}
if (require.main === module) {
  const target = readTarget(process.argv.slice(2), 'check-runtime.cjs');
  if (target.root) console.log('Локальные файлы и конфигурация 127.0.0.1:'+target.port+' прошли статическую проверку. Запуск и вход в GTA не проверялись.');
  process.exitCode = target.status ?? 0;
}
module.exports = { readTarget, binaryName };
