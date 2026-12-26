'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {QA_PORT}=require('../packages/rp/characters/qa-profile');
const {createBuildProof,verifyBuildProof}=require('./qa-build-proof.cjs');
const QA_PROOF='regal-qa-build.json';
const EXCLUDED = /^(?:node_modules|\.git|\.env(?:\..*)?|conf\.json)$/i;

function verifyResource(from) {
  const stat = fs.lstatSync(from);
  if (stat.isSymbolicLink()) throw new Error('Ссылки внутри пакетов не допускаются: ' + path.basename(from));
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(from)) {
      if (!EXCLUDED.test(name)) verifyResource(path.join(from, name));
    }
  } else if (!stat.isFile()) throw new Error('Недопустимый тип ресурса: ' + path.basename(from));
}

function stageRuntime(project, runtime, {qa=false,expectedSha}={}) {
  const source = fs.realpathSync(project);
  const target = fs.realpathSync(runtime);
  if (!fs.statSync(target).isDirectory() || source === target) throw new Error('Укажи отдельную локальную папку RAGE:MP.');
  if(qa){const inside=(a,b)=>{const rel=path.relative(a,b);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
    if(fs.lstatSync(project).isSymbolicLink()||fs.lstatSync(runtime).isSymbolicLink()||inside(source,target)||inside(target,source))throw new Error('QA: требуется отдельная папка без ссылок и вложенности.');}
  if (!['ragemp-server', 'ragemp-server.exe'].some(name => {
    const file = path.join(target, name);
    return fs.existsSync(file) && fs.lstatSync(file).isFile();
  })) throw new Error('Не найден штатный бинарник RAGE:MP.');
  const rawConf = fs.readFileSync(path.join(source, 'conf.example.json'), 'utf8');
  const config = JSON.parse(rawConf);
  if (config.bind !== '127.0.0.1' || config.announce !== false) {
    throw new Error('Подготовка разрешена только для bind 127.0.0.1 и announce=false.');
  }
  const packages = path.join(target, 'packages');
  if (fs.existsSync(packages) && (!fs.lstatSync(packages).isDirectory() || fs.lstatSync(packages).isSymbolicLink())) {
    throw new Error('В RAGE:MP ожидается обычная папка packages.');
  }
  if(qa&&fs.existsSync(packages)&&fs.readdirSync(packages).length)throw new Error('QA: требуется отдельная пустая папка packages.');
  const mappings = [
    { from: path.join(source, 'packages/rp'), to: path.join(packages, 'rp') },
    ...(fs.existsSync(path.join(source, 'client_packages')) ?
      [{ from: path.join(source, 'client_packages'), to: path.join(target, 'client_packages') }] : []),
  ];
  const conf = path.join(target, 'conf.json');
  const proofFile=path.join(target,QA_PROOF);
  for (const file of [conf, ...mappings.map(item => item.to),...(qa?[proofFile]:[])]) {
    if (fs.readdirSync(fs.existsSync(path.dirname(file)) ? path.dirname(file) : target)
      .some(name => name.toLowerCase() === path.basename(file).toLowerCase())) {
      throw new Error(path.relative(target, file) + ' уже существует; подготовь чистую копию рантайма.');
    }
  }
  for (const { from } of mappings) verifyResource(from);
  const proof=qa?createBuildProof(source,expectedSha):null;
  fs.mkdirSync(packages, { recursive: true });
  for (const { from, to } of mappings) {
    fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true, filter: p => !EXCLUDED.test(path.basename(p)) });
  }
  const configText=qa?JSON.stringify({...config,name:'Regal RP • Isolated QA',port:QA_PORT},null,2)+'\n':rawConf;
  fs.writeFileSync(conf, configText, { flag: 'wx' });
  if(qa){verifyBuildProof(source,target,proof,expectedSha);fs.writeFileSync(proofFile,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});}
  return [...mappings.map(({to}) => path.relative(target, to)), 'conf.json',...(qa?[QA_PROOF]:[])];
}

if (require.main === module) {
  try {
    const args=process.argv.slice(2);
    const qa=args[0]==='--qa';
    const expectedSha=qa&&args[1]==='--commit'?args[2]:undefined;
    const positional=qa?args.slice(3):args;
    if(qa&&!expectedSha||positional.length!==1 || positional[0].startsWith('-'))throw new Error('Использование: node tools/stage-runtime.cjs [--qa --commit SHA] "папка чистой копии RAGE:MP"');
    const prepared = stageRuntime(path.join(__dirname, '..'), positional[0],{qa,expectedSha});
    console.log('Подготовлено: ' + prepared.join(', ') + '. Рантайм не запущен.');
  } catch (error) {
    console.error('Подготовка остановлена: ' + error.message);
    process.exitCode = 1;
  }
}
module.exports = { stageRuntime };
