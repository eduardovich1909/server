'use strict';
// A single owner of the DB-mode character modal, never opened by playerReady locally.
(function () {
  const P='regal:characters:', U='regal:ui:';
  let browser=null, ready=false, ownsCursor=false, loadTimer=null;
  function close() {
    const b=browser;
    browser=null; ready=false;
    if (loadTimer!==null) clearTimeout(loadTimer);
    loadTimer=null;
    try { if (b) b.destroy(); }
    finally { if (ownsCursor) mp.gui.cursor.show(false,false); ownsCursor=false; }
  }
  function failed() {
    close();
    mp.gui.chat.push('Regal: экран персонажей не загрузился. Переподключитесь к тестовому серверу.');
  }
  // The server also opens the modal on its own playerReady. This one-shot handshake covers reversed event order.
  let greeted=false;
  mp.events.add('playerReady',()=>{ if (!greeted) { greeted=true;mp.events.callRemote(P+'hello'); } });
  mp.events.add(P+'open',()=>{
    if (browser) return;
    try {
      browser=mp.browsers.new('http://package/regal/characters/index.html');
      if (!mp.gui.cursor.visible) { mp.gui.cursor.show(true,true); ownsCursor=true; }
      // A broken CEF page must not leave the player captured indefinitely.
      loadTimer=setTimeout(()=>{if (browser && !ready) failed();},15000);
    } catch (e) { failed(); }
  });
  mp.events.add('browserLoadingFailed',(which)=>{if (browser && which===browser) failed();});
  mp.events.add(U+'ready',()=>{
    if (!browser || ready) return;
    clearTimeout(loadTimer); loadTimer=null;
    ready=true; mp.events.callRemote(P+'list');
  });
  ['list','create','select'].forEach((action)=>{
    mp.events.add(U+action,(...args)=>{
      if (!browser || !ready || args.length!==({list:0,create:3,select:2})[action]) return;
      if (!args.every(v=>typeof v==='string' && v.length>0 && v.length<=64)) return;
      mp.events.callRemote(P+action,...args);
    });
  });
  mp.events.add(P+'state',(raw)=>{
    if (!browser || !ready || typeof raw!=='string' || raw.length>8192) return;
    let state;try {state=JSON.parse(raw);} catch(e){return;}
    if (!state || !['ready','error','selected'].includes(state.status)) return;
    if (state.status==='selected') {close();return;}
    browser.call(U+'state',raw);
  });
}());
