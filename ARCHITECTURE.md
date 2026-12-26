# Архитектура и технический аудит Regal RP

## 26.12 19:06 — локальная погода и закрытые проекции

Weather B использует существующее поколение телефона и локальный CEF переход без нового сетевого запроса; нет причины или возможности брать дату с ПК, температуру, прогноз или местоположение. Источник обновляется только при активном принадлежащем окне. Удалён прежний чат-адаптер списка машин и его неиспользуемый флаг, владение и приватный Garage продолжает использовать общий SQL домен. Закрытый `backpack-observers.js` публикует только независимое поколение, heartbeat и срок жизни косметической проекции; обновление требует свежего readEquipped и точного выбранного актора, не передаёт идентификаторы владельца/персонажа, не пишет БД. Закрытый клиент наблюдателя реализует первый heartbeat как базовое наблюдение, создание только после следующего свежего heartbeat, и проверку живого удалённого актора и стриминга; boot не подключён. Точное прикрепление в двух нативных клиентах ещё не проверено. Закрытый Fleeca CEF owner использует точный nonce/lease/browser и ограниченные дедлайны, локальный DOM и native readiness, разрешены только чтение/закрытие. Закрытый серверный NPC bridge сопоставляет одноразовый nonce с поколением, проверяет текущий lease и отклоняет старые запросы/отмены; этот nonce не даёт полномочий. Реальные транспорт и boot не реализованы.


## 26.12 18:39: закрытые доверенные входы и нативная привязка

Телефон наблюдает native world только при принадлежащем ему фокусе и поколении, при отсутствии данных CEF очищает состояние. Календарная иконка не является активным приложением. В локальном attach рюкзака отрицательная проверка exact actor при неизвестном parent не доказывает отсутствие прикрепления к другому объекту; fallback допускается только при подтверждённом нулевом parent. Автошкола использует существующие migration-aware `hasCourierWork` и `hasConstructionShift` независимо от текущего профиля, без очистки сохранённых смен; пользовательская чат-команда не регистрируется. Fleeca NPC bridge требует явно подтверждённых профиля, живого NPC, private DB, игрового времени, выбранной личности и доверенного lease фокуса; привязывает существующий A2 к read-only host, не подключён в boot, без денежного remote, записи, тарифа и новых флагов.


## Двадцать третья параллельная интеграция: исправления нативных адаптеров

Client health native getters distinct from authoritative server property; strict fail-closed read-only gates; phone exact profile capability/read correlation and physical release fallback, no CEF provenance claim for write. Backpack verifies exact component readback, retires old model ownership before spawn reset, bounded sanitized diagnostics. Creation appearance editor only server-owned draft; saved look read/apply at selection, no post-creation chat command or save remote. Inventory native I only. Native idle camera guard uses documented `invalidateIdle`/`isCinematicIdleRendering` bounded; never disable a foreign scripted camera or force view mode. No live changes, no new migration.

## Двадцать вторая параллельная интеграция: видимые точки входа

Only authenticated loopback non-QA regal_test private launch. Existing read-only cash HUD toggle, actual native `/mycars` command and phone preview server/client boot; shared existing focus owner, generated bundled local modules, strict server-selected identity, limited read-only local untrusted navigation. No accepted CEF provenance claim for write/presentation, no mutation/telecom identity/route. Existing ownership schema lazy only under verified private profile, no default records. Fleeca module disabled pending explicit native site/clock; no fabricated operator configuration. Current live process unchanged. Actual owner-assisted and autonomous native base tests logged separately.

## Двадцать первая параллельная интеграция

[Economy](packages/rp/economy/README.md): actual exact original cash pending discovery and linked historical receipt within private A2, fee zero only when persisted explicit terms prove it; legacy unknown, no guessed fee sink. [Vehicles](packages/rp/vehicles/README.md): 123 append-only consumption chain under base-row lock/CAS, independent exact native transition proof and matching units/policy, no charge path; latest matching observation for estimate. [Phone](packages/rp/phone/README.md): private uninstalled actual local browser owner using existing focus contract and native browser/cursor APIs, exact observed local endpoint, lease/selection and DOM lifecycle; shared exact pre-dispatch state-wire and CEF parser rejects malformed frames, retires original lease only; independent QA verified 3/3 regression tests. Still requires actual trusted transport and native acceptance. No shared boot/event registration or activation.

## Двадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): 119 closed exact paid-issuance site cash quote, explicit zero fee/single-operation authority only, durable original intent and atomic linked principal journals, unknown blocks repeat. [Vehicles](packages/rp/vehicles/README.md): 120 immutable liquid/energy storage discriminator, separate versioned Electro initialization and nonredeemable estimate under exact trusted native evidence, no assumed unit/rate/charging. [Phone](packages/rp/phone/README.md): accepted-only exact endpoint/focus lifecycle, generation/sequence/source and bounded commands, exact retirement before stale presentation. No new public remotes, runtime activation or CEF source changes. Storage ownership/history RESTRICT remains until explicit retention strategy.

## Девятнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): opt-in private explicit focus+native site lease with generation/revision lifecycle, actual own history and durable original transfer recovery read-only; no raw keys or payment. [Vehicles](packages/rp/vehicles/README.md): private reconnect uses exact immutable refuel recovery capability under renewed bounded selected-owner read guard, no current tank inferred; unknown blocks new payment. [Phone](packages/rp/phone/README.md): host-only exact dialogue page capture and accepted actual whole-page presentation guard across marker proof/SQL, unknown ACK recovered by read only. No public event, new migration, feature activation or native transport acceptance.

## Восемнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): 113 original durable transfer intent, committed one-shot claim before debit; exact transfer + usage + settlement, no automatic release or retry; owner-approved A2 readonly private presentation with actual history/receipt and no payable authority. [Vehicles](packages/rp/vehicles/README.md): 114 immutable exact typed fuel quote reservation, 64 active bounded and one actor, atomic existing cash/tank/receipt and historical recovery after reconnect, release only definitive original refusal without money/receipt; no actual native acceptance. [Phone](packages/rp/phone/README.md): trusted inspected row, lease/consent/presentation, accepted private route request, positive close, unknown blocks same live player's retry; no browser action/native transport. Native GTA and production flags unchanged.

## Семнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): guarded exact two-party transfer and usage accounting with sender-scoped historical receipt, revocation rollback, ambiguous commit stays unknown. No actual tariff/card/clock or durable intent. [Vehicles](packages/rp/vehicles/README.md): latched fresh owned native location proof and private one-shot observed-row waypoint request/strict local getter confirmation, no public events/transport/native acceptance. [Phone](packages/rp/phone/README.md): additive migration 112 and selected-owner exact durable pending discovery, original related scope, positive receipt only resumes actual current conversation using existing approved recovery screen. No new UI source, boot, flags, live data or native GTA.

## Шестнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): actual scoped term portfolio, single SQL + bounded immutable-key pagination and explicit stable trusted maturity evidence; no payout/card authority. [Vehicles](packages/rp/vehicles/README.md): accepted-only exact registry/native location read with own SQL and active generation/pool proof; no native route/activation, history RESTRICT unchanged. [Phone](packages/rp/phone/README.md): migration 109 immutable original related pending intent, one-shot reserved attempt, atomic persistence+threads+receipt settlement, fresh exact related host recovery, unknown never auto-replayed or released; opt-in private host only. No CEF, boot or flags change.

## Ежедневный защитный аудит 26.12 06:00

Проверен `main` f0c1ec1492720b0cab75a159813161bb7da26bcc после PR132. [Стандартный CI](https://github.com/eduardovich1909/server/actions/runs/51857217726) и [три браузерных задания](https://github.com/eduardovich1909/server/actions/runs/51857217675) прошли после слияния. Локально 44 целевых проверки boot/profile, Fleeca maturity, Customs history, phone lifecycle/native host: 44 pass, 0 fail/skip; сборка client bundle проверена. Зафиксированные версии pg 8.16.3 и PGlite 0.3.16, Node 24.24.0 для локальных проверок, отдельная CI-проверка Node 14.10.1. Внешний аудит advisory не выполнялся. Дубликатов номеров отслеживаемых SQL-миграций не выявлено. Открытых PR/issue по поиску GitHub на момент проверки нет.

Boot и флаги без изменений: bootstrap не открывает БД без профиля, конфликт профилей отклоняется; обычные жажда/рюкзак/визуал и прежний закрытый trial courier сохранены. Профессии, гараж, автосалон, общий транспорт, cash HUD, welcome grant выключены в манифесте. Новые приватные Fleeca/АЗС/Customs/телефонные контракты не подключены к boot; не активировать без точной нативной приёмки. Не запускались REGAL QA, живая БД или GTA.

Приоритетные риски: (1) отсутствие реальной GTA-приёмки, подтверждённого источника native focus/pool/preview и конфигурации оператора; (2) immutable Customs history 102 FK RESTRICT запрещает смену владельца/модели и удаление наблюдаемой записи; текущая покупка приобретает INSERT-only, возврат гаража уничтожает только нативную сущность. Не ослаблять ограничения до отдельной подтверждённой модели хранения истории и передачи; (3) ставки/время/источник процентов и реальные права карты Fleeca требуют верифицированной политики; (4) Messages неизвестный результат не должен автоматически повторяться при смене фокуса/перезапуске; (5) реальный дорожный слой и данные 5 видов топлива/Electro, логотипы требуют отдельных подтверждений. Виджет публичного статуса на паузе до явного разрешения владельца.

## Пятнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): 104 immutable one-return-per-deposit receipt, exact escrow/principal/mature time, guard and atomic principal-only account credit; estimate remains interest-unsettled, never forfeited or paid. [LS Customs](client_packages/regal/customs/README.md): private session-bound read/estimate facade, opaque session/quote tokens, fresh read on cancel/expiry, no native preview/install/payment. [Phone](packages/rp/phone/README.md): exact trusted selected-thread composer/send and private issue/receipt recovery, no duplicate send after ambiguous outcome in active scope, no native display/ACK, restart recovery pending. No boot or public activation.

## Четырнадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): 101 immutable explicit term-deposit policy/receipt, guarded exact principal-held debit, no payout/return or actual terms/card/clock. [Vehicles](packages/rp/vehicles/README.md): 102 append-only accepted permanent native observation history, ownership/catalog chain CAS and exact recovery, explicitly not current installed authority; composite FK RESTRICT requires future retention strategy before transfer/activation. [Phone](packages/rp/phone/README.md): scoped Contacts B presenter, local saved search, observed-row remove CAS and trusted host-only thread add, locked pending and read-only stale/unknown refresh. No production boot, activation or native claims.

## Тринадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): migration 98 durable original pre-debit opening intent and exact owner/receipt reconciliation, immutable pending/settled/released, bounded pending budget; absent receipt stays unknown, not retry. [Vehicles](packages/rp/vehicles/README.md): explicit digest-bound model/slot/option catalog and actual selected owner/garage driver, accepted installed revision, nonredeemable exact read/estimate. [Phone](packages/rp/phone/README.md): existing private presenter adds trusted own thread/history views and exact latest-message unread marker; no automatic acknowledgement or enabled compose/send. No native installation/activation/boot changes.

## Двенадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): private native host composes exact selected owner, actual player/NPC pool, site/focus/consent and existing paid opening/read; bounded unresolved actor/key lock persists through same-process lease/host replacement until exact receipt read, not restart durable. [АЗС](client_packages/regal/refuel/README.md): approved A private presenter/bridge, exact typed quote/revision/payment, no repeat while uncertain, closed same-host read recovery. [Phone](packages/rp/phone/README.md): approved private shell/Garage A presenter immutable generation/sequence and actual own scoped list/row, read-only refresh. Both CEFs browser fixture checked, native transport/boot/activation absent. No migration.

## Одиннадцатая параллельная интеграция

[Economy](packages/rp/economy/README.md): private selected-owner branch/ATM balance and committed history projection; actual paid issuance proof, deterministic bounded keyset and one-use page capability, card rights explicitly unverified. [Phone](packages/rp/phone/README.md): private accepted-read host contract binds actual player pool, selected identity, supplied focus lease and generation; existing garage registry projection rechecks ownership, session and context before/after asynchronous read without initialization. No new migration, public remotes or feature activation.

## Десятая параллельная интеграция

[Economy](packages/rp/economy/README.md): guarded existing principal-only cash movement, exact receipt recovery; no card/fee authority. [Vehicles](packages/rp/vehicles/README.md): strict independent operator-profile conformance and asset-role/digest manifest, nativeReady/activationAllowed false. [Phone](packages/rp/phone/README.md): private exclusive personal Garage read, scoped opaque row/keyset, registry projection not native presence. No migration or activation.

## Девятая параллельная интеграция

[Economy](packages/rp/economy/README.md): exact actual initial paid card proof + explicit candidate window, always nonredeemable/unverified current access. [Vehicles](packages/rp/vehicles/README.md): conservative native driver engine-off/zero-velocity observer and explicit acceptance gate, private transition invalidation, no actual GTA proof. [Phone](packages/rp/phone/README.md): private capability from observed real own contact/thread row, no arbitrary peer; actual relation revalidated; scoped contact add and message lifecycle. No migration or activation.

## Восьмая параллельная интеграция

[Economy](packages/rp/economy/README.md): 83 immutable managed predecessor chain, exact adjacent scope/clock basis, closed proof and real committed baseline; no verified clock/card/fee. [Vehicles](packages/rp/vehicles/README.md): typed session with mandatory actual driver identity and native eligibility predicate, 30s scope, typed snapshot and one-shot payment, exact owner-scoped token recovery after reconnect. [Phone](packages/rp/phone/README.md): private lifecycle address-book observed snapshot/row and trusted target CAS guarded through commit. Explicit preparation only, no boot/CEF activation.

## Седьмая параллельная интеграция

[Economy](packages/rp/economy/README.md): managed future receipt baseline and enforced coverage, unverified clock/card, no fee authority. [Vehicles](packages/rp/vehicles/README.md): audited exact typed liquid cash settlement against same tank, immutable receipt pointer and one-shot current quote, no typed mixing or electric purchase. [Phone](packages/rp/phone/README.md): private lifecycle and explicit trusted whole-page verifier, opaque generation/ticket and bounded pending operations. Isolated migrations 80/81 only, no boot or CEF.

## Шестая параллельная интеграция

[Economy](packages/rp/economy/README.md): future-only partial transfer usage in existing money transaction, exact receipt and immutable explicit period, no fee authority. [Vehicles](packages/rp/vehicles/README.md): migration 78 same fuel row, typed binding and explicit compatible policy, old unknown unchanged, typed increase blocked. [Phone](packages/rp/phone/README.md): exact trusted page acknowledgement with private scoped token, gap proof, bounded reads and guarded existing read marker, no sender read claims. Migrations 77/78 explicit preparation only; no boot or CEF activation.

## Пятая параллельная интеграция

[Economy](packages/rp/economy/README.md): explicit immutable transfer fee/free quota estimates, BigInt cap/rounding, no settled debit. [Vehicles](packages/rp/vehicles/README.md): type compatibility distinct from recommendation, exact read-only nonredeemable quote and validation; no typed storage assumption or settlement. [Phone](packages/rp/phone/README.md): migration 76 durable recipient-side incoming marker with composite FK, monotonic recipient lock, bounded per-thread count and own keyset; no sender receipt. No new boot/activation/CEF.

## Четвёртая параллельная интеграция

Private contracts: [economy](packages/rp/economy/README.md) actual branch/ATM scope and paid issuance read without claiming current card access or exposing cash settlement; [vehicles](packages/rp/vehicles/README.md) same current station/driver guard reused by snapshot and existing quotations, scoped sequential SQL estimates not reservations; [phone](packages/rp/phone/README.md) bounded selected-session one-shot message intent, guarded SQL/rollback and exact read-only recovery. No new migration, activation, CEF or native claims.

## Третья параллельная интеграция

[Economy](packages/rp/economy/README.md): guarded branch-only paid opening, existing cash/card/account transaction and exact scoped receipt; no duplicate debit. [Vehicles](packages/rp/vehicles/README.md): explicit validated metadata catalogue, exact gcd/budget capacity bound; capacity ≠ max payable, no rounding or typed sale. [Phone](packages/rp/phone/README.md): migration 70, sorted participant character locks before ID, globally unique operation key, messages and thread pointers atomic, stable bounded history; no delivery claims. No native boot/CEF activation.

## Серверные контракты второй параллельной интеграции

[Economy](packages/rp/economy/README.md): private selected/ped/branch NPC + explicit clock binding, no opening from ATM; location check not financial access. [Vehicles](packages/rp/vehicles/README.md): existing refuel/cash transaction guarded each async SQL and callback boundary, no duplicate payment on revoke, unknown if session lost during COMMIT, exact read-only scoped recovery. [Phone](packages/rp/phone/README.md): 67 contact book, owner-character serializes, monotonic CAS revision and stable single snapshot, immutable identities and current nicknames. No new native boot or CEF.

## Три независимых внутренних контракта

Fleeca 62 [contract](packages/rp/economy/README.md): paid issuance prerequisite, immutable versioned fee/time basis and observed nonoverlapping period quote, no money mutation/status activation. Vehicles [contract](packages/rp/vehicles/README.md): private station snapshot and short monotonic quote bound to exact garage selected identity/vehicle generation, dimension/radius, current fuel and exact cash cost; one-shot claim with current guard for future transactional adapter. Phone 64 [contract](packages/rp/phone/README.md): explicit trusted UUID internal routing identity, owner-scoped issuance/read and single exact nickname resolution without directory nor dialable number. Neither integration opens remotes, flags or boot. Two independent fresh real PostgreSQL CI fixtures added.

## Fleeca: платное открытие и выдача карты

Migration 61 explicit after 60; validated immutable operator fee version, exact quoted first fee (three tariffs, no defaults). Character lock, prior issuance scoped by account+cash ledger join, openInTransaction and same-key cash debit `bank:open`, card issuance FK to both accounts and cash. Insufficient/collision/fault rolls back account and transactional number allocation. No implicit billing period or gameplay access. [Контракт](packages/rp/economy/README.md#fleeca-платное-открытие-и-первая-карта).

## Fleeca: двухсторонний перевод

Explicit migration 60, globally unique transfer receipt and composite sender/recipient account-character FKs. Trusted quote has both canonical recipient identifiers and explicit amount/fee. Lock numeric character IDs ascending, then each account in same order (compatible with existing single-character operations); claim receipt, debit amount+fee, credit amount atomically. Exact scope/terms historical replay, no recipient balance or arbitrary credit exposure, failures roll back; cash journal unchanged. Tariff policy and activation remain separate. [Контракт](packages/rp/economy/README.md#fleeca-внутренние-переводы).

## Fleeca: durable счет и атомарный переход cash ↔ bank

Explicit 59 after 47; transactional singleton counter, one account per character, owner lock + opening key, no gap on rolled back allocation. Read distinguishes denied/unopened/zero. Internal branch provisioning helper for future same-tx first fee/card, no boot/remote. Cash movement (deposit/withdraw) character→account→shared cash ledger, opposite dollars + FK-linked bank receipt + bounded balance in one tx, exact replay, no arbitrary bank credit. [Контракт](packages/rp/economy/README.md#fleeca-внутренний-счет-и-перемещение-наличных).

## Атомарная платная заправка личного автомобиля

Explicit migration 58 after 57/47, trusted refuel quote (station ID, integer mL, canonical whole $/L and expected exact cost), reject fractional dollars pending round policy. Character → vehicle → fuel lock; shared cash ledger debit, FK-linked receipt and bounded fuel increase one transaction, historical exact replay; orphaned ledger or conflicting terms no fill. No native station, prices, boot/CEF or public action. [Контракт](packages/rp/vehicles/README.md#платная-заправка-личной-машины--внутренний-серверный-контракт).

## Native наблюдение личного ТС

Existing garage lifecycle exposes private read-only observeDriver, exact selectedIdentity before/after, bounded active owner/character entries, opaque generation + pool identity/model hash + actual driver seat/occupant/health/dimension and ped clearance. No additional DB or remote. Separate weak baseline movement observer needs explicit technical bounds and monotonic clock, resets on identity/generation/dimension/loss/gap/teleport/nonmonotonic; interval is measured chord, not odometer. No timer/events/engine/fuel adapter installed. [Контракт](packages/rp/vehicles/README.md#наблюдение-движения-личного-автомобиля-внутреннее-read-only).

## Топливо личного транспорта — durable domain

Миграция 57 только explicit prepare, без boot/client и автозаполнения. Integer mL int32, unknown ≠ empty, exact init replay не восстанавливает остаток. Character owner → owned vehicle → fuel FOR UPDATE; globally unique consumption receipt до state update, saturating до нуля, historical replay и rollback. Нет rates/prices, native telemetry, paid refuel или служебных ТС. [Контракт](packages/rp/vehicles/README.md#топливо-личной-машины--внутренний-серверный-контракт).

## Снимок наличных для HUD

`cash-snapshot.js` зарегистрирован только на явном private regal_test с auth, без QA. Stable frozen selectedIdentity сохраняется только на жизнь выбранной серверной сессии, не выдаётся клиенту. Ленивая общая подготовка cash schema 47, readCash с проверкой owner/character; max 4 pending, один на player/character, cooldown 5s, ответ только в ту же сессию <8s. DTO только kind/amount, без mutation или идентификаторов. Selected state advertises cashHud:true только при installed adapter; native bridge sample в ready/active HUD ≥6s, timeout 8s, TTL 12s, max 3 failures с backoff, reset/suspend при смене identity/скрытии. Только validated decimal string cash в HUD context; CEF форматирует точные цифры, очищает на unknown/paused/identity change, не выводит банк, не влияет на ввод. Флаг false.

## Защитный аудит и готовность закрытого профиля

25.12: отдельный CI шаг запускает 8 opt-in real PostgreSQL core suites, ранее пропускавшиеся. Runner-only свежая БД `regal_test` для каждой проверки; предыдущая переименована, не удалена. TAP pass=1/skip=0, coverage inventory regression. Проверка Node14 и существующие PostgreSQL stages сохранены. Dealer config preflight переиспользует `testConfig/resolveProfile`, не выполняет DDL/read DB и не раскрывает исходные значения. [Матрица приёмки](docs/DEALER_ACCEPTANCE.md), release flags unchanged.

## Автосалон: native-active control bridge

Контроллер хранит фактический применённый heading offset и нормализованный FOV только при active own vehicle/camera (проверяет ownership снова). `previewStatus(gen, JSON)` передаёт лишь selectionId/model/zoom или null после tick; CEF показывает 4 кнопки только при живой строке, отдельно от command. `control(gen,id,selectionId,model,action)` strict current generation, per-selection seq, current visible terms/focus/near, own active native handle; rate guard 100ms, fixed ±30° heading и ±10 normalized FOV, limit clamp. Никаких remote mutations/geometry/handles/player changes. Нативно неприменимый/потерянный контекст скрывает controles. PGlite + generated client + native doubles, Chromium; actual GTA не проверена.

## Автосалон: привязка текущей строки к native preview

`view.present()` вызывается после paint, сообщает только первую/изменённую показанную модель (offer/insufficient), отдельный sequence. Native owner валидирует generation, DOM-ready/ready, exact sequential preview ID, focus, near, current offer и last displayed terms, совпадение native whitelist; `previewContext()` остаётся нативным. Один controller на клиент, injected shared scene validator в bundle. Close/accepted purchase/смена terms или loss of context снимают resources; 200ms tick продолжает bounded cleanup даже после close. No automatic retry, no remote mutation from preview; отсутствие сцены не блокирует покупку. Тесты actual boot/bundle/PGlite и native doubles + Chromium, не GTA.

## Автосалон: isolated local preview/camera

`dealer-preview.js` принимает trusted focused native context, exact generation/scene/model rows; повторяет geometry and near guards. Explicit selection → bounded streaming → conservative model bounding sphere/clearance/FOV → local native create (network false), numeric handle checked script ownership/model → freeze/no collision/locked → single camera on gameplay rendering. Rotate local model and bounded lens zoom without moving player or camera. No remote mutation, no default scene, no automatic retry. Stop releases model and owned resources, preserves foreign camera, retries cleanup only up to three times, never deletes foreign/reused handle; blocks new preview on uncertain cleanup. Not bundled/installed, no GTA proof; flags unchanged.


## Автосалон: closed scene profile

Shared pure geometry validator принимает только explicit scene с id, local preview/heading, camera/FOV и target. Опциональный профиль должен полностью покрыть configured dealer IDs; проверяются конфигурационные границы и reservations. Server добавляет scene лишь к authenticated nonempty offer; client валидирует её снова и предоставляет `previewContext()` только при живом текущем focused offer. Ни сцена, ни tokens не пересекают CEF boundary. Нет local entities, native camera, world clearance или утверждённых GTA координат в этом срезе; cash-only режим и release flag без изменений.


## Автосалон: закрытый boot и общий E

Серверный boot с явным isolated dealer profile и всеми фактически установленными requested neighbours; `spawn` откладывает points до выбранного owner/character. Не читается БД до действия. Клиентский bundle включает существующие bridge/owner (factory dependency в bundle), единый E после остальных приоритетов и только по свежему HUD prompt. При HUD loss/lock нет нового открытия; флаг в release manifest false. Проверен actual boot + generated bundle + CEF presenter + disposable PGlite, mixed boot, отказ при сбое соседнего adapter. Ни нативная сцена, ни камера, ни реальные GTA точки не подтверждены.


## Автосалон: закрытый native browser owner

`dealer-ui-client.js` владеет единственным browser и использует общую модальную блокировку через переданный exclusive focus, E остаётся общему арбитру. Explicit interaction у выбранной подтверждённой точки, known receipt/unknown recovery можно открыть тем же действием без новой покупки. Exact handle DOM-ready, свежая 32hex browser generation, ready timeout, строгая последовательность id, текущие focus/position/health/identity и последние видимые terms (TTL только сокращается). В CEF только DTO без токенов; rejected только при достоверном false native bridge, при неизвестной отправке close/read-recovery, никогда повтор buy/ack. Пассивный sample каждые 200 ms, без auto-open; close освобождает собственный lock/cursor, не чужой. Не включён в bundle/boot; реальный GTA lifecycle не проверен.


## Автосалон: закрытый CEF

`view.js` — без DOM/remote, строгие DTO, локальное перемещение по server rows, замороженный tuple подтверждения, monotonic cap TTL (снимок не продлевает локальный deadline), одно pending UI command до валидного нового состояния либо коррелированного not-sent rejection. Неподтверждённый или повреждённый snapshot не разблокирует действие, close не ack. `app.js` подписан на scoped bind(gen), state(gen,raw), rejected(gen,id); ready(gen), command(gen,id,action[,model]), close(gen) только явные действия, 200 ms bounded repaint без повторных мутаций. Gen не credential и не доказательство авторизации; будущий native owner должен выдать его только exact browserDomReady, проверять текущий browser, generation, focus, selected, параметры/состояние; no retry when send unknown. Не зарегистрирован в entry/bundle; false.

## Автосалон: восстановление на native клиенте

Явный open (lazy schema prepare) с recoveryRequired закрывает поколение и запускает SELECT-only recover, без попытки новой покупки. Отказ recoveryRequired на buy снимает лишь этот exact intent; неизвестный buy остаётся exact settle. PendingReceipt валидируется по полной DTO и scoped correlation, скрытый receiptToken используется только explicit acknowledge в живом trusted focus; dismiss снимает лишь ошибку. Close сохраняет pending recover/ack/read, смена identity очищает представление; server pending переживает restart. Unknown ack (throw/timeout/invalid) инициирует максимум три чтения, ручной retryRecovery после лимита; same pending требует явного ack снова, none разрешает новый явный open, другая pending — отображение её собственной DTO. При одинаковом токене меняющиеся поля отказ. Никаких автоматических ack, buy, credentials, UI/boot или мутаций в render.

## Автосалон: долговременная серверная recovery

Миграция 56 добавляет nullable timestamp подтверждения и partial index существующих dealer receipt, старые записи остаются неизменными и требуют просмотра. `readPendingDealerReceipt` — owner-scoped SELECT oldest pending (или none для существующего выбранного character); no token/no purchase mutation. Под тем же lock `regal_characters` `purchaseWithGuard` после exact replay блокирует второй новый dealer order до явного `ack`. `acknowledgeDealerReceipt` проверяет exact order/owner/current до и после update; idempotent, не трогает ledger, ownership, price или historical settlement. Cross-pool сериализация, lost ack сверяется чтением. Remote recover/ack закрытого adapter; клиентская интеграция в следующем срезе (см. выше), boot off. Ошибка schemas/read не доказывает отсутствия покупки.

## Автосалон: закрытый native client bridge

Не подключённый в bundle/entry `dealer-client.js`: строгие DTO, native selected character, explicit 4 м/health/dimension/on foot/chat/pause/focus, conservative TTL от отправки (часы клиента не обязаны совпадать с сервером). Один коррелированный pending, общий throttle 1150 мс, точное close generation, повтор close только перед следующим явным open. No automatic buy retry. Unknown quote остаётся в ограниченной памяти по character между auth reset без показа другим персонажам, до трёх exact settle с backoff, затем explicit Retry; при полном перезапуске токен не сохраняется. Модель/цена receipt сравниваются с frozen intent, balance только подтверждённый; отсутствие receipt не значит отказ. Перед реальным запуском требуется durable recovery, trusted focus/CEF/boot и GTA.

## Автосалон: совместимость конфигураций

`dealer-profile.js` — единый чистый parser/reservations для адаптера, использует подтверждённые options всех включённых рабочих режимов. Standalone trial/garage/office/warehouse/service/school/construction и явно валидный shared profile; orphan flags и ошибки парсеров fail-closed. Резервирует 8 м от spawn/взаимодействий, 10 м от native slot/экзаменационных checkpoint в одинаковом dimension, расстояние 3D. Не строит дорогу между контрольными точками и не подменяет приёмку в GTA или подтверждение реально установленных адаптеров при будущем boot. Не меняет сами профили, не читает БД/активы, production registration отсутствует.

## Автосалон: закрытый адаптер

`dealer-adapter.js` устанавливается только явным вызовом `install` с проверенным env/config, не из текущего boot. `REGAL_DEALER_ENABLED=false`, отдельная regal_test, без QA. Проверка пересечений native point со spawn/trial/garage; mixed full work/school fail-closed до отдельной интеграции. События принимают только корреляцию, dealer ID и серверные токены; одна pending на выбранного персонажа и 1 с между запросами. Generation = open requestId: точное close инвалидирует snapshot/guard, stale close не закрывает новое окно, новый open требует явного close, quit отзывает context и поздний ответ. Settlement вне точки остаётся read-only. Никаких default offer, UI или реальных координат.

## Автосалон: внутреннее предложение и квитанция

dealer-session.js — внутренний объект без remote events/boot. Явный frozen каталог точек/моделей, SQL listOffers с whitelist, отдельный 30-секундный sessionId и случайные quoteId. Одна мутация под process-local lease выбранного character; purchaseAt защищает все контрольные точки SQL, orderKey purchase:dealer:quoteId. Повтор exact token использует только readDealerReceipt (owner/character join, historical receipt), отсутствие доказательства = unknown. Close или смена контекста лишает авторизации; после commit разрешено только подтверждённое чтение. Никаких миграций, флагов, дефолтных предложений, CEF или выдачи нативного транспорта в этом срезе.

## Инвентарь: восстановление потерянного ответа

Одна pending операция, при timeout/error/throw инвалидация snapshotReady и до двух чтений с новым ID (1/2 с backoff). Ни одна мутация не переотправляется, поздний результат не проходит корреляцию, close уничтожает retry state. Native refreshing временно блокирует действия на CEF перед пассивным read; обновлённый снимок единственный источник ревизии и доступности. Серверный open rate/busy относится к той же паре owner+character, новая подтверждённая identity заменяет сессию, old current() fail-closed.

## REGAL DELIVERY: ревизии защищённых посылок

Нативный watcher существует только пока открыт инвентарь; delivery render разрешает bounded sync/settlement при модальном фокусе, сообщает подтверждённый набор active IDs или подтверждённое повреждение. Native inventory сравнивает набор с последним коррелированным снимком, откладывает read до окончания pending операции/lookup и 150 мс после предыдущего read (серверный лимит 120 мс), повторно использует прежний authenticated inventory read. Ни событие UI, ни таймаут, ни локальный срок не изменяют слот. Триггер 41 уже продвигает ревизию при INSERT/DELETE parcel (51/54). При новом снимке CEF закрывает исчезнувшую карточку и возвращает фокус.

## REGAL DELIVERY: неизвестный результат передачи

Settlement — SELECT по точным owner/character/shift/job/batch, без позиций, анимации, блокировки/изменения инвентаря, начисления и локального expiry. Batch progress из persisted rows той же SQL snapshot. Warehouse использует selected context, общий read rate, корреляцию и повторную проверку identity. Клиент хранит один неизвестный finish до трёх чтений, подтверждает frozen amounts/identity, после завершения — обычный sync; auth reset очищает.

## REGAL DELIVERY: сроки, GPS и квитанции

Client render обрабатывает локальную оценку срока даже без sample HUD; снимает собственный GPS и pending map, блокирует near/E и выбор из инвентаря при любом истёкшем адресе до серверной сверки. In-flight handoff и сохранённые условия не удаляются до коррелированного результата/timeout. Подтверждённый paid receipt независимо от текущего маршрута сохраняется 3,5 секунды, next action только из свежего неистёкшего состояния, reset очищает.

## REGAL DELIVERY: восстановление выданных заказов

Гейт batchEnabled относится к регистрации batchStart/предложениям, не к чтению и finish уже выданного пакета. Warehouse activeShift не зависит от наличия fleet; sync/finish опираются на сохранённые заказы, выдача по прежнему требует exact assignment, fragile — native proof, обязательный NPC — точную проверку. После истечения слоты удаляются без денег/XP, возврат моторной смены только с подтверждённой службой.

## REGAL DELIVERY: достоверный диспетчер

Диспетчер читает rank-only через progression.readRank (общий paid XP query, миграция 50 достаточна, без лицензий). При успешном transport.describe нет второго чтения, при недоступном адаптере/describe — подтверждённый ранг с transportAvailable:false и все права/assignment false. Частичная ошибка не отменяет подтверждённый report. Native CEF валидирует диапазон rank/XP, неизвестную мутацию переводит в notReady до нового E.

## REGAL DELIVERY: единые пороги рангов

REGAL_DELIVERY_RANK_THRESHOLDS — один bounded JSON (3 строго возрастающих целых). Отсутствующий = прежний DEFAULT_THRESHOLDS; неверный explicit = отказ полного office/warehouse/shared profile. Boot передаёт warehouse.thresholds в transport-session, который использует тот же cfg для describe/service/restore/startVehicleShift; warehouse offers и transactional startParcel/startBatch используют этот cfg. Не доверяем CEF XP/рангу. Payout/active saved job не переписывается.

## REGAL CONSTRUCTION: готовность профиля к приёмке

tools/check-construction-profile.cjs — только чтение: использует production domain/session/profile/combined options и существующий полный delivery preflight. Требует закрытый локальный regal_test, отключённые QA/trial/water, комплект и prop на каждый маршрут; фиксированные diagnostics без секретов, nativeAccepted всегда false.

## REGAL CONSTRUCTION: сквозная закрытая проверка

Тест test/delivery-profile.test.cjs связывает фактические client_packages/index.js и packages/rp/index.js через зарегистрированные RPC, реальный production spawn callback, виртуальный native clock и изолированный PGlite. Selection boundary, нативные entity и CEF transport подменены; SQL и серверная авторизация профессии настоящие. Reconnect — новый client VM, очистка native session и восстановление того же durable task. HUD reset удаляет только собственный GPS строителя, не сбрасывает задание; при новом подтверждённом HUD маршрут создаётся заново.

## REGAL CONSTRUCTION: рабочий HUD и E

Одна native E dispatch сохраняет welcome/garage/delivery office/school/delivery priority, builder только если fresh rendered HUD action ≤500 ms и текущий session interaction exact match. После focus loss/HUD reset action invalid. construction-office-client установлен с injected bundled factory; projection only phase/distance/progress/receipt/error/action from session, no IDs/coords in HUD. Server progress() aggregates confirmed paid count for shift + career XP, receipt checked independently.


## REGAL CONSTRUCTION: прораб и отчёт

construction-office-client.js wraps one construction-client session; projects only mode/xp/uniform/canEnd/pending/report/error to CEF, zero-arg actions mapped to trusted current offer. No IDs, amount, coordinates from CEF. Modal sample ≤10Hz while active, close on context loss, expiry or browser failure; no forced report after user closes. Server snapshot reads total profession XP even off shift. Adapter bundled but not installed until HUD/E integration.


## REGAL CONSTRUCTION: клиентская сессия

construction-client.js — отдельный state adapter без CEF, принимает только коррелированные server snapshots, запрещает произвольные параметры, ограничивает TTL и позицию для действия, таймауты восстанавливает только read-only sync; progress не означает оплату. В bundle, не вызывается до CEF. Пассивный renderer устанавливается при наличии native addDataHandler, не имеет RPC или экономической authority.


## Общий каталог работ

jobs/directory.js installListing регистрирует один F3 handler. Доставка использует dynamic getConstruction, standalone строительство тот же handler без склада/школы. Construction directory проверяет точный native foreman, selected, health и dimension; public uniform boolean только конфигурация. Client retains courier no-arg and school A/B, construction exact ID, current server point and native route.


## Составной серверный профиль строителя

construction-profile.js допускает standalone (createCoordinator без fleet) или уже установленные валидированные shared delivery/school/warehouse/transport (один существующий coordinator/fleet). Проверка всех рабочих точек против конфликтующих взаимодействий/парковок/спавнов и school checkpoints до native foreman. Ошибка builder не публикует его события/точки и не отключает прежний профиль. После выбора персонажа — announce и refresh после appearance; onApplied подключает свой uniform layer. В release manifest false.


## Клиентский renderer материала

construction-material-client.js работает на read-only synced metadata. Слабые ссылки на историю lease, ограничение 64 объектов включая quarantine; 100 мс pulse только для отслеживаемых носителей и local selected. Не повторяет native allocation при сбое до следующего heartbeat, очищает точную entity из pool и не продлевает одинаковый пакет. Пока внутренний модуль без bundle/boot.


## Визуальный контракт переносимого материала

construction-material.js хранит только ограниченные временные записи для активных носителей, подтверждает setVariable/getVariable, renew каждые 5 с (TTL ≤10 с), без DB при pulse 500 мс. Аттачмент будет локальным на каждом клиенте по synced metadata, без транзакционных полномочий. Реальные задача, срок и оплата принадлежат существующему домену 55; metadata не содержит ID персонажа, поручения, цены, опыта или proof.

## Единый временный слой формы

jobs/uniform.js поддерживает необязательный головной prop 0 в том же ownership/readback/restore механизме (у курьера только прежние компоненты). Construction session читает текущую сохранённую смену для overlay, не хранит служебную экипировку в личной внешности. Fail-closed explicit kit; нативный сбой отображается отдельно от подтверждённого результата БД.

## Construction native session boundary

construction-session.js использует только D.options закрытого standalone профиля, обязательный внешний createCoordinator, один lease на мутацию, точные native ped/position/context и сохранённые задания. Сценарий WORLD_HUMAN_HAMMERING по серверному таймеру не держит SQL-lock во время анимации; доказательство завершения проверяется доменом до и после ledger. События не установлены из boot. Совмещённый профиль должен использовать один координатор всех профессий и экзамена.

Объект: публичный репозиторий eduardovich1909/server; срез исходников main @ 438e7727198f3cb4074b7adb6b4738e97ae6f92c, 21.12.2026. По истории две ревизии, одна ветка main, без тегов. Просмотрены все шесть отслеживаемых файлов. Другие сборки, VPS, Figma и данные сторонних проектов не являются частью этого среза.

## Рабочий облачный стенд: 21 декабря 2026

Владелец подтвердил успешный вход из GTA 5 в Regal RP на RAGE:MP в Codex Cloud (Debian 13, 8 ГБ по данным владельца). Это подтверждение доступа игрока к уже работающему стенду, а не проверка конкретного коммита, повторного входа, базы или интерфейса персонажей. Отдельная QA-машина может не иметь доступа к этому экземпляру.

- Сервер запускается только в облаке. ПК владельца используется как игровой клиент, не как сервер. Не покупать VPS и не менять работающую схему подключения. Параметры туннеля, приватные пути, клиентские файлы и учётные данные не публикуются.
- По сообщению владельца, при запуске клиентского лаунчера облако получает актуальную ветку `main`, проверяет код и запускает эту сборку. Черновики и ветки PR туда не попадают. Слияние само по себе не перезапускает текущий процесс; после запуска фиксировать SHA загруженной сборки. Не подменять автоматическую выкладку ручным копированием. Для разработки прямой доступ к игровому облаку не требуется.
- Изменения серверной и визуальной части сначала проверять в отдельной ветке, с изолированной тестовой БД и проверкой CEF. Для выкладки заранее предусмотреть откат; вход, создание персонажа и сохранение после повторного входа принимать отдельной проверкой в GTA.

## Фактический поток в ветке следующей сборки

RAGE:MP → опциональная проверка аккаунта → реестр персонажей → подтверждённый выбор владельца и точки входа → спавн → пассивный HUD. Сервер получает только идентификатор точки из белого списка; координаты определяются на сервере. После спавна команды внешности и инвентаря доступны при отдельных флагах, читают состояние в контексте уже выбранного персонажа и не доверяют идентификатору владельца из CEF.

Если редактор включён, создание нового персонажа использует промежуточный черновик сессии: имя → локальная примерка → транзакция «слот + образ» → реестр → выбранная точка входа. Примерка создаёт отдельную модель GTA, не меняет сетевого персонажа до спавна и не владеет HUD. Владелец и координаты определяются на сервере. [Сценарий и ограничения](docs/CHARACTER_ENTRY.md).

Хранение персонажей, аккаунтов, внешности и инвентаря разделено. При выключенных флагах базовый запуск и существующая тестовая база не требуют миграции новых модулей. Контракт выкладки и ограничения: [docs/NEXT_BUILD.md](docs/NEXT_BUILD.md).

## Что есть в историческом срезе

| Слой | Фактическое состояние |
|---|---|
| Рантайм | RAGE:MP, внешний бинарник; в Git не поставляется |
| Сервер | [packages/rp/index.js](packages/rp/index.js): один модуль JavaScript, событие playerReady (модель, фиксированный спавн, сообщение) |
| Клиент | Нет client_packages, собственного кода ввода, CEF и протокола клиентских событий. Используется стандартный игровой чат |
| Данные | Нет хранилища, схемы, миграций, тестовой БД, аккаунтов или персистентных персонажей в Git |
| Конфигурация | [conf.example.json](conf.example.json) слушает только 127.0.0.1:22005, announce выключен; инструкция в [README.md](README.md) |
| Проверка | [test/starter.test.cjs](test/starter.test.cjs): подмена mp, проверка playerReady и локального конфига. CI и релизных конфигов в срезе нет |

Поток сейчас: RAGE:MP → playerReady → установить модель → spawn → стандартный чат. Клиентского состояния и операций, требующих БД, в этом коде нет.

## Находки и риски

| Приоритет | Находка | Воспроизведение или проверка |
|---|---|---|
| P0, на момент аудита | Запуск и вход не были проверены на отдельной QA-машине | Загрузка Linux-рантайма на QA-машине вернула HTTP 403. Позже владелец подтвердил вход на рабочий облачный стенд; его SHA не установлен |
| P1, пробел теста | Автотесты имитируют API и не проверяют загрузку ресурсов, спавн и чат в GTA | На поддерживаемой машине: чистый сервер, один вход, видимый персонаж и чат, выход и повторный вход |
| P1, до добавления персонажей | Вход сразу меняет модель и координаты | При интеграции заменить один путь playerReady на маршрутизацию сессии. Иначе общий стартовый спавн перезапишет выбор персонажа и сохранённое состояние |
| P1, возможный конфликт установки | Сторонний пакет freeroam может обрабатывать тот же спавн | Такого пакета в Git нет. При приёмке запустить только собственный пакет, не считать конфликт воспроизведённым |
| P2, пробел воспроизводимости | Нет CI, версии игрового бинарника и процедуры staging/rollback | Зафиксировать версии, автоматизировать проверки и задокументировать развёртывание |
| P2, производительность | В коде нет циклов по кадрам, тяжёлых запросов или собственного CEF; подтверждённых узких мест нет | FPS, задержки событий, память и нагрузку нельзя оценить по трём тестам и стартовому обработчику. Нужны baseline и замеры на стенде |

Существующих конфликтов систем в этих исходниках не воспроизведено. Будущие зоны риска: несколько обработчиков спавна, одновременные владельцы фокуса CEF, повторные операции денег/предметов, восстановление незавершённых сессий. Это пункты приёмки, не обнаруженные эксплуатации или сбои.

## Целевая схема, ещё не реализована

- Один RAGE:MP bootstrap в packages/rp, отдельные доменные модули для сессий, персонажей и далее экономики/предметов. Правила домена тестируются без mp, адаптер связывает их с игровыми событиями.
- Клиентский адаптер в client_packages отвечает за ввод и жизненный цикл CEF. CEF показывает состояния и отправляет намерения; сервер проверяет запрос и возвращает подтверждённое состояние или ошибку. Использовать версионируемые контракты, схемы ввода и ID запроса; не передавать приватное состояние другим игрокам.
- Предлагаемая начальная БД: PostgreSQL для новой кодовой базы, решение уточнить перед миграцией или импортом существующей схемы. Сессии, персонажи, затем транзакции; версионированные миграции, обязательные связи/уникальность, секреты вне Git. Локальная, тестовая и рабочая БД изолированы.
- Одна машина состояний подключения: загрузка → проверка сессии → выбор/создание → подтверждённый спавн → игра → выход. Один диспетчер интерфейсов управляет курсором, блокировкой ввода и очисткой при отключении. Экономика/инвентарь разрешают изменения только через серверные транзакции.
- Для релиза: выделенный staging, журналы и санитарная обработка данных, резервные копии и проверенное восстановление, план отката, измерение пиковых задержек, времени кадра CEF, использования памяти/CPU. Не делать вывод о высоком онлайне без нагрузочного прогона.

## Срез ветки dev/character-creation

Для первого сквозного модуля добавлены `tools/{stage-runtime,check-runtime,start-runtime}.cjs`, `packages/rp/characters/`, `client_packages/` и миграция `001_characters.sql`. Аудит выше относится к указанному исходному SHA, а не к этой ветке.

- Признак включения — `REGAL_TEST_DATABASE_URL`. Сервер проверяет локальную привязку, отсутствие анонса, хост 127.0.0.1 и имя БД regal_test; без переменной остаётся исходный спавн. Боевые подключения не предусмотрены.
- Ключ тестового владельца приходит из `rgscId` серверного объекта RAGE:MP. Клиент передаёт намерение (список, имя и фамилия или ID выбранного персонажа), но не владельца. Сессия ограничивает частоту запросов, сервер проверяет принадлежность, а SQL фиксирует уникальность и не повторяет создание по повторному идентификатору запроса.
- Путь данных: CEF `mp.trigger` → клиентский адаптер → `callRemote` → серверный обработчик → PostgreSQL → один JSON-снимок в клиентскую сессию → CEF или подтверждённое закрытие экрана. В CEF используется текстовый вывод имён, а не HTML.
- Имя и слот сохраняются, внешний вид и позиция пока не сохраняются. Успешный выбор приводит к одному тестовому спавну; клиент прекращает владеть фокусом. Самостоятельная регистрация аккаунтов и редактор внешности не входят в этот срез.
- Автотесты разделяют виртуальный RAGE:MP, взаимодействие DOM и SQL. Для приёмки нужны фактический запуск игрового бинарника, разрешение зависимостей внутри рантайма и подключение GTA на одной машине.


### Опциональная жажда

Миграция 43 добавляет состояние насыщения водой и квитанции питья. Владельца определяет серверная сессия; клиент передаёт ключ, текущую ревизию инвентаря и номер ячейки. Блокировка персонажа согласует перенос, выдачу, расход и изменение жажды. Удаление одной бутылки, рост показателя и квитанция записываются атомарно. Убывание только в активной сессии, без догоняющего периода и без действия на HP. HUD принимает только значение 0–100; ревизия нужна на сервере для порядка асинхронных ответов. Подробнее: [режим и приёмка](docs/NEXT_BUILD.md#приёмка-воды-и-жажды).


### Опциональный экипируемый рюкзак

Миграция 44 хранит экипировку, до 30 ячеек рюкзака и квитанции операций отдельно от личной сетки. Перенос, экипировка, снятие и питьё используют общую блокировку персонажа и версию инвентаря. Снимок читает обе сетки и признак одноразового стартового получения одним SQL-запросом. Любая запись выполняется только для подтверждённого активного персонажа; клиент посылает контейнеры, номера ячеек и версию, не личность, количество или название предмета. Рюкзак не вкладывается в контейнер, а непустой контейнер нельзя снять. Правдивый CEF и [приёмка](docs/NEXT_BUILD.md#приёмка-рюкзака).


### Нативный внешний вид рюкзака

Визуальный слой синхронизируется с опциональной экипировкой после подтверждённого снимка и восстанавливается после спавна. Читает версию только из серверной БД и игнорирует запоздалый результат. Не добавляет клиентского события или состояния хранения. Для male freemode использует нативный слот 5 и только проверённый каталог одежды. Не вытесняет чужой компонент, при снятии восстанавливает только слот, которым владел сам. Ошибка нативной отрисовки не изменяет инвентарь и не мешает входу.

## Закрытая работа курьера

Серверная миграция 49 сохраняет одно активное задание на персонажа, срок, неизменную сумму и квитанцию. События RAGE:MP разрешены только на явном закрытом профиле с авторизацией. Клиентский модуль запрашивает состояние после выбора персонажа; сервер проверяет позицию и идентичность, клиент строит собственный маршрут из подтверждённых координат. При сбое только чтение повторяется с постепенной задержкой; серверные мутации не повторяются автоматически. HUD принимает проверенную сумму и показ выплаты только по подтверждённой квитанции, не отправляет деньги или владельца. Для явно включённого закрытого профиля предусмотрен пробный маршрут из существующих точек спавна, явная ошибка конфигурации не переключается на него. Владелец разрешил включить флаг закрытой сборки для приёмки; обычный публичный запуск по-прежнему не получает режим.

### Рабочая смена REGAL DELIVERY

Миграция 50 представляет отдельный доверенный shift-domain; единственный активный shift на персонажа контролируется блокировкой/индексом. Legacy курьерская доставка остаётся без shift/XP. Привязанному заказу разрешён только тот же character_id, оплаченные заказы дают снимок отчёта, а подтверждённая рабочая смена хранит начало/конец и агрегаты. Активные заказы блокируют завершение; истёкшие закрываются внутри той же транзакции. В этой основе нет событий клиента, формы, транспортных разрешений или автостарта.

### Пакетные рейсы (внутренний домен)

Миграция 54 применяется только явным prepareParcels, сохраняет старые одиночные строки без batch_id. Пакет принадлежит смене и персонажу, FK с размером 3–5 и UNIQUE порядкового номера. Частичный уникальный индекс одиночного заказа и индекс активного пакета дополняются общей блокировкой персонажа: legacy, single и batch выдача не могут сосуществовать. Три адреса на ранге 3, до пяти на ранге 4; соответствующие права и точное служебное назначение, все личные слоты и позиция проверяются под транзакцией. Сдача каждого адреса использует прежний ledger delivery:jobId; внутренние batch-only preflight/finish требуют точный batchId, одиночный/legacy API не могут оплачивать пакет. Истечение удаляет только просроченную посылку, закрытие пакета и смены зависит от оставшихся активных адресов. Никаких новых remote events, складского offer или публичного флага до подключения адаптера.

### Расчёт цены профессионального рейса
В выключенном по умолчанию профиле pricing.js по явным ставкам и валидным серверным точкам рассчитывает цену до выдачи; конфиг не передаётся клиенту. Для пакета один замкнутый минимальный прямолинейный прокси-тур, распределение целых денежных единиц по стабильному ID, без зависимости от выбранного порядка. Миграция не нужна: неизменяемые reward и XP уже хранятся на адресном заказе, ledger остаётся единственным источником выплат. Изменение конфига не пересчитывает выданный заказ. [Методика замера полного цикла](docs/DELIVERY_BALANCE.md).

### Физический получатель REGAL DELIVERY
В выключенном по умолчанию профиле `recipients.js` создаёт ограниченный пул статических NPC на точных серверных адресах, объединяет совпадения, проверяет ID/объект/пул/модель/измерение/позицию. Склад фильтрует доступность и передаёт серверному transactional domain проверку текущего игрока вместе с наличием нужного NPC (все адресаты на выдаче пакета, один на оплате). Потеря NPC не отменяет сессию либо ранее выданный груз; жест останавливается и запись оплаты откатывается. Не добавляет remote events или миграции. Реальная нативная проверка нужна.

### Встроенная координатная схема
Замкнутый опциональный флаг `REGAL_DELIVERY_EMBEDDED_MAP_ENABLED=false`. Сервер добавляет только capability к прежним jobs:result и delivery:available, CEF получает нормализованные точки из уже подтверждённых снимков; неверное измерение/ID/срок отклоняется. Общий map/geometry.js обеспечивает north-up XY в одном метрическом масштабе, fit, bounded pan/zoom, inverse projection; map/view.js реализует DOM-схему и доступный выбор точки. Клиент передаёт только ID/категорию в прежний валидатор и нативный GPS. Не содержит улиц или стороннего растра, нет новых событий и миграций.

### Калиброванная локальная дорожная подложка
`jobs/road-layer.js` опционально читает только локальный фиксированный PNG
и проверенный оператором профиль; строгий north-up fit, SHA256, размеры
и геометрия. Серверный capability в прежних событиях directory/warehouse;
клиентский снимок и CEF проверяют размер и охват точек, отрисовывают один
растр под маркерами в прежнем map/view.js или сетку. Не меняет GPS и
серверные маршруты. Флаг выключен; реальный источник не предоставлен.

### REGAL CONSTRUCTION: внутренний домен
Миграция 55 явно создаёт независимый shift/task (отдельный XP и отчёт,
не смешивает курьерские данные). Общий cash ledger и lock строки
персонажа; jobs/active-work.js проверяет только уже установленные
миграции и блокирует другую активную профессию. Нативный proof
сдачи проверяется до/после денежной записи с rollback. Отчёт сохраняется
однократно. Модуль не стартует в boot; позже нужны lease с общей
автошколой, проверенные точки/NPC, prop и таймер, авторитетный UI.
