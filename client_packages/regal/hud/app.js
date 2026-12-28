'use strict';
(function () {
  const node=id=>document.getElementById(id);
  const scene=node('hud'), panel=node('identity'), ground=node('ground'), id=node('session-id');
  const thirstRow=node('thirst-row'), thirstBar=node('thirst-bar');
  const cashRow=node('cash-row'),cashValue=node('cash-value');
  const label=node('character-name'), online=node('online'), onlineValue=node('online-value');
  const vitals=node('hud-vitals'), location=node('location'), street=node('street'), district=node('district');
  const pin=node('location-pin'), world=node('world-info'), clock=node('game-clock'), date=node('game-date'), worldCurrent=node('world-current');
  const weatherBadge=node('game-weather'), weatherLabel=node('game-weather-label'), weatherIcon=node('game-weather-icon');
  const weather=new Map([
    ['clear',['Ясно','sun']],['cloudy',['Облачно','cloud']],['overcast',['Пасмурно','cloud']],
    ['rain',['Дождь','rain']],['clearing',['Проясняется','cloud']],['storm',['Гроза','storm']],
    ['haze',['Дымка','fog']],['fog',['Туман','fog']],['snow',['Снег','snow']],
    ['blizzard',['Метель','snow']],['changing',['Смена погоды','cloud']]
  ]);
  const instrument=node('instrument'), speed=node('vehicle-speed'), arc=node('gauge-arc'), rpmGauge=node('rpm-gauge'), signals=node('signals');
  const welcome=node('welcome-prompt');
  const courierTask=node('courier-task'),courierAction=node('courier-action');
  const deliveryTask=node('delivery-task'),deliveryAction=node('delivery-action'),deliveryPaid=node('delivery-paid'),deliveryRestored=node('delivery-restored'),deliveryShade=node('delivery-notice-shade');
  if(typeof window!=='undefined'&&document.documentElement?.style){
    const resize=()=>document.documentElement.style.setProperty('--delivery-hud-scale',String(Math.min(window.innerWidth/1440,window.innerHeight/810)));
    resize();window.addEventListener('resize',resize);
  }
  const gear=node('gear'), gearValue=node('gear-value');
  const engine=node('engine-state'), lights=node('light-state'), lock=node('lock-state'), belt=node('belt-state');
  const indicators=['health','armour'].map(key=>({
    key,row:node(key+'-row'),bar:node(key+'-bar'),number:node(key+'-value')
  }));
  let hasIdentity=false, paused=false, radarHidden=false;
  const integer=(n,max,min=0)=>Number.isInteger(n)&&n>=min&&n<=max;
  function show() { scene.hidden=!hasIdentity||paused; }
  function text(el,value) {
    const s=typeof value==='string'?value:'';
    if (el.textContent!==s) el.textContent=s;
    el.hidden=!s;
  }
  function syncVitalsVisibility() {
    // When the native minimap is visible (or unknown), leave its own meters alone.
    vitals.hidden=!radarHidden||indicators.every(({row})=>row.hidden);
    groundVisibility();
  }
  function groundVisibility() { ground.hidden=vitals.hidden&&location.hidden&&thirstRow.hidden&&(!cashRow||cashRow.hidden); }
  function renderCash(value) {
    if(!cashRow||!cashValue)return;
    const valid=hasIdentity&&!paused&&typeof value==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(value)&&Number(value)<=Number.MAX_SAFE_INTEGER;
    // Keep digits exact; group the already validated decimal string without a
    // currency conversion, rounding, fallback zero or optimistic mutation.
    text(cashValue,valid?'$ '+value.replace(/\B(?=(\d{3})+(?!\d))/g,'\u202f'):undefined);
    cashRow.hidden=!valid;
    cashRow.setAttribute?.('data-wide',valid&&value.length>=13?'true':'false');
  }
  function renderVitals(snapshot) {
    for (const {key,row,bar,number} of indicators) {
      const n=snapshot[key], available=integer(n,100);
      row.hidden=!available;
      if (bar.value!==(available?n:0)) bar.value=available?n:0;
      if(number.textContent!==(available?String(n):'')) number.textContent=available?String(n):'';
    }
    thirstRow.hidden=!integer(snapshot.thirst,100);
    thirstBar.value=thirstRow.hidden?0:snapshot.thirst;
    syncVitalsVisibility();
  }
  function setSignal(el,state,words) {
    el.hidden=state===undefined;
    el.setAttribute('aria-label',words||'');
    el.className='signal'+(state===false||state==='off'?'':' active')+(state==='high'?' high':'');
  }
  function renderCar(car) {
    if (!car || !integer(car.speed,1152)) { instrument.hidden=true;return; }
    instrument.hidden=false;
    const displayed=String(car.speed);
    if (speed.textContent!==displayed) {
      speed.textContent=displayed;

    }
    if (integer(car.rpm,100)) {
      rpmGauge.removeAttribute('hidden');
      arc.setAttribute('stroke-dashoffset',String(100-car.rpm));
    } else rpmGauge.setAttribute('hidden','');
    const drivingGear=integer(car.gear,16,1);
    gear.hidden=!drivingGear;gearValue.textContent=drivingGear?String(car.gear):'';
    const isEngine=typeof car.engine==='boolean'?car.engine:undefined;
    const isLocked=typeof car.locked==='boolean'?car.locked:undefined;
    const beams=['off','low','high'].includes(car.lights)?car.lights:undefined;
    setSignal(engine,isEngine,isEngine?'Двигатель работает':'Двигатель выключен');
    setSignal(lights,beams,({off:'Фары выключены',low:'Ближний свет',high:'Дальний свет'})[beams]);
    setSignal(lock,isLocked,isLocked?'Двери заперты':'Двери открыты');
    const belted=typeof car.belted==='boolean'?car.belted:undefined;
    setSignal(belt,belted,belted?'Ремень пристёгнут':'Ремень не пристёгнут');
    signals.hidden=engine.hidden&&lights.hidden&&lock.hidden&&belt.hidden;
  }
  const shortLabel=v=>typeof v==='string'&&v.length<=72?v:undefined;
  function syncWorldVisibility(){
    worldCurrent.hidden=clock.hidden&&weatherBadge.hidden;
    world.hidden=date.hidden&&worldCurrent.hidden;
    pin.hidden=street.hidden&&district.hidden;
    location.hidden=pin.hidden&&world.hidden;
  }
  function renderLocation(value) {
    text(street,shortLabel(value.street));text(district,shortLabel(value.district));
    const time=typeof value.clock==='string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value.clock)?value.clock:undefined;
    text(clock,time);
    text(date,hasIdentity&&!paused&&typeof window!=='undefined'&&window.regalWorldDate?.validWorldDate(value.date)?value.date:undefined);
    const kind=weather.get(value.weather);
    text(weatherLabel,kind?.[0]);
    weatherBadge.hidden=!kind;
    if(kind){
      const hour=time?Number(time.slice(0,2)):null;
      const shape=kind[1]==='sun' && hour!==null && (hour<6 || hour>=20)?'moon':kind[1];
      weatherIcon.setAttribute('href','#weather-'+shape);
    }
    syncWorldVisibility();
  }
  function renderCourier(value,otherPrompt){
    if(!courierTask||!courierAction)return;
    const valid=value&&['pickup','delivery','paid','early'].includes(value.kind)&&typeof value.reward==='string'&&
      /^[1-9][0-9]{0,15}$/.test(value.reward)&&Number(value.reward)<=Number.MAX_SAFE_INTEGER;
    courierTask.hidden=!valid;courierAction.hidden=true;
    if(!valid)return;
    const paid=value.kind==='paid',pickup=value.kind==='pickup',early=value.kind==='early';
    courierTask.dataset.kind=value.kind;
    text(node('courier-title'),paid?'Доставка выполнена':pickup?'Забрать посылку':early?'Ещё рано сдавать посылку':'Доставить посылку');
    const amount=new Intl.NumberFormat('ru-RU').format(Number(value.reward));
    text(node('courier-reward'),paid?'+ $'+amount:'Вознаграждение $'+amount);
    text(node('courier-detail'),paid?'Зачислено наличными':pickup?'Пункт выдачи':early?'Попробуйте чуть позже.':value.route===true?'Маршрут на карте':'');
    const near=!otherPrompt&&!paid&&!early&&value.near===true;
    courierAction.hidden=!near;
    text(node('courier-action-text'),near?(pickup?'Забрать посылку':'Передать посылку'):'');
  }
  function renderProfession(value,otherPrompt){
    if(!deliveryTask||!deliveryAction||!deliveryPaid||!deliveryRestored)return false;
    const batchRestored=value?.kind==='batchRestored',batchSelect=value?.kind==='batchSelect',warehouse=value?.kind==='warehouse',paid=value?.kind==='paid',restored=value?.kind==='restored',early=value?.kind==='early',handoff=value?.kind==='handoff',interrupted=value?.kind==='interrupted',unavailable=value?.kind==='animationUnavailable',recipientUnavailable=value?.kind==='recipientUnavailable',monitorRequired=value?.kind==='monitorRequired',damaged=value?.kind==='damaged',enRoute=value?.kind==='delivery'||early||handoff||interrupted||unavailable||recipientUnavailable||monitorRequired;
    const typeLabel={documents:'Документы',food:'Еда',parcel:'Посылка',fragile:'Хрупкий груз'};
    const receipt=typeof value?.jobId==='string'&&/^[0-9a-f]{32}$/.test(value.jobId)&&typeof value.reward==='string'&&/^[1-9][0-9]{0,15}$/.test(value.reward)&&Number(value.reward)<=Number.MAX_SAFE_INTEGER&&Number.isInteger(value.xp)&&value.xp>=1&&value.xp<=100000;
    const hasBatch=Number.isInteger(value?.total)&&value.total>=3&&value.total<=5&&Number.isInteger(value.paid)&&value.paid>=0&&Number.isInteger(value.expired)&&value.expired>=0&&value.paid+value.expired<=value.total;
    const valid=warehouse||(batchSelect||batchRestored)&&hasBatch&&value.paid+value.expired<value.total||receipt&&(paid||(enRoute||restored)&&typeof value.address==='string'&&value.address.length>=1&&value.address.length<=64&&Object.prototype.hasOwnProperty.call(typeLabel,value.type));
    deliveryTask.hidden=true;deliveryAction.hidden=true;deliveryPaid.hidden=true;deliveryRestored.hidden=true;if(deliveryShade)deliveryShade.hidden=true;
    if(damaged&&typeof value.jobId==='string'&&/^[0-9a-f]{32}$/.test(value.jobId)){
      deliveryTask.hidden=false;deliveryTask.dataset.kind='damaged';
      text(node('delivery-number'),'#'+value.jobId.slice(-6).toUpperCase());
      text(node('delivery-address'),'Посылка повреждена');
      text(node('delivery-detail'),'Без оплаты и XP');
      text(node('delivery-price'),'');node('delivery-track').hidden=true;text(node('delivery-progress'),'');
      return true;
    }
    if(!valid||value?.total!==undefined&&!hasBatch)return false;
    const track=node('delivery-track-fill');if(track?.style)track.style.width=hasBatch?String(100*value.paid/value.total)+'%':'';
    const progress=hasBatch?'Доставлено  '+value.paid+'/'+value.total+(value.expired?'  •  Истекло '+value.expired:''):null;
    if(batchSelect){
      deliveryTask.hidden=false;deliveryTask.dataset.kind='batchSelect';
      text(node('delivery-number'),'');text(node('delivery-address'),'Мой маршрут');
      text(node('delivery-detail'),'Выберите следующий адрес');text(node('delivery-price'),'');
      node('delivery-track').hidden=false;text(node('delivery-progress'),progress);
      const near=!otherPrompt&&value.near===true;deliveryAction.hidden=!near;text(node('delivery-action-text'),near?'Выбрать адрес':'');
      return true;
    }
    if(batchRestored){
      const seconds=value.remainingSeconds,left=value.total-value.paid-value.expired;
      if(!Number.isInteger(seconds)||seconds<=0||seconds>86400)return false;
      deliveryRestored.hidden=false;if(deliveryShade){deliveryShade.dataset.kind='restored';deliveryShade.hidden=false;}
      text(node('delivery-restored-time'),left+(left===1?' посылка':left===5?' посылок':' посылки')+' в инвентаре  •  '+(seconds<60?'Менее 1 мин':'Осталось '+Math.floor(seconds/60)+' мин'));
      const action=!otherPrompt&&value.near===true;node('delivery-restored-action').hidden=!action;text(node('delivery-restored-status'),action?'':'Выберите адрес после остановки');
      return true;
    }
    if(paid){
      const fill=node('delivery-paid-fill');if(fill?.style)fill.style.width=hasBatch?String(100*value.paid/value.total)+'%':'';
      deliveryPaid.hidden=false;if(deliveryShade){deliveryShade.dataset.kind='paid';deliveryShade.hidden=false;}
      text(node('delivery-paid-number'),'ЗАКАЗ #'+value.jobId.slice(-6).toUpperCase()+' ДОСТАВЛЕН');
      text(node('delivery-paid-money'),'+$'+new Intl.NumberFormat('ru-RU').format(Number(value.reward)));
      text(node('delivery-paid-xp'),'+'+value.xp+' XP');
      text(node('delivery-paid-progress'),hasBatch?'Доставлено '+value.paid+' из '+value.total+(value.expired?' • Истекло '+value.expired:''):'Доставлено 1 из 1');text(node('delivery-paid-next'),value.nextBatch===true?'Выберите следующий адрес':value.nextWarehouse===true?'Вернитесь на склад за заказом':'Проверяем следующий заказ');
      return true;
    }
    if(restored){
      const seconds=value.remainingSeconds;
      if(!Number.isInteger(seconds)||seconds<=0||seconds>86400)return false;
      deliveryRestored.hidden=false;if(deliveryShade){deliveryShade.dataset.kind='restored';deliveryShade.hidden=false;}
      text(node('delivery-restored-time'),'1 посылка в инвентаре  •  '+(seconds<60?'Менее 1 мин':'Осталось '+Math.floor(seconds/60)+' мин'));
      const action=!otherPrompt&&value.near===true;
      node('delivery-restored-action').hidden=!action;
      text(node('delivery-restored-status'),action?'':value.route===true?'Маршрут на карте восстановлен':'Маршрут уточняется');
      return true;
    }
    deliveryTask.hidden=false;
    deliveryTask.dataset.kind=value.kind;
    text(node('delivery-number'),warehouse?'':'#'+value.jobId.slice(-6).toUpperCase());
    text(node('delivery-address'),warehouse?'Склад доставки':paid?'Доставка выполнена':value.address);
    const meters=Number.isFinite(value.distance)&&value.distance>=0?Math.round(value.distance):null;
    const detail=warehouse?'Получите заказ на складе':paid?'+'+value.xp+' XP • зачислено наличными':early?'Ещё рано сдавать посылку':handoff?'Передача посылки…':interrupted?'Передача прервана':unavailable?'Передача недоступна':recipientUnavailable?'Получатель недоступен':monitorRequired?'Подвезите служебное ТС':value.near===true&&!value.chooseAddress?'Получатель рядом':hasBatch&&meters!==null?meters+' м по прямой':typeLabel[value.type]+(meters===null?'':' • '+meters+' м по прямой');
    text(node('delivery-detail'),detail);
    text(node('delivery-price'),warehouse?'':(paid?'+ ':'')+'$'+new Intl.NumberFormat('ru-RU').format(Number(value.reward)));
    node('delivery-track').hidden=warehouse;
    text(node('delivery-progress'),warehouse?'Выберите заказ на складе':progress|| (paid?'Доставлено  1/1':'Доставлено  0/1'));
    const near=!otherPrompt&&!paid&&!early&&!handoff&&!interrupted&&!unavailable&&!recipientUnavailable&&!monitorRequired&&value.near===true;deliveryAction.hidden=!near;
    text(node('delivery-action-text'),near?(warehouse?'Выбрать заказ':hasBatch&&value.chooseAddress?'Выбрать адрес':'Передать посылку'):'');
    return true;
  }
  function renderConstruction(v,otherPrompt,otherTask){
    const task=node('construction-task'),action=node('construction-action'),progress=node('construction-progress'),paid=node('construction-paid');
    if(!task||!action||!progress||!paid)return {task:false,action:false};
    task.hidden=action.hidden=progress.hidden=paid.hidden=true;
    const kind=v?.kind;
    const p=kind==='pickup',c=kind==='carrying',b=kind==='building'&&Number.isFinite(v.progress)&&v.progress>=0&&v.progress<=1;
    const errors={tooSoon:'Сначала донеси материал',interrupted:'Работа прервана',animationUnavailable:'Анимация недоступна',activityBusy:'Другая работа активна',busy:'Сначала сдай материал',position:'Вернись к рабочей точке',unavailable:'Не удалось подтвердить действие'};
    const err=kind==='error'&&Object.prototype.hasOwnProperty.call(errors,v.code);
    const receipt=kind==='paid'&&typeof v.reward==='string'&&/^[1-9][0-9]{0,6}$/.test(v.reward)&&Number(v.reward)<=1000000&&integer(v.xp,100000,1);
    if(!otherTask&&(p||c||b||err)){
      task.hidden=false;task.dataset.kind=kind;text(node('construction-step'),p?'01/03':c?'02/03':b?'03/03':'');
      text(node('construction-title'),p?'Забери материалы':c?'Перенеси материал':b?'Выполни работу':errors[v.code]);
      const distance=integer(v.distance,1000000)?'  •  '+v.distance+' м':'';
      text(node('construction-detail'),p?'Склад стройматериалов'+distance:c?'Точка строительства'+distance:b?'Строительная зона'+distance:'Попробуй снова после восстановления');
      if(b&&!otherPrompt){
        const pct=Math.min(100,Math.floor(v.progress*100));progress.hidden=false;
        text(node('construction-percent'),pct+'%');node('construction-progress-fill').style.width=pct+'%';
        node('construction-track').setAttribute?.('aria-valuenow',String(pct));
      }
    }
    if(!otherTask&&receipt){
      paid.hidden=false;text(node('construction-paid-money'),'+$'+new Intl.NumberFormat('ru-RU').format(Number(v.reward)));
      text(node('construction-paid-xp'),'+'+v.xp+' XP');
      text(node('construction-paid-total'),integer(v.completed,2147483647,1)?'Сделано: '+v.completed:'');
      text(node('construction-paid-next'),v.nextPickup===true?'Вернись на склад за материалом.':'Уточняем следующую задачу.');
    }
    const label=!otherPrompt&&(p||c||kind==='offShift')&&v.action==='officeOpen'?'Поговорить с прорабом':
      !otherPrompt&&!otherTask&&p&&v.action==='pickup'?'Взять стройматериалы':
      !otherPrompt&&!otherTask&&c&&v.action==='build'?'Передать материал на точке':'';
    action.hidden=!label;text(node('construction-action-text'),label);
    return {task:!task.hidden||!paid.hidden,action:!!label};
  }
  const decode=raw=>typeof raw==='string'&&raw.length<=2048?JSON.parse(raw):null;
  if (typeof mp==='undefined' || !mp.events) return;
  mp.events.add('regal:hud:draw',raw=>{
    let value;
    try {
      value=decode(raw);
      if(!value || value.v!==1 || !Number.isSafeInteger(value.sessionId) || value.sessionId<0 ||
        (value.name!==undefined && (typeof value.name!=='string' || !value.name.length || value.name.length>49))) throw Error();
    } catch (_) {
      hasIdentity=false;panel.hidden=true;id.textContent='';text(label);text(onlineValue);online.hidden=true;
      renderCash();renderVitals({});renderCar();renderLocation({});renderCourier();renderProfession();renderConstruction();groundVisibility();show();return;
    }
    if(!hasIdentity||id.textContent!==String(value.sessionId)){renderCash();renderCar();text(date);syncWorldVisibility();}
    id.textContent=String(value.sessionId);
    text(label,value.name);
    const count=Number.isSafeInteger(value.online)&&value.online>=0;
    text(onlineValue,count?new Intl.NumberFormat('ru-RU').format(value.online):undefined);
    online.hidden=!count;
    renderVitals(value);
    hasIdentity=true;panel.hidden=false;show();
  });
  mp.events.add('regal:hud:context',raw=>{
    let value;
    try { value=decode(raw)||{}; } catch (_) { value={}; }
    paused=value.paused===true;
    radarHidden=value.radarHidden===true;
    const arrival=value.welcome===true,garage=value.garage===true,office=value.deliveryOffice===true,school=value.schoolOffice===true,dealer=value.dealer===true,refuel=value.refuel===true,fleeca=value.fleeca===true;
    welcome.hidden=!arrival&&!garage&&!office&&!school&&!dealer&&!refuel&&!fleeca;
    if(!welcome.hidden){
      const k=node('near-key'),title=node('near-title'),action=node('near-action');
      if(k&&title&&action){k.textContent=arrival||!garage?'E':'G';title.textContent=arrival?'Пункт прибытия':garage?'Гараж':office?'REGAL DELIVERY':school?'Автошкола':dealer?'Автосалон':refuel?'АЗС':'Fleeca';action.textContent=arrival?'Получить воду':garage?'Открыть гараж':office?'Поговорить с диспетчером':school?'Выбрать категорию':dealer?'Открыть автосалон':refuel?'Открыть меню топлива':'Поговорить с сотрудником';}
    }
    const common=arrival||garage||office||school||dealer||refuel||fleeca;
    const professional=renderProfession(value.delivery,common);
    const builder=renderConstruction(value.construction,common||value.delivery?.near===true,professional);
    renderCourier(professional||builder.task?null:value.courier,common||builder.action);
    renderLocation(value);renderCash(value.cash);
    syncVitalsVisibility();renderCar(hasIdentity?value.vehicle:undefined);show();
  });
}());
