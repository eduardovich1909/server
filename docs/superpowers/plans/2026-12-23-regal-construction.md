# REGAL CONSTRUCTION Implementation Plan

**Goal:** Утверждённая простая работа строителя.
**Architecture:** Существующие character row lock, cash ledger и
диспетчеризация; закрытый собственный домен смены/материала, затем
нативный адаптер и CEF.
**Spec:** [2026-12-23-regal-construction-design.md](../specs/2026-12-23-regal-construction-design.md)

## Срез 1: домен
- [x] Сначала тесты миграции 55, смены, одного задания, точек, сроков,
  proof, точной оплаты, replay и отчёта.
- [x] `packages/rp/jobs/construction.js`: explicit prepare, start/active/end
  shift; pickup/active/prepareBuild/finish task; server-only callbacks.
- [x] `jobs/active-work.js`: общие проверки активных профессий только под
  существующим lock; курьерский start и автошкола не проходят при
  активной строительной смене. Отсутствие миграции 55 безопасно.
- [x] DB гонки + CI реального PostgreSQL на новой одноразовой базе,
  общий тест/Node14, флаг false, обновление docs.

## Следующие отдельные срезы
- [x] Внутренний нативный адаптер: точный статический прораб, серверные точки,
  события start/end/pickup/build/sync, обязательный общий lease, таймер
  hammering и повторная проверка перед оплатой. Только отдельный профиль;
  не регистрируется в boot до prop/формы/CEF.
- [x] Интегрировать серверный адаптер с закрытым boot и одним координатором;
  проверить совмещённую конфигурацию и отсутствие конфликтов.
- [ ] Единый F3 directory, нативный E и GPS; клиентский bridge и CEF.
- [x] Служебная одежда и каска в общем uniform layer: только явный комплект,
  из сохранённой смены, восстановление одежды/головного убора и native readback;
  false-флаг, реальный набор и пустой prop ещё проверить в GTA.
- [x] Серверное состояние визуального prop материала: строгий каталог без
  дефолтов, подтверждённое задание, 10-секундный visual lease, отзыв при
  оплате/смерти/expiry, recovery/vehicle/dimension, флаг false.
- [x] Внутренний клиентский native prop при стриминге: локальная модель, delayed attach
  к кисти 57005, проверка attachment, без коллизий, cleanup/heartbeat.
  Только визуал, не proof для экономики.
- [ ] Подключение renderer в bundle и реальные GTA-пробы модели/offset/streaming.
- F3 shared directory, CEF 8 состояний, компактный игровой HUD,
  совместное управление фокусом; визуальная матрица Figma.
- Прогрессия и тарификация на подтверждённых данных; нативная проверка
  и баланс в отдельной копии. Ни один непроверенный режим не активировать.

### Срез renderer (внутренний, до boot)
- Тест `test/construction-material-client.test.cjs` через реальную
  регистрацию событий модуля; native doubles только для API RAGE.
- `client_packages/regal/construction-material-client.js` экспортирует
  install(mp, now, schedule). Exact synced JSON и только текущая entity;
  ограниченный список 64 players, WeakMap последних lease, 100 ms pulse,
  attach не раньше 150 ms, проверка pool, handle, bone index, collision,
  readback attachment и только затем reveal. При смене контекста/expiry/
  stream-out скрыть и уничтожить собственный объект, повторить неясный
  destroy, не создавать второй. Не продлевать одинаковый heartbeat.
- Проверить неверные payload/model, stale heartbeat, stream-out/in,
  смену handle, смерть/vehicle/dimension, auth reset, отказы native API.
- Пока не добавлять в boot/bundle; в следующем срезе подключить общий
  profile. Никаких RPC, выдачи или оплаты, только native visual.

### Срез закрытого серверного профиля
- `construction-profile.js` validates the standalone or already validated
  shared delivery/school profile; rejects partial mixed flags, QA/trial,
  overlap of foreman, pickup, sites with spawn, garage, delivery destinations,
  school kiosks/checkpoints and all fleet bays. Exact same-dimension 3D
  clearance >6m for interactions, >10m for vehicle areas/checkpoints.
- `construction-session.options(env,config,shared=false)` permits the mixed
  mode only through explicit shared marker, still needs closed DB profile.
- `packages/rp/index.js` registers construction only if valid; mixed setup
  requires actual shared coordinator, active office/warehouse/transport/school.
  Standalone uses same coordinator implementation, no second fleet. Spawn
  announcement after selected context, uniform reapply after appearance,
  material restore. Existing delivery/school behavior unchanged when builder
  disabled/invalid. No UI, no automatic activation, no player DB.
- Extend real boot fixture in delivery-profile.test.cjs; prove shared exam
  and delivery block builder and active construction blocks both, valid
  shift/task/build/payout. Test coordinate rejection and standalone validity.
- Next bounded slice: F3 directory, passive client renderer bundle and
  context E/GPS, then CEF. No claims of native GTA acceptance.

### F3 directory slice
- Server construction `directory(p)` only if selected, alive, exact foreman,
  same dimension; one shared `regal:jobs:request` via courier directory with
  dynamic construction provider; standalone uses same listing function, no
  duplicate school handler. Optional uniform boolean reflects real configured kit.
- Client validates at most two known unique job IDs, keeps courier no-arg
  navigation compatibility, routes construction via exact string ID only,
  current snapshot and dimension; existing school category contract unchanged.
- CEF existing jobs screen adds profession switch (only when both present) and
  builder view based on approved Figma 2:9. No fake raster/background, native
  GTA map fallback, Inter and #D6293E. Existing courier view keeps lime and map.
  Read-only browser screenshots of standalone/mixed at four sizes, test actual
  buttons with mocked bridge; no real GTA claim.
- Next: actual E/GPS construction client adapter and renderer registration,
  then foreman/HUD/report CEF; flags remain false.

### Client session slice
- Internal installConstruction(mp, isMenuOpen, now) exposes sample, near,
  interact, choose(start/end), closeOffice/closeReport, no raw CEF IDs or
  coordinates. Correlate each request, validate shift/task/receipt/report,
  bounded timestamps and task expiry; rejected or ambiguous results recover
  through sync only. Near needs on-foot, dimension, health, free controls.
- Foreman offer bounded 30s and only ends a ready shift without active task.
  Server-confirmed building duration, no fake payment or report. Dedicated
  blip is destroyed on invalid context, expiry and receipt; no global waypoint.
- Client bundle includes bridge (not installed until CEF/input available);
  passive material renderer is installed only with native addDataHandler.
  Test packaged startup in both native capability modes and test adapter with
  native doubles, stale/malformed results, refusal, death and reconnect.
- Next: approved foreman start/active/report frames 2:41, 3:2, 2:132;
  then HUD, single E, complete end-to-end closed scenario. No release flags.

### Foreman and report CEF slice
- Implement accepted Figma 2:41 / 3:2 / 2:132 in vanilla CEF: transparent
  world, red, Inter, actual total XP instead of unimplemented rank threshold,
  conditional uniform status, server-confirmed report. Only start/end/close.
- Wrap existing session once; project only presentation data; validate
  zero-argument CEF events/readiness, pending/expiry/context, own focus,
  closed-modal late replies cannot reopen. Bundle but do not wire E until
  HUD is ready. Explicitly inject same construction-client factory in entry.
- Test real adapter event exchange and browser four resolutions. Archive
  comparison frames. Next HUD 2:67/2:84/2:101/2:121 + single native E and
  common HUD sampling, then closed scenario acceptance. No live flags.

### HUD and entry integration
- Figma 2:67/2:84/2:101/2:121: existing HUD, right compact phase task,
  bottom contextual E, building progress, durable receipt. No new browser
  for passive HUD, no fake world, no static values/time or quotas.
- Aggregate paid count in trusted shift snapshot; hide missing count and
  do not infer payment from animation percentage. Projection without raw IDs.
- Real bundled office/session with explicit factory; one E, exact fresh
  rendered action and live proximity, suppress with higher-priority
  interactions, clear on focus/HUD loss. Existing delivery style unchanged.
- Verify bundle VM and all four browser states at four sizes; document
  absence of actual GTA. Next: unified closed client/server/DB integration
  and configuration preflight, manual acceptance/balance.
