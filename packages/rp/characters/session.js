'use strict';
const { RuleError, ownerId, requestId, personName, characterId } = require('./domain');
const points=require('./spawns');
const NS = 'regal:characters:';
function install(mp, getStore, spawn, now = Date.now, resolveOwner = ownerId, {spawnSelection=false} = {}) {
  const sessions=new Map(), activeOwners=new Map();
  function send(player, s, status, extra) {
    if (sessions.get(player)!==s) return;
    player.call(NS+'state',[JSON.stringify(Object.assign({status,characters:s.characters}, extra))]);
  }
  function ready(player) {
    if (sessions.has(player)) return;
    const s={owner:null, blocked:null, busy:false, selected:null, characters:[], budget:6, tick:now(), lastHello:-Infinity};
    sessions.set(player,s);
    player.dimension = player.id + 1;
    try {
      s.owner = resolveOwner(player);
      if (activeOwners.has(s.owner)) throw new RuleError('Этот тестовый аккаунт уже подключён.');
      activeOwners.set(s.owner,player);
    } catch (e) { s.blocked=e; }
    player.call(NS+'open',[]);
  }
  function take(s) {
    const t=now();
    s.budget=Math.min(6,s.budget+Math.max(0,t-s.tick)/550); s.tick=t;
    if(s.budget<1) return false;
    s.budget--; return true;
  }
  mp.events.add(NS+'hello', player => {
    const s=sessions.get(player);
    if(!s || s.selected || now()-s.lastHello<1500) return;
    s.lastHello=now(); player.call(NS+'open',[]);
  });
  async function handle(kind,player,args) {
    const s=sessions.get(player); if(!s) return;
    const key=kind!=='list' && typeof args[0]==='string' && /^[a-zA-Z0-9_.:-]{1,64}$/.test(args[0]) ? args[0] : undefined;
    const response=key===undefined ? {} : {requestId:key};
    if (!take(s)) {
      // Bound the outbound reply rate too; the UI has a local retry timeout.
      if (s.lastRate===undefined || now()-s.lastRate>1100) { s.lastRate=now(); send(player,s,'error',Object.assign(response,{message:'Слишком часто. Попробуйте через секунду.'})); }
      return;
    }
    if (s.selected) { send(player,s,'selected',Object.assign(response,{characterId:s.selected})); return; }
    if (s.busy) { send(player,s,'error',Object.assign(response,{message:'Предыдущее действие ещё выполняется.'})); return; }
    s.busy=true;
    try {
      if(s.blocked) throw s.blocked;
      // A client still using the old menu may omit the point and arrive at the airport.
      const choosePoint=kind==='select' && spawnSelection && args.length===3;
      const expected=({list:0,create:3,select:choosePoint?3:2})[kind];
      if(args.length!==expected) throw new RuleError('Обновите меню персонажей и попробуйте ещё раз.');
      if(kind!=='list') requestId(args[0]);
      const first=kind==='create'?personName(args[1]):null;
      const last=kind==='create'?personName(args[2]):null;
      const id=kind==='select'?characterId(args[1]):null;
      const spawnPoint=choosePoint ? args[2] : undefined;
      if(choosePoint && !points.has(spawnPoint))
        throw new RuleError('Выберите доступное место входа.');
      const store=await getStore();
      if(sessions.get(player)!==s) return;
      if(kind==='create') await store.create(s.owner,key,first,last);
      if(kind==='select'){
        const found=await store.select(s.owner,id);
        if(sessions.get(player)!==s) return;
        // One authoritative spawn per connection. No account data comes from CEF.
        player.dimension=0;
        try { spawn(player,found,{owner:s.owner,spawnPoint}); }
        catch(e){ player.dimension=player.id+1; throw e; }
        s.selected=found.id;
        send(player,s,'selected',Object.assign(response,{characterId:found.id}));
      } else {
        const list=await store.list(s.owner);
        if(sessions.get(player)!==s) return;
        s.characters=list;
        send(player,s,'ready',spawnSelection ? {...response,spawnPoints:points.publicPoints()} : response);
      }
    } catch(e) {
      if(!(e instanceof RuleError)) console.error('[Regal] Действие персонажа не выполнено:',kind);
      send(player,s,'error',Object.assign(response,{message:e instanceof RuleError ? e.message : 'Тестовый сервер временно недоступен. Повторите попытку.'}));
    } finally { s.busy=false; }
  }
  for(const kind of ['list','create','select']) mp.events.add(NS+kind,(player,...args)=>handle(kind,player,args));
  mp.events.add('playerQuit',player=>{
    const s=sessions.get(player);
    if(s && activeOwners.get(s.owner)===player) activeOwners.delete(s.owner);
    sessions.delete(player);
  });
  function selectedContext(player){
    const s=sessions.get(player);
    return s && s.selected && !s.blocked ? {owner:s.owner,characterId:s.selected} : null;
  }
  return {ready,selectedContext};
}
module.exports={install};
