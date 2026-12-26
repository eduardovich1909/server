'use strict';
// Install before the character modal. RAGE-side server events, not this UI, grant access.
module.exports = function installAuth(mp,focusMenu=()=>{}) {
  const A = 'regal:auth:', U = 'regal:authUi:';
  let browser = null, ready = false, pending = false, ownCursor = false, greeted = false, loadTimer = null;
  function close() {
    const active = browser;
    browser = null; ready = false; pending = false;
    clearTimeout(loadTimer); loadTimer = null;
    try { if (active) active.destroy(); } catch (_) { /* Browser may already be gone. */ }
    finally { focusMenu('auth',false);  if (ownCursor) mp.gui.cursor.show(false, false); ownCursor = false; }
  }
  function failed() {
    close(); mp.gui.chat.push('Regal: экран входа не загрузился. Переподключитесь к серверу.');
  }
  function notify(state) {
    const active=browser;
    if(!active||!ready)return;
    try{active.call(U+'state',JSON.stringify(state));}
    catch(_){if(browser===active)failed();}
  }
  mp.events.add('playerReady', () => { if (!greeted) { greeted = true; mp.events.callRemote(A + 'hello'); } });
  mp.events.add(A + 'open', () => {
    if (browser) return;
    try {
      focusMenu('auth',true);
      browser = mp.browsers.new('http://package/regal/auth/index.html');
      browser.inputEnabled=true; browser.mouseInputEnabled=true;
      if (!mp.gui.cursor.visible) { mp.gui.cursor.show(true, true); ownCursor = true; }
      loadTimer = setTimeout(() => { if (browser && !ready) failed(); }, 15000);
    } catch (_) { failed(); }
  });
  mp.events.add('browserLoadingFailed', which => { if (browser && which === browser) failed(); });
  mp.events.add('regal:characters:open', () => { if (browser) close(); });
  mp.events.add(U + 'ready', () => {
    if (!browser || ready) return;
    clearTimeout(loadTimer); loadTimer = null; ready = true; notify({status:'ready'});
  });
  mp.events.add(U + 'submit', (mode, login, password) => {
    if (!browser || !ready || pending) return;
    if (!['register','login'].includes(mode) || typeof login !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(login) ||
        typeof password !== 'string' || password.length > 256 || Array.from(password).length < 12 ||
        Array.from(password).length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(password)) {
      notify({status:'error',code:'INPUT'}); return;
    }
    pending = true;
    try { mp.events.callRemote(A + 'submit', mode, login, password); }
    catch (_) { pending = false; notify({status:'error',code:'UNAVAILABLE'}); }
  });
  mp.events.add(A + 'state', raw => {
    if (!browser || typeof raw !== 'string' || raw.length > 512) return;
    let data; try { data = JSON.parse(raw); } catch (_) { return; }
    if (!data || typeof data !== 'object') return;
    if (data.status === 'authenticated') { close(); return; }
    if (!ready || !pending || data.status !== 'error') return;
    pending = false;
    notify({status:'error',code:['INVALID','RATE','UNAVAILABLE','INPUT'].includes(data.code) ? data.code : 'INVALID'});
  });
};
