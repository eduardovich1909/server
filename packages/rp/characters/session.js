'use strict';
const { RuleError, ownerId, requestId, personName, characterId } = require('./domain');
const points=require('./spawns');
const NS = 'regal:characters:', CREATION='regal:creation:';
function install(mp, getStore, spawn, now = Date.now, resolveOwner = ownerId, {spawnSelection=false,creationEnabled=false,cashHudAvailable=()=>false,backpackVisualEnabled=false} = {}) {
  const catalog=creationEnabled ? require('../appearance/catalog') : null;
  const sessions=new Map(), activeOwners=new Map();
  function send(player, s, status, extra) {
    if (sessions.get(player)!==s) return;
    player.call(NS+'state',[JSON.stringify(Object.assign({status,characters:s.characters}, extra, status==='selected'&&cashHudAvailable(player)===true?{cashHud:true}:{},status==='selected'&&s.backpackVisualEpoch?{backpackVisualEpoch:s.backpackVisualEpoch}:{}))]);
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
    if(!s || s.selected || s.draft || now()-s.lastHello<1500) return;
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
      if(kind==='create' && catalog) {
        if(s.completed && s.completed.key===key) {
          if(s.completed.first!==first || s.completed.last!==last)
            throw new RuleError('Этот запрос уже обработан с другим именем.');
          showRegistry(player,s,s.completed.id);
          return;
        }
        if(s.draft && (s.draft.key!==key || s.draft.first!==first || s.draft.last!==last))
          throw new RuleError('Сначала завершите или отмените текущее создание.');
        s.draft={key,first,last};
        send(player,s,'draft',{...response,draftId:key,rev:0,look:{...catalog.defaults},options:catalog.choices(),render:catalog.renderCatalog()});
        return;
      }
      if(kind==='select' && s.draft)throw new RuleError('Сначала завершите или отмените создание персонажа.');
      // Refreshing from the registry recovers a draft acknowledgement lost on the way to CEF.
      if(kind==='list' && s.draft)s.draft=null;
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
        s.identity=Object.freeze({owner:s.owner,characterId:found.id});
        if(backpackVisualEnabled===true)try{s.backpackVisualEpoch=require('crypto').randomBytes(16).toString('hex');s.backpackVisualSeq=0;}catch(_){}
        send(player,s,'selected',Object.assign(response,{characterId:found.id}));
      } else {
        const list=await store.list(s.owner);
        if(sessions.get(player)!==s) return;
        s.characters=list;
        send(player,s,'ready',{...response,
          ...(spawnSelection?{spawnPoints:points.publicPoints()}:{}),
          ...(catalog?{creationEnabled:true}:{})});
      }
    } catch(e) {
      if(!(e instanceof RuleError)) console.error('[Regal] Действие персонажа не выполнено:',kind);
      send(player,s,'error',Object.assign(response,{message:e instanceof RuleError ? e.message : 'Тестовый сервер временно недоступен. Повторите попытку.'}));
    } finally { s.busy=false; }
  }
  function showRegistry(player,s,id) {
    if(sessions.get(player)!==s)return;
    try { player.call(CREATION+'close',[]); } catch (_) { /* Retry can recover a lost ack. */ }
    try { player.call(NS+'open',id===undefined?[]:[id]); } catch (_) { /* Durable data is still available on reconnect. */ }
  }
  function draftError(player,s,code,message) {
    if(sessions.get(player)!==s)return;
    const payload={code};
    if(message)payload.message=message;
    try {player.call(CREATION+'error',[JSON.stringify(payload)]);} catch (_) {}
  }
  if(catalog) {
    mp.events.add(NS+'finish',async (player,...args)=>{
      const s=sessions.get(player);
      if(!s || s.blocked || s.selected || s.busy || !take(s))return;
      const [key,raw]=args;
      const draft=s.draft;
      if(!draft || key!==draft.key) {
        if(!draft && s.completed && key===s.completed.key && args.length===2)showRegistry(player,s,s.completed.id);
        else if(draft)draftError(player,s,'INPUT','Черновик создания устарел.');
        return;
      }
      let look;
      try {
        if(args.length!==2 || typeof raw!=='string' || raw.length>1024)throw Error('INPUT');
        look=catalog.validate(JSON.parse(raw));
      } catch (_) {draftError(player,s,'INPUT','Проверьте выбранную внешность.');return;}
      const current=()=>sessions.get(player)===s && s.draft===draft && !s.selected && !s.blocked;
      const canWrite=()=>current() && !draft.cancelRequested;
      s.busy=true;
      draft.finishing=true;
      try {
        const store=await getStore();
        if(!canWrite())return;
        const created=await store.createWithAppearance(s.owner,key,draft.first,draft.last,look,canWrite);
        if(!current() || !created)return;
        s.draft=null;
        s.completed={...draft,id:created.id};
        showRegistry(player,s,created.id);
      } catch(e) {
        if(canWrite())draftError(player,s,e instanceof RuleError?'INPUT':'UNAVAILABLE',
          e instanceof RuleError?e.message:'Не удалось сохранить персонажа. Попробуйте ещё раз.');
      } finally {
        s.busy=false;
        draft.finishing=false;
        if(current() && draft.cancelRequested) {
          s.draft=null;
          showRegistry(player,s);
        }
      }
    });
    mp.events.add(NS+'cancelDraft',(player,...args)=>{
      const s=sessions.get(player);
      if(!s || s.blocked || s.selected || args.length!==1)return;
      const [key]=args;
      if(s.draft && s.draft.key===key) {
        if(s.draft.finishing) {s.draft.cancelRequested=true;return;}
        s.draft=null;
        // Cancel is always possible even if an earlier click exhausted the request budget.
        showRegistry(player,s);
      } else if(!s.busy && !s.draft && s.completed && s.completed.key===key && take(s))showRegistry(player,s,s.completed.id);
    });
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
  function selectedIdentity(player){
    const s=sessions.get(player);
    return s && s.selected && !s.blocked ? s.identity : null;
  }
  function selectedBackpackVisual(player){
    const s=sessions.get(player);
    return s&&s.selected&&!s.blocked&&s.backpackVisualEpoch?{characterId:s.selected,epoch:s.backpackVisualEpoch}:null;
  }
  function publishBackpackVisual(player,id,show,reason){
    const s=sessions.get(player),scope=selectedBackpackVisual(player);
    const allowed=show===true?['server-empty','server-matching','server-unknown','server-candidate-partial','prop-equipped']:show===false?['stowed','model-mismatch','server-foreign']:[];
    if(!scope||scope.characterId!==id||!allowed.includes(reason)||!Number.isSafeInteger(s.backpackVisualSeq)||s.backpackVisualSeq>=Number.MAX_SAFE_INTEGER)return null;
    const frame=Object.freeze({epoch:scope.epoch,sequence:++s.backpackVisualSeq,show,reason});
    try{player.call('regal:backpackVisual:state',[JSON.stringify(frame)]);}catch(_){}
    // Same exact frame may also travel in the correlated inventory reply.
    return sessions.get(player)===s?frame:null;
  }
  return {ready,selectedContext,selectedIdentity,selectedBackpackVisual,publishBackpackVisual};
}
module.exports={install};
