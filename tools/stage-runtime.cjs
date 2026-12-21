'use strict';

const fs = require('node:fs');
const path = require('node:path');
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

function stageRuntime(project, runtime) {
  const source = fs.realpathSync(project);
  const target = fs.realpathSync(runtime);
  if (!fs.statSync(target).isDirectory() || source === target) throw new Error('Укажи отдельную локальную папку RAGE:MP.');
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
  const mappings = [
    { from: path.join(source, 'packages/rp'), to: path.join(packages, 'rp') },
    ...(fs.existsSync(path.join(source, 'client_packages')) ?
      [{ from: path.join(source, 'client_packages'), to: path.join(target, 'client_packages') }] : []),
  ];
  const conf = path.join(target, 'conf.json');
  for (const file of [conf, ...mappings.map(item => item.to)]) {
    if (fs.readdirSync(fs.existsSync(path.dirname(file)) ? path.dirname(file) : target)
      .some(name => name.toLowerCase() === path.basename(file).toLowerCase())) {
      throw new Error(path.relative(target, file) + ' уже существует; подготовь чистую копию рантайма.');
    }
  }
  for (const { from } of mappings) verifyResource(from);
  fs.mkdirSync(packages, { recursive: true });
  for (const { from, to } of mappings) {
    fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true, filter: p => !EXCLUDED.test(path.basename(p)) });
  }
  fs.writeFileSync(conf, rawConf, { flag: 'wx' });
  return [...mappings.map(({to}) => path.relative(target, to)), 'conf.json'];
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('Использование: node tools/stage-runtime.cjs "папка чистой копии RAGE:MP"');
    const prepared = stageRuntime(path.join(__dirname, '..'), process.argv[2]);
    console.log('Подготовлено: ' + prepared.join(', ') + '. Рантайм не запущен.');
  } catch (error) {
    console.error('Подготовка остановлена: ' + error.message);
    process.exitCode = 1;
  }
}
module.exports = { stageRuntime };
