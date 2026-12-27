# Regal RP: дорожная карта

## 27.12 06:45 — следующий этап после первого успешного нативного прогона

Изолированный QA PR173 подтвердил все 18 этапов текущего сценария, прежде блокировавшегося жаждой или спидометром. Сохранить регрессии, не выдавать этот проход за завершение проекта. Расширять отдельный нативный сценарий на нормальный повторный вход, телефон, экономику и пробную доставку, затем остальные системы по мере выполнения условий активации. При завершении QA клиент должен возвращать управление и закрываться штатно; пока эта часть требует отдельного подтверждения.

На следующих закрытых срезах проверять соответствие серверных оснований отображаемому состоянию, в частности срок предложения АЗС, корректность подтверждённых тарифов/уровня топлива и локальные настройки телефона. Не активировать непроверенную операторскую конфигурацию, не считать локальное прочтение доказательством сохранения на диск.

## 27.12 05:30 — приоритеты после PR172

1. Освободить именно собственный завершённый QA-клиент через предусмотренный безопасный порядок; повторить отдельный нативный сценарий с актуальной проверенной сборкой. Проверить прежде всего первое отображение жажды, инвентарь, воду, модель рюкзака, спидометр и возвращение управления. Установка автоматически подтверждена, но нативная приёмка не завершена.
2. Выпустить проверяемые исправления активных сессий HUD, телефона и инвентаря; подтвердить CI и версию после установки. При недоступной GTA продолжать изолированные проверки; не называть их нативными.
3. Расширять полноценные рабочие сценарии по мере проверки зависимостей: пробная доставка F3/E, точные квитанции и сохранение, затем достоверные данные для полномасштабных профессий, площадок транспорта, банка и магазинов. Не включать закрытые функции на неподтверждённых местах и не выдумывать игровые цены или маршруты.
4. Вести историю русскоязычных релизов с раздельными статусами разработки, установки и приёмки в игре. Не перезапускать основной сервер при игроках или неизвестном счётчике.

## 26.12 20:40 — следующий проверяемый этап

PR154 фактически подтверждена в GTA. PR155 объединена после 1049 локальных успешных тестов и обеих PR/push CI; локальный Pulse не запущен, фактическое развёртывание и native-регрессия не подтверждены. Продолжить безопасное подключение механик: read-only Nearby только в отдельном проверенном QA-профиле, специальная подготовка миграции 45 без ленивого изменения окружения, честный unknown при недоступности; настройки яркости телефона — точный владелец, подтверждение локального результата, отдельная проверка повторного входа/перезапуска. Fleeca — подтвердить реальные банковские места, модель NPC, измерение, радиус и серверные часы, затем связать проверенный E-вход и чтение, не включать платежи до приёмки. Не подменять отдельную QA текущим обычным сервером для операций записи; игрокам не выдавать выдуманные предметы/цены/данные.

## 26.12 19:06 — следующий видимый срез

Подключить Weather B на существующей достоверной нативной телеметрии; проверить назад, домой, Esc и отсутствие конфликтов фокуса в GTA после установки. Удалить временный чат-вход списка транспорта после подтверждённой работы Garage. Для Fleeca подготовлен изолированный CEF owner: остаются подтверждённый E-вход, связывание готового протокола допуска с реальным transport, фактические NPC/игровые часы и безопасная QA до активации. Для рюкзака наблюдателей подготовлен закрытый серверный publisher; подготовлен ограниченный клиентский наблюдатель, требуется связать доверённые жизненные циклы и отдельная двухклиентная QA. Не считать сеть или снятие проверенными.


## 26.12 18:39: следующая проверяемая интеграция

Нативные телефон/HUD/инвентарь подтверждены в закрытом тестовом профиле; модель рюкзака видна при повторном входе, но посадка и другие игроки требуют отдельной приёмки. Продолжить защищённые входы без чата: автошкола NPC/F3/E, запрет экзамена при сохранённой смене; Fleeca read-only NPC мост изолирован до фактической конфигурации и общего CEF-фокуса. Не включать неподтверждённые механики и места. Телефон: локальные наблюдаемые дата/время/погода и интерактивный Garage уже проверены в GTA; остальные приложения не активированы.


## 26.12 14:00 — приоритет фактической интеграции

First verify the newly connected trial F3/E, HUD, phone, backpack and normal camera in the updated authorized test client. Full delivery office/warehouse, construction, school and dealer remain closed until verified configurations and genuine native acceptance; no guessed sites, routes or prices. Continue supported nearby inventory and other approved existing UI paths without new speculative designs.

## 26.12 13:00: native дефекты и игровая UX-миграция

Priority actual GTA corrections (phone and HUD local native health, backpack exact server native verification, idle camera, creation draft). Remove ordinary chat entrypoints after real replacements, `/style` and `/inv` retired, other temporary diagnostics until accepted native menus. Existing appearance persisted on selection only. Next fresh owner-authorized launch verify phone/real cash, bag rear, creation preview/idle and focus. Then actual F3/E professional jobs and verified vehicle/shop profiles; no fabricated operator data.

## 26.12 12:00: приоритет действующих игровых сценариев

Existing playable native entrypoints before further isolated domain layers. Read-only cash HUD, `/mycars` and Arrow Up phone/Garage preview for strict authenticated local non-QA test launch; real native acceptance pending after new build. Fleeca read command closed until verified branch/ATM site, native NPC and server clock; no pricing or mutations. Actual native base smoke I/Esc passed; atelier preview model missing, priority fix. Full approved inventory equipment layout remains incomplete; implement against verified source and actual supported state, no fake controls.

## 26.12 11:00: двадцать первая параллельная интеграция

Fleeca — closed A2 cash recovery/history, next explicit actual card/fee policy and real trusted transport; no assumed fee sink. Electro — independent accepted usage chain, next actual energy source and exact charge settlement under explicit operator terms. Phone — uninstalled local focus/browser client owner, next genuine endpoint provenance and shared owner integration under native acceptance. Preserve closed flags.

## 26.12 10:00: двадцатая параллельная интеграция

Fleeca — closed bank/ATM cash entry and withdrawal settlement for explicit verified zero-fee and single-operation authorization only; actual fees/limits/card rights pending. Electro — independent energy storage/estimate, next actual operator profile and guarded consumption/charging settlement. Phone — private accepted endpoint bridge, next genuine native focus/transport provider and real GTA acceptance. No activation.

## 26.12 09:00: девятнадцатая параллельная интеграция

Fleeca — closed A2 focus/selected-site binding and exact pending recovery, next verified terms and actual native transport. АЗС — closed approved A reconnect presenter, next real operator profile/native transport, Electro separately. Messages — closed accepted exact-page read marker / recovery, next actual native focus and whole-page evidence. Preserve disabled flags and test actual GTA before activation.

## 26.12 08:00: восемнадцатая параллельная интеграция

Fleeca — closed durable transfer and approved A2 read-only CEF; next actual terms/host and pending intent authority. АЗС — closed durable typed liquid intent and scoped reconnect; next approved CEF reconnect, actual operator profile, separate Electro. Garage — closed exact inspected-row route wired through current native phone host opt-in, next verified native focus/presentation, actual waypoint transport and GTA. No activation.

## 26.12 07:00: семнадцатая параллельная интеграция

Fleeca — closed guarded two-party transfer, actual sender receipt recovery; next durable intent and verified tariff/service rights. Garage — closed exact native waypoint request and local confirmation helper, next actual trusted row/focus/native transport before route activation. Messages — fresh selected owner discovery and exact recovery in existing approved presenter; next native focus/presentation and unresolved policy. No real GTA acceptance. Fleeca choice pending.

## 26.12 06:00: шестнадцатая параллельная интеграция

Fleeca — closed portfolio with exact receipts and trusted maturity status, actual rate/funding/card terms pending. Garage — exact accepted-only native location observation, next safe route contract with actual selected owner and verified native callback, no guessed data. Messages — durable pending intent and fresh related host recovery, next private recovery of original pending relation without arbitrary client IDs and actual focus binding. No CEF/native activation.

## 26.12 06:00: результаты ежедневного аудита

Сначала закрыть нативную приёмку и реальные операторские данные, затем завершать существующие контракты. Приоритеты после уже утверждённого courier: безопасное восстановление операций, актуальные данные гаража, совместимые детали и проверенный банковский тариф. Идеи на будущее (предложения, не утверждённые задачи): (1) профессия дорожной помощи/эвакуатора с проверенными заказами и существующим служебным транспортом, требует нативного сцепления; (2) журнал обслуживания личных авто и износ от подтверждённого пробега, после топлива/LS Customs, без произвольного списания; (3) бюро находок с ограниченной проверяемой выдачей владельцу, после проверки инвентаря и правил хранения. Не внедрять эти идеи вместо основных механик.

## 26.12 05:00: пятнадцатая параллельная интеграция

Fleeca — closed mature principal return, verified terms and interest funding/payout remain pending. LS Customs — approved A2 private read/estimate; next native installed-state/preview proof, ownership retention and actual atomic installation contract. Phone — trusted own conversation composer/send, persistence-only status and exact recovery in current private focus; next durable cross-focus receipt recovery and real display authority. Browser matrix and independent visual review PASS (240 screenshots); native GTA acceptance absent.

## 26.12 04:00: четырнадцатая параллельная интеграция

Fleeca — closed term principal escrow, next actual policy/time/card and full maturity/return. LS Customs — immutable historical observation CAS, next verified permanent native observation and ownership retention before activation. Phone — Contacts B private actual owner-scoped address book, search/removal and host-only add; next trusted native focus/display/compose/send. Fleeca visual decision pending, no actual GTA acceptance.

## 26.12 03:00: тринадцатая параллельная интеграция

Fleeca — durable opening intent/receipt recovery, actual policy and safe absent-receipt resolution pending. LS Customs — model-compatible scoped closed estimates, next actual installed-state authority and native preview/install/atomic receipt. Phone — Messages A read-only private CEF, next actual display proof, composer/receipt and approved Contacts B. Fleeca design decision pending; no actual GTA acceptance.

## 26.12 02:00: двенадцатая параллельная интеграция

Fleeca — closed native host and exact opening recovery lock; actual fee/card/clock/site and focus/consent integration pending. АЗС — private owner-approved A CEF, corrected visual comparison and real Chrome matrix PASS; actual operator data, logo mapping and Electro not ready. Phone — private Garage A and original shell, actual ownership read/pagination, visual PASS; native focus/route/parking/delivery absent. Next approved Messages/Contacts presentation or first confirmed native host; LS Customs A2 foundation only with actual compatible model policy. No GTA acceptance.

## 26.12 01:00: одиннадцатая параллельная интеграция

Fleeca — closed bank balance/history read, actual card, tariff and clock terms still pending. Телефон — private host and genuine existing garage registry view, native focus/presentation, true parking/location and route/delivery not proven. Автосалон B4 — private CEF, approved 16 states, Chrome fixture matrix and designer visual PASS; native GTA acceptance remains pending. Native GTA acceptance pending.

## 26.12 00:00: десятая параллельная интеграция

Fleeca — internal guard for deposit/withdraw principal, pending verified fees/current card. АЗС — conformance of candidate operator data, actual profile/assets/GTA proof still needed. Телефон — личный гараж read-only, next same-world projection and native route/parking semantics. New showroom B4 and LS Customs A2 final designs approved; priority bounded B4 implementation with existing genuine showroom contract, no actual GTA claim. Fleeca choice pending.

## 25.12 23:00: девятая параллельная интеграция

Fleeca — closed assessment of paid initial card against candidate window; actual terms/clock/current rights unresolved. АЗС — closed native stop/engine check and transition invalidation, next verified operator profile/GTA calibration, separate Electro. Телефон — exact own-related target capability, next genuine native focus/first-contact or scoped Garage reads. Garage A final; showroom/LSC revised proposals and Fleeca pending. Native acceptance remains pending.

## 25.12 22:00: восьмая параллельная интеграция

Fleeca — closed renewal of tracked windows; actual verified time/card terms still needed. АЗС — private scoped typed payment/snapshot/recovery; next genuine native adapter and operator profile, separate Electro. Телефон — guarded selected-session contacts CAS; next trusted native target/presentation. Garage and Fleeca variants pending owner choice; approved AЗС 13 states audited. Research Majestic RP references before significant new design, then original alternatives. GTA pending.

## 25.12 21:00: седьмая параллельная интеграция

Fleeca — closed managed future usage; next verified clock/card terms, renewal. АЗС — private exact typed liquid purchase and receipt; next actual station/model config, trusted native adapter and separate Electro. Телефон — private lifecycle and presentation verifier; next contacts CAS session and real host. Fleeca visual variants awaiting choice; gameplay still closed, GTA not verified.

## 25.12 20:00: шестая параллельная интеграция

Fleeca — partial committed usage ledger; next verified full coverage and actual policy. АЗС — immutable typed liquid storage, no typed sale; next quote/storage alignment and guarded typed receipt. Телефон — exact trusted view acknowledgement; next actual selected-session adapter and approved Messages interface. Messages A approved; Contacts B approved; 12 selected states delivered. Gameplay closed, native GTA acceptance pending.

## 25.12 19:00: пятая параллельная интеграция

Fleeca — точная оценка комиссии/квоты по явной политике, без списания. АЗС — закрытая оценка совместимости топлива и актуальная котировка, не разрешение на покупку. Телефон — приватный постоянный маркер входящих и ограниченный счётчик непрочитанных. Вариант АЗС A утверждён, дополнительные состояния готовы; фактическое подключение следует после достоверных серверных данных и адаптера. GTA не проверена.

## 25.12: четвёртая параллельная интеграция

Fleeca: закрытое чтение доступности операций отделения/ATM, текущая активация/тарифы ещё не определены. АЗС: привязанный к водителю приватный снимок топлива и денежных ограничений, только оценка, не продажа. Телефон: проверенная сессия отправки, ограничение частоты и точное восстановление квитанции. Далее — явно заданная политика банка/топлива и достоверный учёт прочтения. Дизайн АЗС правится отдельно на согласование, native GTA ожидается.

## P3: третий параллельный срез

Fleeca guarded paid branch opening/recovery, next guarded account cash access. Fuel: explicit five-type metadata and exact quantity bounds, next trusted driver/station data binding and approved typed policies. Phone 70 private text messaging and paged history, next selected-session/rate and durable unread. Design: owner selects variants before CEF; wide AЗС concept expanding requested fields; no public boot/activation.

## P3: второй параллельный срез

Fleeca: explicit branch/ATM access context and schedule, next guarded paid opening and native verified points. Fuel: private atomic guarded settlement/recovery, next lifecycle/consumption with explicit rates. Phone 67: revisioned durable contacts, next private messages and confirmed phone/SIM/CEF rules. No activation before actual GTA/profile validation.

## P3: параллельная разработка трёх направлений

Economy 62: explicit billing quote/window only (not payment), next verified service settlement/access. Transport: read-only private refuel station quote and one-time guard, next atomic guarded settlement/recovery, actual native rates/points separately. Phone 64: explicit internal routing identity and exact contact lookup, next durable saved contacts, approved dialable numbers/SIM conditions and Figma before UI. Coordinator integrates separate branches/unique migrations, combined regression and exact-head CI, no public activation.

## P3: Fleeca первая карта

Migration 61, explicit versioned fee quote for three tariffs (no actual/default prices), atomic same-key cash fee/account numbering/card opening receipt. Legacy/unlinked opening rejected, no charge on repeat or failed opening. Далее explicit monthly period/time basis and billing policy, limits, transfer fee/cashback, deposits, actual branch/ATM+approved Figma. No public activation.

## P3: Fleeca внутренние переводы

Migration 60, минимальный recipient lookup account/static ID и атомарный перевод amount+explicit fee без изменения cash, sorted character/account locks and durable historical receipt. No native/CEF/activation. Далее явная версионированная tariff policy без guessed defaults, first card cash fee в той же транзакции открытия, reconciliation conflicting fee versions before real charges. Monthly periods, limits, card changes/block/cashback/deposits separately before actual branch/ATM/phone profiles and GTA.

## P3: Fleeca foundation

Migration 59, explicit sequential owner-scoped account and atomic cash↔bank move; storage and CI only. Далее independent internal bank-to-bank transfer with sorted character locks and exact server recipient/fee quote, then reconcile latest owner fee schedules (earlier vs later versions), monthly cycle/limits/card activation + same-tx initial cash fee. Actual branch/ATM points/time and NPC/CEF based on approved existing Figma; no account or fees enabled until verified.

## P3: платная заправка / переход к Fleeca

Fuel domain 57 + read-only owned movement + trusted atomic refuel 58 готовы независимо от native config. Реальный расход, заправки, engine and UI не активировать без параметров моделей/станций и native acceptance. Next independent P3 Fleeca: authoritative account/ledger core then cash transfers, branch registration and ATM; reuse cash, follow owner requirements; do not mock balance, bank fees, card or rates.

## P3: native observe личного транспорта

Private garage observation + отдельный bounded movement sampler готовы, без timer/fuel mutation/remote. Далее explicit approved profile (capacity/initial/consumption), reset events и closed server pulse, operation keys/recovery + zero engine policy только после подтверждения API/калибровки GTA. Без подтверждённых ставок вместо выдуманного игрового расхода продолжать независимую серверную atomic paid refuel основу с explicit station tariff и cash ledger; native activation ждёт реальных параметров.

## P3: топливо личного транспорта

Внутренний durable домен fuel 57: explicit init/read/consume, historical replay, owner scoped, без автоматического заполнения. PGlite и отдельный opt-in real PostgreSQL CI; не активируется. Далее audited native owned vehicle identity/lifecycle/driver telemetry, explicit model capacity/rates, атомарная платная заправка с cash ledger, Figma-first HUD/помпа; цены и реальные координаты пока не подтверждены. Fleeca следующий независимый приоритет при блокере.

## Текущий срез P2: наличные в HUD

Серверный read-only snapshot, native sampling и Figma/CEF наличных готовы на закрытом профиле; далее P3 fuel foundation. Флаг false до интеграции и native acceptance. После этого P3 транспорт/топливо и Fleeca.

## Суточный защитный аудит 25.12.2026 06:00 (Кирилл UTC+7)

- Main PR106 d2acddf, push CI 51675925868 зелёный. pg 8.16.3/PGlite 0.3.16, `npm audit --omit=dev`: реестр сообщил 0 известных уязвимостей, не полная проверка безопасности. PR/issues открытых нет. Node 14 EOL остаётся, compatibility менять только отдельно.
- Boot: selectedContext после spawn, storage lazy, закрытые adapters при explicit config; все новые dealer/профессии false, trial true, welcome false. Атомарные owner+character SQL locks для покупки и квитанции, один durable ledger debit+owned vehicle, protected parcel/shift constraints и unique active construction task; реальные тесты CI не равны GTA.
- Выявлены 8 отсутствующих real-PG opt-in suites в CI; добавлено выполнение каждой на новой disposable runner DB с pass/skip guard и regression inventory, без рабочей БД. [Приёмка автосалона](docs/DEALER_ACCEPTANCE.md) и read-only profile preflight. После native acceptance — согласованная активация. Пока PC недоступен, P2 authoritative cash HUD (не фейковая карта), затем P3 топливо/транспорт/Fleeca.

## Автосалон: контролы и закрытая приёмка

Editable Figma, scoped active-only rotation/zoom, browser matrix и native-double/PGlite flow готовы. Следом сценарий ручной GTA-приёмки, подтверждённая конфигурация сцены/предложений и фактические проверки; до них обычный флаг false. При отсутствии PC далее независимый проверяемый приоритет.

## Автосалон: CEF selection и локальное превью

Связь current-generation CEF selection → модель/камера в bundle; сквозной isolated boot/PGlite/native doubles и Chromium проверены. Следом существующий Figma + доступные native-active controls зума и вращения, затем закрытая GTA-приёмка. Флаг false.

## Автосалон: локальное превью и камера

Изолированный controller и 8 native-double сценариев: подтверждённая модель, streaming timeout, local handle, safe camera, bounded zoom/rotate и cleanup. Следом current-generation CEF selection / bundle / close lifecycle; потом доступные controls и натурная приёмка. Флаг false.


## Автосалон: профиль нативной сцены

Опциональная closed geometry и native-only snapshot готовы. Следом локальный lifecycle модели и камеры с bounded loading/cleanup, затем синхронизация выбора CEF и явно проверенный ракурс. Реальные сцены, GTA-приёмка и флаг отдельно.


## Автосалон: закрытый boot и общий E

Сквозной сервер и собранный клиент, HUD, общая E, совместимость mixed boot и один debit/receipt/ack проверены на disposable PGlite и native doubles. Флаг false. Следом закрытый профиль сцены, local preview и camera cleanup, затем приёмка в GTA и реальные предложения; без fake характеристик или оплаты.


## Автосалон: закрытый native browser owner

Изолированное окно, явное взаимодействие, exclusive modal focus, browser generation, безопасное восстановление и регрессии включая actual adapter/PGlite готовы. Следом entry/bundle, общий E/подсказка, закрытая регистрация server adapter и mixed boot; затем подтверждённый scene/local preview и camera lifecycle. Реальные цены/точки, экономика и GTA отдельно, флаг false.


## Автосалон: редактируемый Figma и закрытый CEF

15 полноэкранных editable состояний и проверенный Chromium CEF на четырёх разрешениях; новый экран не содержит fake характеристик/оплаты, world native. Следом native browser owner, current generation/ready, E/focus, безопасная сверка/закрытие; после изолированных регрессий — проверенный профиль нативной сцены, камера, фактические данные и GTA. Флаг false.

## Автосалон: восстановление на native клиенте

Пройдены native doubles и сквозной adapter/PGlite: полный restart без quoteId, одна покупка, потерянный ответ ack, открытие нового предложения лишь после явного действия. Следом approved showroom, cash-only CEF с recovery/error/empty states, trusted focus, E, bundle/entry. Реальные цены/координаты и GTA-приёмка остаются отдельно; flag false.

## Автосалон: долговременная серверная recovery

Проверены additive миграция, SELECT без потерянного токена и запрет новой покупки до явного подтверждения старой квитанции. Далее закрытый native client discover/ack и полный restart e2e; затем approved showroom CEF. Флаги false, фактические данные и GTA-приёмка отдельно.

## Автосалон: закрытый native client bridge

Автоматически проверены корректный snapshot, native controls, закрытие/таймаут и восстановление покупки без повторного списания через actual серверный adapter/PGlite. Не активирован, клиентский модуль вне bundle. Следом recovery при полном рестарте клиента, затем approved showroom CEF и focus/E/boot. Реальные цены/точки, характеристики и GTA отдельно.

## Автосалон: совместимость конфигураций

Закрытая проверка совместимости точек со всеми существующими standalone и validated shared режимами пройдена автоматически. Следом закрытый native client bridge и его регрессии, затем approved CEF и согласованные реальные данные. Флаг false; production boot и GTA отдельно.

## Автосалон: закрытый адаптер

Автоматически проверены закрытые профиль и обработчики запросов. Далее согласовать mixed topology с существующими работами и школой, затем native client/focus и approved CEF; фактический каталог, точки, экономика и GTA-приёмка отдельно. Флаг false, boot не подключён.

## Автосалон: внутреннее предложение и квитанция

Внутренняя сессия предложения автосалона связывает подтверждённую точку и реальный DB каталог с purchaseAt; повтор покупки заменён exact settlement. Следующий срез: закрытый native adapter/profile и тесты конфигурации/событий без CEF; данные и GTA-приёмка отдельно.

## Инвентарь: восстановление потерянного ответа

Проверены гонки read, timeout и потеря подтверждения реальной мутации: восстановление DB снимка и однократное действие, без новой записи. Нативная приёмка профессий и фактические ставки ждут GTA. Следующий доступный ранее утверждённый P3 срез — серверная сессия предложения автосалона и проверенной точки на основе purchaseAt, флаг закрыт.

## REGAL DELIVERY: ревизии защищённых посылок

Сверка посылок в открытом инвентаре при expiry или повреждении: сохранённый слот и ревизия читаются через общую систему инвентаря, без второго хранилища. Далее обработка гонок инвентарного чтения; реальные GTA и баланс ожидают доступа.

## REGAL DELIVERY: неизвестный результат передачи

Потерянный результат передачи теперь сверяется чтением подтверждённой оплаты и фактического прогресса; неполученный ответ не вызывает повторную выплату. Далее синхронизация карточки защищённой посылки и инвентарной ревизии. GTA/баланс ожидают доступа.

## REGAL DELIVERY: сроки, GPS и квитанции

Проверены клиентский срок, закрытие устаревшего окна и очистка GPS даже без HUD; подтверждённая квитанция не исчезает при истечении следующего адреса. Далее потеря ответа/timeout и сверка неизвестного результата. GTA/баланс ожидают доступа.

## REGAL DELIVERY: восстановление выданных заказов

Восстановление выданных заказов при потере службы или отключённой пакетной выдаче проверено с реальным хранением PGlite; выдача/возврат защищены, срок и оплата не меняются. Далее клиентские сроки и коррелированные квитанции. GTA/баланс ожидают доступа.

## REGAL DELIVERY: достоверный диспетчер

Пеший режим и недоступный транспорт: реальный карьерный ранг, честные статусы и восстановление только после подтверждения службы, ошибки требуют нового E. Сквозная проверка walking-only с actual boot/PGlite и четырьмя разрешениями. Далее проверить пути закрытия/восстановления заказов при истечении SLA и конфигурационных сбоях (предотвратить застрявшую смену), GTA/баланс ожидают доступа.

## REGAL DELIVERY: единые пороги рангов

Операторские пороги курьера подключены к диспетчеру, транспорту, складу и SQL-гейтам; тесты на сниженные и повышенные значения, реальные XP/права, reconnect. Финальный баланс после GTA. Следом проверка правдивых статусов и ранга диспетчера при недоступном служебном транспорте.

## REGAL CONSTRUCTION: готовность профиля к приёмке

Read-only [проверка профиля и игровая матрица](docs/CONSTRUCTION_ACCEPTANCE.md) подготовлены; полная standalone/mixed конфигурация проверяется без запуска. Следом при доступной GTA отдельная нативная приёмка и замер баланса. Пока ПК недоступен, приоритет — регрессии существующих систем и незавершённые зависимости курьера.

## REGAL CONSTRUCTION: сквозная закрытая проверка

Закрытый сквозной сценарий клиента и сервера: F3 → маршрут → прораб → смена → материал → reconnect → строительство → единственная оплата → отчёт. Совместные курьер и автошкола проходят регрессии. Следом read-only preflight и инструкция нативной приёмки; флаги остаются закрытыми.

## REGAL CONSTRUCTION: рабочий HUD и E

HUD 4 состояния + единый E, интеграция real packaged client. Полный закрытый профиль строителя всё ещё требует комплексной проверки (client entry ↔ server ↔ DB) и нативной GTA-приёмки/баланса; после этого согласованная активация.


## REGAL CONSTRUCTION: прораб и отчёт

CEF прораба (начало/активная/отчёт), native adapter на единой client session и 4 разрешения готовы. Следом HUD и общая E, затем полный closed loop и GTA.

### Ежедневный аудит 24.12, 06:00 (base a42a9dd)

PR82 push CI 51449408899 green (real PG/Node14), 397 локальных тестов, pg 8.16.3/PGlite 0.3.16, embedded Node 14.10.1 EOL сохраняется для совместимости; не обновлять без отдельного теста. Boot construction standalone/shared с одним координатором, exact selection & appearance hooks; migration55 FK shift+character, partial unique active shift/task, paid_at/balance/report checks. Release manifest unchanged: trial courier true; full delivery/school/builder flags false; water false. Open issues/PR отсутствовали перед срезом. Нет доступа к рабочей БД, лаунчер/туннель не менялись; нативная приёмка всё ещё требуется.


## REGAL CONSTRUCTION: клиентская сессия

Внутренняя клиентская сессия и отдельный material renderer готовы; следом настоящий foreman/report CEF, контекст HUD и единая E binding, затем закрытая интеграционная и native приёмка.


## REGAL CONSTRUCTION: F3

Каталог, native-map fallback и карточка профессии готовы. Далее клиентский E/GPS, renderer bundle, рабочая CEF сессия по оставшимся экранам и нативная проверка.


## REGAL CONSTRUCTION: общий профиль

Закрытая серверная регистрация и один координатор профессий/экзамена, проверка конфликтов рабочих точек; следом F3 shared directory, клиентский renderer, E/GPS и CEF. Никакой активации до GTA-приёмки.


## REGAL CONSTRUCTION: client prop

Реализация локальной модели и тесты жизненного цикла готовы; следующий срез — единый закрытый профиль/boot, далее F3, CEF и общий E/GPS. Реальная GTA-приёмка отдельно.


## REGAL CONSTRUCTION: переносимый материал

Серверный короткий visual lease из сохранённого поручения с очисткой/восстановлением готов; следом client native prop с обработкой стриминга, attachTo и проверкой, затем F3/CEF/HUD. Нативно ещё не принято.

## REGAL CONSTRUCTION: форма и каска

Серверный внутренний адаптер временной формы готов; общий слой одежды, проверка головного prop и повторный вход. Дальше переносимый материал, клиент и единый профиль; не включать до проверки настоящей GTA.

## REGAL CONSTRUCTION: 23.12, серверная сессия

Статический прораб s_m_y_construct_01 и нативный сценарий WORLD_HUMAN_HAMMERING подключены во внутреннем адаптере; сроки, позиция, нативный контекст и общий lease защищают оплату. Без установки в boot и без GTA-приёмки. Следом prop/форма, F3/CEF/HUD, совместный профиль с доставкой/школой.

Порядок зависит от результатов приёмки, а не от обещанной даты. Текущая готовность по системам: [SYSTEMS.md](SYSTEMS.md). Исторические интерфейсы и код вне этого репозитория не переносятся автоматически.

| Очередь | Что делать | Условие перехода |
|---|---|---|
| P0 · Проверяемый запуск | Изолированный тестовый RAGE:MP, зафиксированные версии клиента/сервера и Node для тестов, запуск с локальным конфигом; минимальный CI для синтаксиса и автотестов | Зафиксированы SHA, версия и чистый запуск рантайма. Реальный клиент заходит, видит спавн и чат, выходит и возвращается. На VPS ничего не развёртываем для этой локальной проверки |
| P1 · Аккаунт и персонаж | Сессия, миграции тестовой БД, создание/выбор персонажа, подтверждённый спавн. CEF на токенах Regal, диспетчер фокуса, ошибки/загрузка/пустой слот | Повторный вход сохраняет персонажа; выход чистит состояние; запрос не может выбрать чужого персонажа; модель и позиция не конфликтуют со стартовым обработчиком |
| P2 · Базовый цикл игрока | HUD, чат/уведомления, базовая экономика и инвентарь. Общий серверный журнал операций и атомарные изменения | Игра получает реальные значения; повтор запроса не повторяет платежи/выдачи; состояние переживает перезапуск и удерживает стабильное время кадра |
| P3 · Транспорт и работа | Покупка/гараж/парковка, топливо, первая работа новичка; дальше телефон, банк, тюнинг и расширение профессий по фактическим зависимостям | Сквозной сценарий: оплатить → получить → использовать → сохранить; пройти его на тестовой БД и реальном клиенте |
| P4 · Закрытая альфа | Модерация, журналы, роли, бэкап и восстановление, тест нескольких игроков, алерты, развёртывание и откат | Изолированные данные, отработанные восстановление и откат; нагрузки измерены; известные блокеры устранены |
| P5 · Публичный запуск | Контролируемый релиз, мониторинг ошибок и роста нагрузки, канал баг-репортов | Согласованный объём запуска, безопасная конфигурация и ответственные за инциденты. Тестовый конфиг с 127.0.0.1 не используется как публичный |

## Очередь после суточной проверки 22.12.2026

1. **P0/P2: автоматические проверки хранения.** Реальный PostgreSQL проверяет миграцию «Окружения», конкурентный перенос и повторное подключение в CI. Рабочая БД и подключение к игре не участвуют.
2. **P2: внутриигровая приёмка.** Отдельно проверить вид рюкзака и сохранение, фокус I/Esc и состояние «Окружения» на закрытом тестовом стенде. Флаг «Окружения» до приёмки выключен; нативные предметы на земле ещё не отрисовываются.
3. **P3: транспорт и первая работа.** Гараж, денежный журнал и внутренняя атомарная покупка автомобиля подготовлены. Внутренний курьерский цикл сохраняет доставку и выплату. Закрытая игровая сессия и клиентский HUD/маршрут подключены; визуальная проверка Figma/Playwright пройдена; пробный маршрут аэропорт → площадь Легиона настроен и разрешён только на закрытом стенде; следом нативная приёмка и балансировка; не показывать оплату, тест-драйв и топливо до серверного контракта.
4. **До публичного запуска:** отдельно проверить поддерживаемую RAGE:MP-сборку с обслуживаемым рантаймом. Встроенный Node 14.10.1 нужен текущему стенду, но ветка [Node 14 больше не поддерживается](https://nodejs.org/en/about/eol). Не менять рантайм рабочего стенда до сквозной проверки.

## Суточный защитный аудит 23.12.2026 06:00 (Кирилл UTC+7)

- Проверена актуальная база main PR58 (a22bc8d), CI запуска main 51182120936 успешен: отдельные PostgreSQL-фикстуры, синтаксис, пакет клиента, фиксированный Node 14.10.1/pg 8.16.3. Локально `npm ls --depth=0` подтверждает pg 8.16.3 и PGlite 0.3.16, открытых PR/issues нет. Не запускались живой сервер, REGAL QA или база игроков.
- Boot: новый выбранный контекст становится доступен после завершения spawn, подключение к хранилищу отложено, режим без логина не регистрирует закрытые адаптеры. В main PR58 пробная доставка true, выдача воды false, новые склад/офис/форма false; не расширять тестовый профиль без сохранения взаимоисключающих условий. Новый флаг школы false.
- Инварианты 50–52: одна активная смена на персонажа, привязка заказа к смене/персонажу и единственной защищённой посылке, запрет посылок в общих контейнерах/выдаче, деньги и XP через подтверждённую операцию; одна лицензия на персонажа/категорию с unique exam ID, выдача только через проверенный практический экзамен. Новые временные машины не создают личного владения.
- Риски остаются: Node 14 EOL (не менять до нативной совместимости), нативные точки/форма/жесты/посадка и реальный доход не приняты. Общая активность и транспортный доступ ещё не интегрированы; приоритет курьера сохранён, QA не развивать.

## Приоритет расширения REGAL DELIVERY

- [Утверждённое ТЗ](docs/superpowers/specs/2026-12-22-regal-delivery-design.md) и [план](docs/superpowers/plans/2026-12-22-regal-delivery.md): смена, F3, офис/NPC и диалог пешей смены/отчёта готовы в закрытом режиме, защищённое выдаваемое имущество и XP на внутреннем контракте 51; склад и привязка одиночного игрового рейса подключены под отдельным выключенным флагом; карточка заказа 2:138 реализована, квитанция/восстановление 2:66/2:78 реализованы, серверный этап передачи/нативный жест подключён, F3 с нативной картой как промежуточный путь (встроенный слой ждёт проверенной геопривязки), временная форма подключена в отдельно выключенном режиме, внутренний экзамен и права A/B (52) готовы к интеграции, далее учебный/служебный транспорт, ранги и набор типов заказов, маршрутов и пакетная доставка. Не включать неполные новые механики на стенде.
- Реестр временных ТС и закрытый внутренний контроллер автошколы готовы: выдача у точки, привязка текущему персонажу, проверка экзамена, отзыв и очистка без изменения личного владения; закрытый boot/таймер и временная команда практической приёмки под false, нативный GPS и защита посадки подключены, NPC/F3/HUD ещё не готовы. Ранги/права, служебные смены и native fleet связаны с диспетчером и складом; CEF выбора, возврата, восстановления и отчёта из Figma проверен в браузере. Отдельный транспортный флаг false, реальные площадки и GTA-приёмка обязательны. Общий координатор и единый native fleet для доставки/экзамена подключены в отдельно выключенном режиме: взаимоисключение по персонажу и сохранённой смене, фактическое право A/B после экзамена. NPC/F3 автошколы и подтверждённый выбор A/B по E, native GPS и одноразовый offer подключены под отдельным false-флагом. Следом дальность, хрупкие и пакетные заказы.

## Ближайшая проверка P0

1. Владелец уже подтвердил вход из GTA 5 на существующий облачный стенд; после каждого запуска обновляется только `main`. См. [архитектуру и ограничения выкладки](ARCHITECTURE.md).
2. На согласованной тестовой ревизии сверить загруженный SHA и отдельно проверить спавн, чат и повторное подключение. Персонажей и сохранение в тестовой БД принимать отдельным сценарием P1.
3. Код и CEF проверять независимо от доступа к стенду. Держать незавершённые изменения в PR; слияние в `main` готовит выкладку при следующем запуске. Рантайм на ПК владельца не запускать, рабочую схему подключения не менять.

- 23.12: закрытые городские одноадресные заказы REGAL DELIVERY, проверка ранга/прав/назначения в транзакции. Флаг false, реальные координаты и баланс требуют GTA-приёмки; далее хрупкие грузы и пакетная доставка.

- 23.12: внутренний тип заказа и терминальное повреждение хрупкого груза (53); оплата только при подтверждённой целостности, потеря наблюдателя не штрафует. Нативный наблюдатель/CEF и batch следующие, режим не активирован.

- 23.12: нативный наблюдатель хрупких грузов (500 мс, только подтверждённые выборки водителя), восстановление назначения, отказ оплаты без поездки/ТС рядом; CEF/склад/HUD подключены, флаг false до GTA-приёмки. Следом batch.

- 23.12: пакетный серверный домен 54, отдельные защищённые адреса, выдача целиком, сохранённый прогресс и точные выплаты. Следом закрытый адаптер, маршрут/CEF 1:6, HUD и нативная проверка; пакет не активирован.

- 23.12: серверный склад пакетных заказов под false-флагом, реальные группы/ранги, защищённый выбор адресата, прежняя передача и восстановление прогресса; следующий этап клиент Figma 1:6, GPS и HUD.

- 23.12: CEF пакетного маршрута 1:6 и выбор объёма 2:29, отдельные подтверждённые адреса, HUD/квитанции/восстановление и свежий GPS из инвентаря; нативная карта вместо выдуманного растрового маршрута. Далее формула оплаты, реальные адресаты/точки, калиброванная карта и GTA.

- 23.12: серверная формула расчёта оплаты в закрытом профиле; фиксированная квота и отдельные квитанции, пакет без повторного начисления за полный путь каждого адреса. Ориентиры и матрица фактического дохода/час в DELIVERY_BALANCE.md, GTA-замер не выполнен.

- 23.12: нативные статические NPC адресатов под выключенным флагом; отказ выдачи/передачи и атомарный rollback при недоступности, пакет сохраняет независимую сдачу оставшихся адресов. Дальше геопривязанная карта и проверенные реальные точки/приёмка GTA.

- 23.12: интерактивная XY-схема F3 и 1:6 по подтверждённым точкам, без ложного уличного фона, масштабирование/перетаскивание и выбор с прежним GPS. Следом локальный проверенный дорожный слой с геопривязкой, реальная GTA-приёмка и замер экономики.

- 23.12: флаг выключенного локального дорожного слоя, SHA256/PNG/ориентиры,
  отображение в F3 и 1:6 с общим масштабом, fallback при отсутствии.
  Реальный разрешённый PNG и ориентиры ещё не предоставлены. Следом
  закрытая приёмка всех зависимостей курьера, фактические точки и баланс.

- 23.12: единая закрытая проверка всех зависимостей REGAL DELIVERY, read-only проверка профиля и совместный server entry point на PGlite с нативными double. [Матрица приёмки](docs/DELIVERY_ACCEPTANCE.md); реальная GTA и доход/час остаются.

- 23.12: владелец принял простой REGAL CONSTRUCTION и макет. Домен 55 в закрытом виде, отдельно от курьерской экономики, общие lock и cash ledger, реальный серверный адаптер далее. Общий редизайн только после механик.
