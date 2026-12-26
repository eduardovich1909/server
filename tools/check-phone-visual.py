"""Synthetic, browser-only Garage A / Messages A / Contacts B CEF matrix. No GTA, server, DB or actual player data."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
TARGET=(ROOT/'client_packages/regal/phone/index.html').as_uri()
OUT=Path(os.environ.get('REGAL_VISUAL_OUTPUT','/tmp/regal-phone-garage-a'));OUT.mkdir(parents=True,exist_ok=True)
GEN='a'*32;NS='regal:phoneUI:'
VEHICLE={'model':'sultan','label':'Sultan','registryState':'active'}
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get('REGAL_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
    bare=br.new_page();bare.goto(TARGET);assert bare.locator('#phone').is_hidden();bare.close()
    for w,h in [(1920,1080),(1280,720),(1366,768),(2560,1080)]:
        p=br.new_page(viewport={'width':w,'height':h});errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
        p.add_init_script('window.handlers={};window.sent=[];window.mp={events:{add:(k,v)=>handlers[k]=v},trigger:(...a)=>sent.push(a)}')
        p.goto(TARGET);assert p.locator('#phone').is_hidden();assert p.evaluate('sent')==[]
        p.evaluate("d=>handlers['regal:phoneUI:state']('b'.repeat(32),JSON.stringify(d))",{'kind':'lock','seq':1});assert p.locator('#phone').is_hidden()
        p.evaluate("g=>handlers['regal:phoneUI:bind'](g)",GEN)
        p.evaluate("handlers['regal:phoneUI:bind']('b'.repeat(32))")
        assert p.evaluate("getComputedStyle(document.body).backgroundColor")=="rgba(0, 0, 0, 0)"
        p.evaluate("""night=>{document.body.style.background=night?'#27292c':'#50545b';const m=document.createElement('div');m.textContent='СИНТЕТИЧЕСКИЕ ДАННЫЕ · НЕ GTA';m.style.cssText='position:fixed;left:30px;top:25px;font:12px RegalInter;color:#ccc';document.body.append(m)}""",w in (1920,1280))
        seq=0
        def draw(kind,**data):
            global seq
            seq+=1;p.evaluate("([g,d])=>handlers['regal:phoneUI:state'](g,JSON.stringify(d))",[GEN,{'kind':kind,'seq':seq,**data}])
        def shot(name):p.screenshot(path=str(OUT/f'{name}-{w}x{h}.png'))
        def bounds(sel,x,y,ww,hh):
            b=p.locator(sel).bounding_box();assert b and all(abs(b[k]-v)<=1.6 for k,v in zip(('x','y','width','height'),(x,y,ww,hh))),(sel,w,h,b)
        scale=min(w/1920,h/1080);x=w-(48+410)*scale;y=h-(32+864)*scale
        def fit():
            bounds('#phone',x,y,410*scale,864*scale);bounds('#screen',x+12*scale,y+12*scale,390*scale,844*scale)
            assert p.evaluate("""()=>[...document.images].every(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0)""")
        def world(g,data):
            p.evaluate("([g,d])=>handlers['regal:phoneUI:world'](g,JSON.stringify(d))",[g,data])
        draw('lock');p.evaluate('document.fonts.ready');p.wait_for_function('[...document.images].every(i=>i.complete)');fit();shot('lock')
        world('b'*32,{'clock':'09:05'});assert p.locator('#world-lock-clock').inner_text()=='—:—'
        world(GEN,{'clock':'08:05','date':'26.12.2013','weather':'rain'})
        assert p.locator('#world-lock-clock').inner_text()=='08:05'
        assert p.locator('#world-lock-date').inner_text()=='26.12.2013'
        assert p.locator('#world-lock-weather').inner_text()=='Дождь'
        fit();shot('lock-world');p.locator('#unlock').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'unlock']
        draw('home');fit();assert p.locator('.app:enabled').count()==1
        assert p.locator('#home-button').is_disabled();previous_count=p.evaluate('sent.length');p.locator('#home-button').evaluate('e=>e.click()');assert p.evaluate('sent.length')==previous_count
        # Low-height viewports keep labels legible without expanding the approved app cells.
        assert p.locator('.app').first.evaluate('e=>getComputedStyle(e).fontSize')==('13px' if h<=800 else '10px')
        assert p.locator('#world-home-date').evaluate('e=>getComputedStyle(e).fontSize')==('13px' if h<=800 else '10px')
        assert p.locator('.app').evaluate_all("""apps=>apps.every(e=>{const a=e.getBoundingClientRect(), l=e.lastElementChild.getBoundingClientRect();return l.left>=a.left-.5&&l.right<=a.right+.5&&l.bottom<=a.bottom+.5})""")
        world(GEN,{'clock':'08:06','date':'26.12.2013','weather':'changing'})
        assert p.locator('#world-home-clock').inner_text()=='08:06'
        assert p.locator('#world-home-weather').inner_text()=='Смена погоды'
        assert p.locator('#calendar-preview').is_disabled()
        assert p.locator('#calendar-day').inner_text()=='ДЕК' and p.locator('#calendar-number').inner_text()=='26'
        assert p.locator('#calendar-preview').get_attribute('aria-label')=='Игровая дата 26.12.2013. Календарь — недоступно'
        fit();shot('home-world');world(GEN,{});assert p.locator('#world-home-clock').inner_text()=='—:—'
        assert p.locator('#calendar-day').inner_text()=='—' and p.locator('#calendar-number').inner_text()=='—'
        assert p.locator('#calendar-preview').is_disabled()
        shot('home')
        draw('home',weatherEnabled=True);assert p.locator('.app:enabled').count()==2;p.locator('#open-weather').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'weather']
        draw('weather');fit();assert p.locator('#weather-app').is_visible() and p.locator('#garage').is_hidden()
        world(GEN,{'clock':'08:05','date':'26.12.2013','weather':'rain'});assert p.locator('#weather-condition').inner_text()=='Дождь'
        bounds('.weather-time-card',x+30*scale,y+305*scale,354*scale,116*scale);shot('weather-current')
        world(GEN,{'clock':'08:06','date':'26.12.2013','weather':'changing'});assert p.locator('#weather-condition').inner_text()=='Смена погоды';shot('weather-changing')
        world(GEN,{'clock':'08:06'});assert p.locator('#weather-condition').inner_text()=='Погода недоступна' and p.locator('#weather-time').inner_text()=='08:06' and p.locator('#weather-date').inner_text()=='Дата неизвестна'
        world(GEN,{});assert p.locator('#weather-condition').inner_text()=='Погода недоступна' and p.locator('#weather-time').inner_text()=='—:—';shot('weather-unknown')
        p.locator('#weather-back').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'back']
        draw('home',weatherEnabled=True,calendarEnabled=True);assert p.locator('.app:enabled').count()==3;p.locator('#calendar-preview').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'calendar']
        draw('calendar');fit();assert p.locator('#calendar-app').is_visible() and p.locator('#garage').is_hidden() and p.locator('#weather-app').is_hidden()
        bounds('#calendar-app',x+12*scale,y+12*scale,390*scale,844*scale)
        world(GEN,{'clock':'08:06','date':'11.12.2026'});assert p.locator('#calendar-month-title').inner_text()=='Декабрь 2026'
        assert p.locator('#calendar-grid .calendar-cell').count()==35 and p.locator('#calendar-grid .current').inner_text()=='11'
        bounds('.calendar-month',x+30*scale,y+116*scale,354*scale,29*scale)
        bounds('#calendar-grid .calendar-cell:first-child',x+30*scale,y+178*scale,48*scale,37*scale)
        bounds('.calendar-today',x+30*scale,y+413*scale,354*scale,96*scale);assert p.locator('#calendar-grid .current').get_attribute('aria-current')=='date';shot('calendar-current')
        world(GEN,{'date':'31.12.2013'});assert p.locator('#calendar-grid .calendar-cell').count()==42;bounds('.calendar-today',x+30*scale,y+460*scale,354*scale,96*scale)
        world(GEN,{'date':'01.01.2014'});assert p.locator('#calendar-month-title').inner_text()=='Январь 2014' and p.locator('#calendar-grid .current').inner_text()=='1';shot('calendar-rollover')
        world(GEN,{'date':'29.02.2000'});assert p.locator('#calendar-month-title').inner_text()=='Февраль 2000' and p.locator('#calendar-grid .current').inner_text()=='29';shot('calendar-leap')
        world(GEN,{'date':'31.02.2000'});assert p.locator('#calendar-grid').is_hidden() and p.locator('#calendar-grid .calendar-cell').count()==0 and p.locator('#calendar-today-title').inner_text()=='Игровая дата недоступна';shot('calendar-unknown')
        p.locator('#calendar-back').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'back']
        draw('home',weatherEnabled=True,calendarEnabled=True);p.locator('#open-garage').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'garage']
        draw('loading');fit();bounds('.categories',x+30*scale,y+116*scale,354*scale,44*scale);shot('loading')
        # The sole row fills its scroll viewport; keyboard focus must be
        # drawn inside the card, not clipped by .rows on all four edges.
        draw('list',vehicles=[VEHICLE],hasMore=False,remainingMs=8000)
        p.locator('#back').focus();p.keyboard.press('Tab')
        focused=p.locator('.rows .card').first
        assert focused.evaluate('e=>e===document.activeElement&&e.matches(":focus-visible")')
        assert focused.evaluate('e=>{const s=getComputedStyle(e);return s.outlineStyle==="solid"&&parseFloat(s.outlineWidth)>=2&&parseFloat(s.outlineOffset)<=-parseFloat(s.outlineWidth)}')
        shot('garage-card-focus')
        p.keyboard.press('Enter');assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'inspect',0]
        draw('list',vehicles=[VEHICLE,{'model':'blista','label':'Blista','registryState':'unknown'}],hasMore=True,remainingMs=8000);fit();bounds('.card:first-child',x+30*scale,y+199*scale,354*scale,98*scale);assert p.locator('.car-name').all_inner_texts()==['Sultan','Blista'];shot('list');p.locator('.card').first.click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'inspect',0]
        draw('detail',vehicle=VEHICLE,remainingMs=8000);fit();bounds('.inline',x+30*scale,y+307*scale,354*scale,254*scale);assert p.locator('button:enabled').filter(has_text='Доставить').count()==0;shot('detail');p.locator('#close-detail').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'back']
        # No new visual state: preserve scroll only on the exact direct
        # detail return, reset on a fresh page or read.
        page=[VEHICLE]*25
        draw('list',vehicles=page,hasMore=True,remainingMs=8000)
        p.locator('#rows').evaluate('(e)=>e.scrollTop=1500')
        p.locator('#rows .card').nth(15).click()
        old_scroll=p.locator('#rows').evaluate('(e)=>e.scrollTop');assert old_scroll>0
        draw('detail',vehicle=VEHICLE,remainingMs=8000);p.locator('#close-detail').click()
        draw('list',vehicles=page,hasMore=True,remainingMs=8000)
        assert p.locator('#rows').evaluate('(e)=>e.scrollTop')==old_scroll
        p.locator('#next').click()
        draw('loading');draw('list',vehicles=[VEHICLE],hasMore=False,remainingMs=8000)
        assert p.locator('#rows').evaluate('(e)=>e.scrollTop')==0
        draw('list',vehicles=[],hasMore=False,remainingMs=8000);assert p.locator('#message-title').inner_text()=='Нет личного транспорта';shot('empty')
        draw('error');assert p.locator('#message-title').inner_text()=='Транспорт недоступен';shot('unknown');p.locator('#retry').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'refresh']
        draw('routePending',vehicle=VEHICLE,remainingMs=8000);fit();bounds('#selected .card',x+30*scale,y+199*scale,354*scale,98*scale);bounds('#route-status-refresh',x+30*scale,y+496*scale,354*scale,46*scale);assert p.locator('#route-status-title').inner_text()=='Проверяем маршрут…';assert p.locator('#route-status-refresh').is_disabled() and p.locator('#back').is_disabled() and p.locator('#home-button').is_disabled();shot('garage-route-pending')
        draw('routeUnknown',vehicle=VEHICLE,remainingMs=8000);fit();assert p.locator('#route-status-title').inner_text()=='Результат неизвестен';assert 'Не запрашивайте маршрут повторно' in p.locator('#route-status-copy').inner_text();assert p.locator('#route-status-refresh').is_enabled();shot('garage-route-unknown')
        draw('routeUnknown',vehicle=None,remainingMs=1);assert p.locator('#selected .ownership').inner_text()=='Принадлежность —';assert p.locator('#selected .car-name').inner_text()=='Автомобиль';p.locator('#route-status-refresh').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'refresh']
        draw('home',messagesEnabled=True);assert p.locator('.app:enabled').count()==2;p.locator('#open-messages').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'messages']
        def message_notice(title,copy,dim,refresh=False):
            assert p.locator('#messages-notice-title').inner_text()==title
            assert p.locator('#messages-notice-copy').inner_text()==copy
            bounds('#messages-notice-title',x+12*scale,y+368*scale,390*scale,26*scale)
            bounds('#messages-notice-copy',x+12*scale,y+403*scale,390*scale,18*scale)
            bounds('#messages-tools',x+39*scale,y+779*scale,336*scale,48*scale)
            assert p.locator('#messages-tools button:disabled').count()==2
            assert p.locator('#messages-tools').evaluate("e=>getComputedStyle(e).opacity")==('0.45' if dim else '1')
            assert p.locator('#messages-refresh').is_visible()==refresh
            if refresh:
                bounds('#messages-refresh',x+136*scale,y+437*scale,142*scale,42*scale)
                assert p.locator('#messages-refresh').is_enabled()
        draw('messagesLoading');message_notice('Загрузка сообщений…','Ожидаем данные сервера.',True);shot('messages-loading')
        message=dict(text='Пример входящего сообщения',timestamp='2026-12-26T03:00:00.000Z',direction='incoming')
        outgoing=dict(text='Пример исходящего',timestamp='2026-12-26T03:02:00.000Z',direction='outgoing')
        draw('threads',threads=[dict(nickname='Контакт 01',unread=True,**message),dict(nickname='Контакт 02',unread=False,**outgoing),dict(nickname='Контакт 03',unread=None,**message)],hasOlder=True,remainingMs=8000);fit();assert p.locator('.unread-dot').count()==1;bounds('.thread-row:first-child .thread-avatar',x+38*scale,y+141*scale,45*scale,45*scale);shot('messages-list');p.locator('.thread-row').first.click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'thread',0]
        draw('dialogue',nickname='Контакт 01',messages=[outgoing,message],hasOlder=True,remainingMs=8000);fit();bounds('#dialogue-avatar',x+177*scale,y+70*scale,60*scale,60*scale);assert p.locator('#message-composer button').is_disabled();assert p.locator('.bubble').all_inner_texts()==[message['text'],outgoing['text']];shot('messages-dialogue')
        draw('threads',threads=[],hasOlder=False,remainingMs=8000);message_notice('Пока нет сообщений','Подтверждённый список пуст.',False);shot('messages-empty')
        draw('messagesError');assert p.locator('#message-history').inner_text()=='';message_notice('Не удалось загрузить','Проверьте подключение.',True,True);shot('messages-unknown');p.locator('#messages-refresh').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'messagesRefresh']
        draw('threads',threads=[dict(nickname='Контакт 01',unread=True,**message)],hasOlder=False,remainingMs=8000,composeEnabled=True);assert p.locator('#open-compose').is_enabled();p.locator('#open-compose').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'compose']
        def compose_bounds():
            bounds('#compose-recipient',x+28*scale,y+128*scale,358*scale,44*scale);bounds('#message-composer',x+39*scale,y+789*scale,336*scale,40*scale);bounds('#message-send',x+270*scale,y+794*scale,99*scale,30*scale)
        draw('compose',nickname=None,sendEnabled=False,remainingMs=8000);compose_bounds();assert p.locator('#message-input').is_disabled();assert p.locator('#message-send').is_disabled();assert p.locator('#compose-name').inner_text()=='Контакт не подтверждён';shot('messages-compose-unverified')
        draw('compose',nickname='Контакт 01',sendEnabled=True,remainingMs=8000);compose_bounds();assert p.locator('#message-send').is_disabled();p.locator('#message-input').fill(' ');assert p.locator('#message-send').is_disabled();p.locator('#message-input').fill('Ж'*1025);assert p.locator('#message-send').is_disabled()
        text='Привет, мир!\n'+'Ж'*1000;p.locator('#message-input').fill(text);assert p.locator('#message-send').is_enabled();assert p.locator('#message-input').evaluate('e=>e.scrollHeight>e.clientHeight');shot('messages-compose-ready');p.locator('#message-send').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'sendMessage',text];assert p.locator('#message-send').is_disabled()
        draw('dialogue',nickname='Контакт 01',messages=[],hasOlder=False,remainingMs=8000,sendEnabled=True);assert p.locator('#dialogue-empty').is_visible();assert p.locator('#message-send').is_disabled();shot('messages-dialogue-empty')
        draw('dialogue',nickname='Контакт 01',messages=[message],hasOlder=False,remainingMs=8000,sendEnabled=True);p.locator('#message-input').fill('Текст для отправки');assert p.locator('#message-send').is_enabled();shot('messages-dialogue-ready')
        draw('dialoguePending',nickname='Контакт 01',messages=[message],draft='Текст для отправки',remainingMs=8000);assert p.locator('#message-send').is_disabled() and p.locator('#dialogue-back').is_disabled();assert p.locator('.draft-status').inner_text()=='Подтверждаем отправку…';assert p.locator('.message-check').count()==0;shot('messages-pending')
        draw('dialogueUnknown',nickname='Контакт 01',messages=[outgoing,message],draft='Новый текст сообщения',remainingMs=8000);assert p.locator('#message-send').is_disabled() and p.locator('#home-button').is_disabled();assert p.locator('.draft-status').inner_text()=='Результат неизвестен';assert p.locator('.draft-bubble .bubble').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(23, 23, 25)';assert p.locator('.message-check').is_enabled();bounds('.message-check',x+262*scale,p.locator('.message-check').bounding_box()['y'],124*scale,34*scale);shot('messages-recovery');p.locator('.message-check').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'recoverMessage']
        draw('dialoguePending',nickname='Контакт 01',messages=[],draft=text,checking=True,remainingMs=8000);assert p.locator('.draft-status').inner_text()=='Проверяем результат…';assert p.locator('#message-history').evaluate('e=>e.scrollHeight>e.clientHeight');shot('messages-recovery-checking')
        draw('dialogue',nickname='Контакт 01',messages=[dict(text='Новый текст сообщения',direction='outgoing',timestamp=outgoing['timestamp']),outgoing,message],hasOlder=False,remainingMs=8000,sendEnabled=True,refreshEnabled=True);assert p.locator('.outgoing .bubble').last.inner_text()=='Новый текст сообщения';assert p.locator('.draft-bubble').count()==0;shot('messages-recovered');p.locator('#dialogue-refresh').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'dialogueRefresh']
        draw('home',messagesEnabled=True,contactsEnabled=True);assert p.locator('.app:enabled').count()==3;p.locator('#open-contacts').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contacts']
        draw('contactsLoading');fit();assert p.locator('#contact-notice-title').inner_text()=='Загрузка контактов…';shot('contacts-loading')
        draw('contacts',contacts=[],remainingMs=8000);assert p.locator('#contact-notice-title').inner_text()=='Нет контактов';shot('contacts-empty');p.locator('#contacts-plus').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactNoTarget']
        draw('contactNoTarget');assert p.locator('#contact-notice-title').inner_text()=='Добавление недоступно';shot('contacts-no-target');p.locator('#contact-main-action').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactDone']
        long_name='Ж'*95+'а'
        names=['Алекс Миллер','Борис Денисов',long_name]
        draw('contacts',contacts=names,remainingMs=8000);fit();bounds('#contacts-search',x+28*scale,y+134*scale,358*scale,48*scale);bounds('#contacts-list .contact-row:first-child .thread-avatar',x+28*scale,y+232*scale,45*scale,45*scale)
        assert p.locator('#contacts-list .contact-name').all_inner_texts()==names;shot('contacts-list')
        sent_count=p.evaluate('sent.length');p.locator('#contacts-search').fill('БОРИС');assert p.locator('#contacts-list .contact-name').all_inner_texts()==[names[1]];assert p.evaluate('sent.length')==sent_count;shot('contacts-search')
        p.locator('#contacts-search').fill('Нет в книге');assert p.locator('#contact-notice-title').inner_text()=='Ничего не найдено';assert p.evaluate('sent.length')==sent_count;shot('contacts-no-match')
        p.locator('#contacts-search').fill('БОРИС');p.locator('#contacts-list .contact-row').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactRemove',1]
        def contact_sheet(recovery=False):
            bounds('#contact-sheet',x+24*scale,y+432*scale,366*scale,383*scale);bounds('#contact-dim',x+12*scale,y+57*scale,390*scale,770*scale)
            bounds('#contact-sheet-primary',x+40*scale,y+(602 if recovery else 648)*scale,334*scale,48*scale)
            bounds('#contact-sheet-cancel',x+40*scale,y+(660 if recovery else 706)*scale,334*scale,48*scale)
            assert p.locator('#contact-background').get_attribute('inert') is not None
        draw('contactConfirm',contacts=names,nickname=names[1],operation='remove',remainingMs=8000);contact_sheet();assert p.locator('#contact-sheet-primary').inner_text()=='Удалить';assert p.locator('#contact-sheet-target .contact-name').inner_text()==names[1];shot('contacts-remove');p.locator('#contact-sheet-cancel').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactCancel']
        draw('contacts',contacts=names,remainingMs=8000);p.locator('#contacts-search').fill(long_name[-3:]);row=p.get_by_role('button',name='Удалить из контактов: '+long_name,exact=True);assert row.count()==1;assert row.get_attribute('title')==long_name;row.click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactRemove',2]
        draw('contactConfirm',contacts=names,nickname=long_name,operation='remove',remainingMs=8000);contact_sheet()
        full=p.locator('#contact-sheet-target .contact-name');assert full.inner_text()==long_name;assert full.get_attribute('aria-label')==long_name;assert full.get_attribute('tabindex')=='0'
        assert full.evaluate("e=>{const b=e.getBoundingClientRect(),t=document.getElementById('contact-sheet-target').getBoundingClientRect(),a=document.getElementById('contact-sheet-primary').getBoundingClientRect();return b.top>=t.top&&b.bottom<=t.bottom&&b.left>=t.left&&b.right<=t.right&&b.bottom<a.top&&e.scrollWidth<=e.clientWidth&&e.scrollHeight>e.clientHeight}")
        full.focus();full.evaluate("e=>e.scrollTop=e.scrollHeight");assert full.evaluate('e=>e.scrollTop>0');shot('contacts-long-confirm');p.locator('#contact-sheet-cancel').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactCancel']
        draw('contactConfirm',contacts=[],nickname=names[0],operation='add',remainingMs=8000);contact_sheet();assert p.locator('#contact-sheet-primary').inner_text()=='Добавить';shot('contacts-add');p.locator('#contact-sheet-primary').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactApply']
        draw('contactPending');assert p.locator('#contact-main-action').is_disabled();assert p.locator('#contacts-back').is_disabled();assert p.locator('#home-button').is_disabled();shot('contacts-pending')
        draw('contactRecovery',reason='stale',contacts=names,remainingMs=8000);contact_sheet(True);assert p.locator('#contact-sheet-primary').inner_text()=='Обновить';shot('contacts-stale')
        draw('contactRecovery',reason='unknown',contacts=names,remainingMs=8000);contact_sheet(True);shot('contacts-unknown');p.locator('#contact-sheet-primary').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'contactRefresh']
        draw('contactsError');assert p.locator('#contact-notice-title').inner_text()=='Не удалось загрузить';shot('contacts-error')
        draw('contactUnavailable');assert p.locator('#contact-notice-title').inner_text()=='Не удалось изменить список';shot('contacts-unavailable')
        draw('contacts',contacts=[names[0]],remainingMs=8000);assert p.locator('#contacts-list .contact-name').all_inner_texts()==[names[0]];shot('contacts-refreshed')
        # Isolated presentation fixture, not a reachable Settings route nor an accepted storage provider.
        draw('home');assert p.locator('#settings-app').is_hidden();assert p.get_by_role('button',name='Настройки — недоступно',exact=True).is_disabled()
        draw('loading');p.evaluate("document.getElementById('garage').hidden=true")
        sent_count=p.evaluate('sent.length')
        p.evaluate("window.settingsLease={};window.settingsCurrent=true;window.settingsView=regalPhoneSettingsView.createSettingsView({accepted:true,current:l=>settingsCurrent&&l===settingsLease,document,lease:settingsLease})")
        def settings_fixture(seq,kind,**extra):
            assert p.evaluate("d=>settingsView.present(settingsLease,JSON.stringify(d))",{'seq':seq,'kind':kind,**extra})
        settings_fixture(1,'ready',brightness=75);fit();bounds('.settings-brightness',x+30*scale,y+116*scale,354*scale,182*scale);assert p.locator('#settings-value').inner_text()=='75%'
        assert p.locator('#settings-back').is_disabled();assert p.locator('#settings-ready-thumb').is_visible();assert p.locator('#settings-pending-thumb').is_hidden();shot('settings-ready')
        settings_fixture(2,'pending',brightness=75);assert p.locator('#settings-status').inner_text()=='Сохранение…';assert p.locator('#settings-pending-thumb').is_visible();shot('settings-pending')
        settings_fixture(3,'unknown');assert p.locator('#settings-value').inner_text()=='—';assert p.locator('#settings-fill').is_hidden();assert p.locator('#settings-ready-thumb').is_hidden();assert p.locator('#settings-pending-thumb').is_hidden();shot('settings-unknown')
        assert p.evaluate('sent.length')==sent_count and p.locator('#screen').evaluate('e=>getComputedStyle(e).filter')=='none'
        p.evaluate('settingsCurrent=false;settingsView.pulse(settingsLease)');assert p.locator('#settings-app').is_hidden()
        # Actual CEF handler path with synthetic opt-in: ordinary frame is inert, input emits only hint.
        def settings_frame(channel, frame_seq, kind, **data):
            p.evaluate("([g,s,id,d])=>handlers['regal:phoneUI:settingsFrame'](g,s,id,JSON.stringify(d))",[GEN,seq,channel,{'seq':frame_seq,'kind':kind,**data}])
        draw('home');settings_frame(1,1,'ready',brightness=50);assert p.locator('#settings-app').is_hidden();assert p.locator('#screen').evaluate('e=>getComputedStyle(e).filter')=='none'
        draw('home',settingsEnabled=True);assert p.locator('#open-settings').is_enabled();p.locator('#open-settings').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'settings']
        settings_frame(1,1,'ready',brightness=100);fit();assert p.locator('#settings-range').is_enabled() and p.locator('#settings-range').is_visible();assert p.locator('#settings-value').inner_text()=='100%';shot('qa-settings-ready')
        p.locator('#settings-range').focus();p.locator('#settings-range').press('Home');assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'settingsHint',1,1,50]
        assert p.locator('#settings-value').inner_text()=='100%' and p.locator('#screen').evaluate('e=>e.style.filter')=='brightness(1)'
        settings_frame(1,2,'pending',brightness=50);assert p.locator('#settings-range').is_disabled();assert p.locator('#screen').evaluate('e=>e.style.filter')=='brightness(1)';shot('qa-settings-pending')
        settings_frame(1,3,'ready',brightness=50);assert p.locator('#screen').evaluate('e=>e.style.filter')=='brightness(0.5)';assert p.locator('#phone').evaluate('e=>e.style.filter')=='';shot('qa-settings-observed')
        settings_frame(1,4,'unknown');assert p.locator('#settings-value').inner_text()=='—' and p.locator('#screen').evaluate('e=>e.style.filter')=='';shot('qa-settings-unknown')
        p.locator('#settings-back').click();assert p.evaluate('sent.at(-1)')==[NS+'action',GEN,seq,'settingsClose',1]
        p.evaluate("([g,s])=>handlers['regal:phoneUI:settingsClose'](g,s,1)",[GEN,seq]);assert p.locator('#home').is_visible() and p.locator('#settings-app').is_hidden()
        p.evaluate("g=>handlers['regal:phoneUI:hide'](g)",GEN);assert p.locator('#phone').is_hidden();assert not errors,errors;p.close()
    br.close()
print('phone matrix OK:',OUT)
