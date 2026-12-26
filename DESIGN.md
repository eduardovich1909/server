# Regal RP: дизайн-система

## 26.12 21:14 — экран выбора персонажа, восстановление утверждённой композиции

Оригинальный редактируемый Figma: https://www.figma.com/design/wPhvMPI2ZVRqRbVZSH7MuZ?node-id=12-64 . В режиме выбора используются нижняя галерея из трёх карточек (два доступных слота и статически заблокированный третий), минимальные собственные данные и общий CTA после выбора реальной точки входа. Пропорции исходного ряда, Inter, красная рамка выбора и скромные полупрозрачные панели сохранены; фиктивные данные аккаунта, уровни, балансы, цена слота и демонстрационный игровой фон не переносятся. Настоящая сцена остаётся видимой в центре, текущие редактор создания, точная корреляция входа и pending/unknown не меняются. Отдельная нативная проверка камеры и приближения ещё необходима; визуальный браузерный тест не считается GTA.

## 26.12 19:06 — телефон: отдельное приложение «Погода»

Дизайнер в новом редактируемом [листе сравнения](https://www.figma.com/design/9ORqWHniI80V6EH6imStxa?node-id=1-2) сравнил A (центральная карточка) и B (свободная типографика), выбрал [B](https://www.figma.com/design/9ORqWHniI80V6EH6imStxa?node-id=1-23). Исходный макет не изменён. Реализован B в утверждённом shell 410×864: текущие условия крупно, компактная карточка времени и даты, назад и существующий home indicator. Состояние неизвестности показывает недоступность отдельных значений, не выдумывает температуру, прогноз, географию и бонусы. Реальные Chromium-фикстуры на 4 разрешениях включают дождь, смену погоды и отсутствие данных, геометрия всех прежних экранов сохранена; это не GTA.


## 26.12 18:39: компактная читаемость телефона

Нативные lock/home показывают подтверждённые игровые дату, часы и погоду. Исходная утверждённая сетка 4× и положение телефона сохранены. Независимая визуальная проверка восьми кадров Chromium на четырёх разрешениях отметила слишком мелкие подписи при 720p. Порог компактного режима до 800 px: увеличены надписи без изменения размеров ячеек и иконок; длинная Weazel News остаётся на одной строке, отключённые приложения сохраняют disabled. Реальный календарь пока только превью.


## 26.12 14:44 — автономный игровой дизайн

Новое постоянное указание: для каждой новой системы самостоятельно изучать подходящие визуальные референсы, делать несколько редактируемых концепций и выбирать сильнейшую после визуального сравнения; разрешено создавать оригинальные изображения и SVG/иконки при необходимости, качественную типографику и плавные анимации. Native GTA остаётся реальным миром, не подменять игровую сцену генерацией и не копировать бренд/ассеты. Сохранить конкретные ранее утверждённые макеты и токены. Проверять конфликты HUD/чата/курсора/клавиш/меню и визуальные состояния. Исторические записи ниже фиксируют прежние согласования; общее прежнее правило отправить варианты и дождаться выбора для новых концепций заменено этим указанием.

## 26.12 14:00: F3 — доступная пробная доставка

Approved [F3 source 2:112](https://www.figma.com/design/WNkHaXgpWpwHL0PGFxkXZb?node-id=2-112) rechecked, existing panel geometry same (964×580 at 1440×810). Distinct honest label «Пробная доставка», description E пешком, CTA «Отметить точку выдачи». Existing title area uses scoped 34px to fit longer text; no new layout. Decorative road raster remains explicitly illustrative; native GTA GPS only, current confirmed pickup only, route buttons disabled when active or unknown. No fictitious office/warehouse/positions. Existing full courier, school and construction designs retained. Four-size Chromium fixture added to CI for exact visual verification. Actual native acceptance separate.

## 26.12 13:00: создание персонажа и нативные входы

Existing approved cinematic creation editor remains draft-only, pre-spawn; legacy post-creation /style removed. No new layout. Physical input I, ↑, F3, E with original approved UI and actual controls, no new chat command guidance. Inventory open/close actual GTA verified, backpack rear mesh defect confirmed; phone ↑ and cash HUD failed native, corrected known client API shape but require fresh native retest. AFK gameplay camera stable, do not force deliberate user mode; use documented engine idle camera reset and only exact owned script camera cleanup. Sources: [RAGE Cam invalidateIdle](https://wiki.rage.mp/wiki/Cam%3A%3AinvalidateIdle), [isCinematicIdleRendering](https://wiki.rage.mp/wiki/Cam%3A%3AisCinematicIdleRendering). Existing design source and previous browser evidence retained. No actual corrective native claim until verified.

## 26.12 12:20: причина недоступности предпросмотра ателье

Real GTA showed the existing editor with missing preview and controls; status previously generic. Existing status area now uses clear localized fixed reason, not fake successful model; layout, assets and controls unchanged. Camera preserves exact owned handle and native scene. Need native retest after verified fresh private build. No new design concept. PR139 original full browser matrix green, previous approved layouts unchanged.

## 26.12 12:00: фактическая GTA-проверка базового UI

Native 1920×1080 owner screenshot confirms existing backpack-only inventory layout, 30 and 100 slots, native character and overlapping radar; this is not the complete prior equipment layout. [Approved historical ground B editable](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=2-177) includes nearby/pack/personal panels; no definitive editable source verified for full earlier central equipment concept. Preserve actual supported state, no faux vitals/equipment/quick slots or fake native background; use authorized existing assets and owner-approved scope. Tester verified I/Esc focus restoration; /style preview model missing in observed real game, needs diagnosis. New phone preview uses previously approved unchanged visual shell and real Garage-only reads; no new design. PR138 final [standard](https://github.com/eduardovich1909/server/actions/runs/51897180189) and [Chrome](https://github.com/eduardovich1909/server/actions/runs/51897180123) green: 304/332 exact vs prior pre-fix, 28 minor raster changes ≤258 pixels, designer/coordinator PASS. [Postmerge](https://github.com/eduardovich1909/server/actions/runs/51897826067) and [Chrome](https://github.com/eduardovich1909/server/actions/runs/51897826002) passed.

## 26.12 11:00: Fleeca A2 read-only cash recovery

Утверждённая A2 геометрия, Inter и исходные SVG неизменны. Existing approved deposit/withdraw icons and existing read-only pending/historical states distinguish actual original operation, no current balance, no new payment or new layout. 16 additional runtime-renderer test-fixture captures (deposit/withdraw pending and historical at four sizes); 68 Fleeca frames total. [Exact Chrome matrix](https://github.com/eduardovich1909/server/actions/runs/51895387396) passed 332 captures (68 Fleeca, 76 Refuel, 148 Phone, 40 Customs). Designer/coordinator independently inspected all 16 new states at four sizes, PASS; original 316 captures vs PR136 final: 287 byte-identical, 29 minor raster differences ≤592 pixels. No clipping, correct icons and labels, pending all dashes and read-only check, historical saved receipt separately from current balance and read-only refresh. Docs-only final CI rerun required. No new phone or transport visual design, no native GTA acceptance.

## 26.12 09:00: закрытые состояния восстановления

Approved Fleeca A2 and Refuel A geometry retained, no new design. Fleet refuel reconnect uses neutral unknown station/vehicle/tank, original requested total, read-only result and historical receipt, explicit fresh read after known outcome. Fleeca recovery is enabled only on trusted original intent closure; no payment button or new layout. Messages A presentation guard does not change visual layout. [Initial exact-head browser matrix](https://github.com/eduardovich1909/server/actions/runs/51882176384) green: 316 captures, designer and coordinator independently reviewed six new 1080p states and smaller/ultrawide representatives. PASS geometry and honest data; 262 of 292 old captures byte-identical, 30 minor raster differences ≤651 pixels. Historical released refuel limits caption corrected to dash; 6 targeted DOM tests passed, final [Chrome](https://github.com/eduardovich1909/server/actions/runs/51882669696) and [standard](https://github.com/eduardovich1909/server/actions/runs/51882669688) passed. Designer/coordinator PASS all four corrected released states; 297/316 identical vs initial, 4 expected correction frames and 15 minor raster differences ≤651 pixels. [Postmerge Chrome](https://github.com/eduardovich1909/server/actions/runs/51883219090) and [standard](https://github.com/eduardovich1909/server/actions/runs/51883219148) green. PR135 final [Chrome matrix](https://github.com/eduardovich1909/server/actions/runs/51876750751) verified PASS, 292 frames (269 identical, 4 expected pending Back corrections, 19 minor raster differences), [postmerge matrix](https://github.com/eduardovich1909/server/actions/runs/51877378657) green. No actual GTA acceptance.

## 26.12 08:00: Fleeca A2 утверждён; Garage A route states

Владелец вернулся к A2 по точному скриншоту после просмотра A/B, A2/B2, A3/B3. [Точный исходник A2](https://www.figma.com/design/tQ2if3HUK9Zi07tQ0WaIfR?node-id=3-3), [11 финальных состояний](https://www.figma.com/design/tQ2if3HUK9Zi07tQ0WaIfR?node-id=8-2), [контракт](https://www.figma.com/design/tQ2if3HUK9Zi07tQ0WaIfR?node-id=9-2). 1920×1080, center x460 y245 1000×590, left x28 y176 538×278/right x590 y176 382×278, Inter, exact original Fleeca logo and three operation icons, local asset vectors. Preserve A2, not B2/A3/B3. Authoritative values only; unknown fee/total/access dash, disabled confirm, historical receipt distinct from current balance. Conditional quote/labelled receipt screenshots fixture only. Official Majestic bank 16.11.2026 and ATM 24.08.2026 text references checked; linked visual screenshots unavailable, no copied layout/terms. Garage approved 14:711/659 pending/unknown; actual host close only positive proof, no click action/no native activation. [Initial Chrome CI](https://github.com/eduardovich1909/server/actions/runs/51876063503) passed all four jobs: 44 Fleeca, 148 phone, 60 refuel, 40 Customs. Root/designer reviewed all 11 Fleeca 1080p and representatives, all eight Garage route frames PASS; Fleeca pending Back visual HOLD (approved disabled/dim) corrected to disabled fill/text plus fixture assertion, final exact-head rerun required. Earlier 240 fixtures 211 byte-identical, 29 minor raster differences (max 592 pixels). No live GTA claim.

## 26.12 06:00: ручные условия нативной визуальной приёмки

Независимый read-only аудит не выявил новых блокирующих визуальных расхождений в уже принятых browser fixtures; 240 скриншотов PR132 + ранее 64 B4 не равны проверке GTA. После отдельного разрешения на закрытую нативную интеграцию: фиксировать SHA, версию RAGE/CEF и выбранного тестового персонажа; реальные управление/курсор/Tab/Esc, отсутствие утечки ввода в чат и движения/стрельбы, корректное закрытие/отключение/смена персонажа/смерть, сброс камеры и фокуса, no stale events/cross-character data. Реальная игра за прозрачной панелью, день/ночь, без fixture raster; снять 1920×1080, 1366×768, 1280×720, 2560×1080 и сравнить точные утверждённые Figma.

B4: actual model/current offer, preview только подтверждённый и текущий; stale/unknown/receipt/ACK раздельно, не повторять покупку. АЗС A: true gauge/stock/type/price, stop/engine/dimension/native data, проверка доступности и точного количества, no fictitious Electro/brand/price. Customs A2: own current model/compatible parts, unknown ≠ stock; preview/install/payment недоступны, estimate expires/refresh only. Phone: 410×864 нижний правый угол, реальный lock/home/back, trusted identity, истечение 8s, typing/focus; Garage actual owned data/neutral images, registry ≠ parking, unsupported route/delivery disabled; Contacts B explicit own add/remove and full long-name focus; Messages A one-shot send, neutral pending/unknown, check read-only, persisted green only. Блокирующие ошибки: stale/cross-character data, false authority/receipt, duplicate mutation, hidden/cropped controls, focus/camera leaks.

## LS Customs A2 и Messages A: закрытая вёрстка 26.12 05:00

[LS Customs A2](https://www.figma.com/design/rFddkoAwIqg4NzLrUAIfNS?node-id=4-2), contract 4:342; exact approved compact left navigation x48/y160 252×222, bottom levels x344/y810 1144×154 and tech tabs x344/y972 1144×60, right summary x1528/y840 344×192 / expanded x1528/y700 344×332. Supported read/estimate only; shared status layout for real read/estimate pending, stale/unavailable. No fabricated native preview/install/payment states. [Messages A](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=5-314), contract 5:672, compose 5:573/605, pending 5:427, unknown 5:384, empty 5:637. Same 410×864 shell, exact recipient/composer geometry, trusted related name only, neutral pending/unknown and read-only recovery, persisted outgoing green, no delivery/read status. Original approved Figma unchanged. [Chrome matrix](https://github.com/eduardovich1909/server/actions/runs/51855844476) 40 Customs/140 phone/60 refuel in four resolutions; designer and coordinator independently reviewed all 10 Customs and 8 new Messages 1080p states + small/ultrawide representatives. PASS: approved geometry, supported-only status copy, long message wrap and locked recovery, green persisted only. Earlier 168 screenshots 150 byte-identical, 18 minor raster/expected composer differences. No actual GTA acceptance.

## Contacts B: закрытая вёрстка 26.12 04:00

[Selected Contacts B](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=11-314), contract 11:903, original phone 410×864. Shared 11:315/364/404/446/492/534, B add/remove/stale/unknown/pending/unavailable 11:576/634/699/759/819/861. Actual own names, saved-only local search, bottom sheet confirmation (no unsupported public identity search/number or fake phone status), pending locked, stale/unknown historical dim then read-only fresh list; add only private trusted host handoff. No native initiation or activation. Designer/coordinator compared all 14 Contacts states; original [Chrome matrix](https://github.com/eduardovich1909/server/actions/runs/51848597095) PASS. Accessibility follow-up preserves approved lower sheet and makes full 96-character nickname inspectable via bounded keyboard-focusable wrapping/scroll, original index and exact accessible label. [Follow-up matrix](https://github.com/eduardovich1909/server/actions/runs/51849360382): 60 new Contacts (15 states), 48 prior Garage/Messages, 60 refuel; all four resolutions; designer/coordinator PASS, no clipping or button overlap. Browser fixtures only, not native GTA.

## Messages A: закрытая вёрстка 26.12 03:00

[Selected Messages A](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=5-314), contract 5:672; original 410×864 shell 8z4A9iNKwJPKoIuTyQ2Maz. List 5:317, dialogue 5:384, loading 5:501, empty 5:466, error 5:536. Blue dot only verified unread, neutral unknown, exact own persisted history (green outgoing means recorded, not delivered/read), no fake number/typing/actual phone status. Unsupported compose/search/send controls disabled; exact selected visual subset only. Initial Chrome visual HOLD on empty/loading/error geometry; corrected centered heading/secondary copy, centered glass refresh, disabled dim controls. [Corrected Chrome matrix](https://github.com/eduardovich1909/server/actions/runs/51842850768) 48 phone screenshots (20 Messages, 28 Garage) across four resolutions; designer and coordinator reviewed all five Messages 1080p states and smaller/ultrawide representatives, PASS. Garage regression and refuel 60 PNG browser checks passed. No native GTA or message send/ACK acceptance. Contacts B 11:314 and LS Customs A2 approved originals unchanged.

## АЗС A и телефон Garage A: браузерная приёмка 26.12 02:20

[АЗС A](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=32-27) private CEF matches approved initial/expanded 1224×716/916, 460px arc and exact five fuels, availability dots and neutral brand placeholders. Real logo/profile/stock/price never fabricated. Corrected white slider thumb and red/graphite track, trusted recommendation, dashes on expired/rejected capacity, historical request/receipt and read-only recovery; four exact Figma goods optimized 93.9%. [Garage A](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=14-314) original phone shell 410×864 with inline under-car status, verified real personal rows/neutral thumbnails, six categories visible but unsupported disabled; no fake dynamic status, routes or delivery. Initial [browser run](https://github.com/eduardovich1909/server/actions/runs/51834821525) found exact refuel issues during independent visual review; corrected [run 51835388649](https://github.com/eduardovich1909/server/actions/runs/51835388649) 60+28 PNG state matrix four resolutions; designer checked all 15 refuel and 7 phone 1080p states and smaller/ultrawide representatives, coordinator independently checked. No blocking differences remaining; no actual native GTA or game transaction certification, flags/boot unchanged.

## Автосалон: утверждён B4 (26.12, 00:03)

[Final 16 editable states](https://www.figma.com/design/soAgv5LqbEOx4kAnAraddA?node-id=9-15), contract 9:642/643. Selected exact initial 9:16/confirm 9:51; loading 9:80, empty 9:117, insufficient 9:154, pending 9:193, reconciliation 9:230, unknown 9:267, receipt 9:306, ack pending 9:351, recovery 9:394, receipt unchecked 9:431, ack unknown 9:470, error 9:515, recovery receipt 9:552, active preview 9:595. Owner selected B4 bottom cockpit after requesting overall closer Majestic style; A4 excluded. 1920×1080; bottom 1480×232 x220 y800, salon x48 y40 365×90, ESC x1678 y40 194×46; optional active preview x220 y724 764×62 only exact current native model/selection. Inter dark 30% #D6293E functional accent; no raster scene. Sample values from prior fixture only, historical balance labelled, fresh current wallet separate. Actual cash offer/preview proof, no unsupported color/card/test-drive/donation, unknown read-only recovery, independent acknowledgement and pending lock, never auto retry or repurchase. Original Figma/historical references untouched. B4 private CEF verified in isolated [Chrome fixture run 51827616540](https://github.com/eduardovich1909/server/actions/runs/51827616540), 64 screenshots / four resolutions; designer and coordinator compared with approved exact Figma, no blocking visual differences. No actual GTA acceptance, native gate remains closed.

## LS Customs: утверждён A2 (25.12, 23:22)

[Final 8 editable states](https://www.figma.com/design/rFddkoAwIqg4NzLrUAIfNS?node-id=4-2), contract 4:342. Selection 4:3 and confirm 4:41, no parts 4:83, preview pending 4:126, purchase/install pending 4:169, unknown 4:212, changed price 4:255, unavailable 4:298. Compact left navigation, four engine levels/five tech tabs below, right confirmation, native car scene open; approved layout preserved, B excluded. Current Node tuning domain not verified/implemented; future exact compatibility/current preview/revision/price/receipt, stale fresh consent, unknown read-only, no auto retry or fake success. No actual price/part/model/installation or CEF.

## Гараж: утверждённые уведомления A (25.12 22:20)

[Final A-only 9 states](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=14-314), contract 14:763. Inline 14:315 delivery unavailable, 14:370 route unavailable, shared 14:425/470/517/562/607/659/711. Owner selected A under vehicle, B excluded. Exact original six categories/photo card retained; unknown neutral, only actual matching authorized image, no invented routes/delivery/unsupported ownership. Native confirm + fresh snapshot before closing phone; errors leave open, no auto retry.

## Автосалон: новые концепты по просьбе владельца (25.12 22:27–23:01)

Existing [approved original](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=3-8) and confirm 3:36/active native preview 9:34, 16 states, private CEF kept unchanged. [Majestic official changelog](https://wiki.majestic-rp.ru/ru/changelogs/sborka-3.10678.4827) 16.09.2025 two visually checked native car/compact left menu screenshots; [guide](https://wiki.majestic-rp.ru/ru/posts/avtosalon) 23.09.2026 text. Owner requested new original concept; earlier 2:8/41/84/115 and samples 4:13/50 revised by request. [A2](https://www.figma.com/design/soAgv5LqbEOx4kAnAraddA?node-id=5-16) compact left 380×678, confirm 5:81; [B2](https://www.figma.com/design/soAgv5LqbEOx4kAnAraddA?node-id=5-48) bottom 620×166 selection/right 420×454 details, confirm 5:99. Native scene free, no decorative stripe, Inter red/graphite. Clearly example Blista/Premium Deluxe/$100/$1000 from prior fixture, unknown actual specs/color; no actual card/test-drive/donation or fake model image. Only confirmed native active preview controls and real server purchase; awaiting owner choice.

## LS Customs: доработанные концепты (25.12 22:59)

Reference [Majestic tuning wiki](https://wiki.majestic-rp.ru/ru/posts/tyuning-salon) 24.08.2026 textual category→preview→price→confirm, current LSC image unavailable; historical RedAge/MariaDB audit only design context not current Node implementation. [A2](https://www.figma.com/design/rFddkoAwIqg4NzLrUAIfNS?node-id=3-3) slim left navigation and 5 tech tabs/4 stock levels, right confirm 3:78; [B2](https://www.figma.com/design/rFddkoAwIqg4NzLrUAIfNS?node-id=3-41) horizontal categories/compact lower confirm 3:120. No actual model, part, price, installation or verified native tuning; concept only, central scene reserved for GTA, Inter/red/graphite. Owner requested revisions, no final choice. Preserve old source, supported parts only when actual policy exists.

## Референсы Majestic RP (решение владельца 25.12 21:15)

Перед каждым существенным новым интерфейсом дизайнер ищет публичные, относящиеся к конкретной задаче референсы Majestic RP. Дата, источник, визуально проверенный факт либо текстовое описание отдельно; не выдавать старые/недоступные кадры за актуальную компоновку. Сравнить иерархию, фокус, UX, читаемость и прозрачность; создать оригинальные 2–3 editable Figma варианта с токенами REGAL, показать референсы и варианты владельцу, дождаться явного выбора. Не копировать бренд/ассеты/точную композицию, не менять утверждённые исходники без указания.

Первичный аудит 25.12: [ATM wiki](https://wiki.majestic-rp.ru/ru/posts/bankomat) 24.08.2026 (комиссия до подтверждения, текст; CDN кадры недоступны), [bank wiki](https://wiki.majestic-rp.ru/ru/posts/bank-2) 16.11.2026 (каналы, текст; фото вывески не UI), [phone wiki](https://wiki.majestic-rp.ru/ru/posts/telefon) 08.09.2026 (lock/apps и AutoPlus, текст; CDN кадры недоступны), [официальный старый АЗС ролик](https://www.youtube.com/watch?v=SlLg9QWZbSc) 01.08.2019 metadata only, [публичный неофициальный инвентарь/HUD](https://ibb.co/S4KNzfFS) имя кадра 15.02.2026: визуально подтверждены тёмные прозрачные группы, тонкая сетка, tooltip и HUD по краям. Не переносить чужую графику.

## «Гараж» телефона, дополнительные состояния (25.12 21:36)

[11 editable frames](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=13-314), A inline 13:315/427 vs B bottom card 13:370/482, shared 13:539/584/631/676/721/773/825. [Исходный Garage](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=35-846) 35:920/958/996/1034/1072 intact, original photos and six tab icons preserved. Reference: [Majestic transport wiki](https://wiki.majestic-rp.ru/ru/posts/transport-3) 19.09.2026 text and phone wiki; [third-party gameplay guide](https://liroro.ru/gaydi-igro/arenda-avto-gta-5-rp/) Jan 2025 upload path, actual screenshots show categories, thumbnail/name/ownership, native route. Original presentation only, no asset copying. Actual current private ownership personal only; unknown not empty, neutral missing image, no invented routes/delivery/other categories. Fresh owned snapshot and proven native result before success/close; unknown never auto retry. Owner choice pending, no CEF.

## АЗС A: аудит готовности 25.12 22:00

Existing 13 approved states (32:27) verified against PR123/typed receipt and current session. Actual profile fields only, allowlisted station/manufacturer logos, neutral fallback; gauge from actual ml/capacity, no removed labels, gray unknown. Availability ≠ eligibility ≠ canQuote; only matching stored type/version and exact quote, never legacy or unsupported control. Exact step/bounds/full, whole-dollar amount only, no rounding; requote after edit/expiry/stale. One-shot pending; receipt historical, current volume/balance only from fresh snapshot. Unknown recovery exact token+selected scope, null not failure, no automatic retry. Electro unconfigured, no ml or kWh actual semantics; planned caption is fixture, runtime unavailable until verified. Goods disabled until implemented. Actual native stop/engine/dimension hooks, operator geometry/prices/model/asset config, focus lifecycle and game acceptance pending. Fresh Majestic references [RUTUBE 14.02.2026](https://rutube.ru/video/0f78b1d76b4c4775a6ac159e3a27ad52/) metadata/description only, [winter task guide](https://gta-wiki.ru/services/battlepass2026_zima/) scenic station art not UI; official transport wiki describes appropriate fuel, not current pump visual. No fresh verified Majestic pump screen, retain owner-approved A unchanged.

## Fleeca Bank: подтверждение операций, варианты на согласовании (25.12, 21:06)

[Десять editable screens](https://www.figma.com/design/tQ2if3HUK9Zi07tQ0WaIfR). A 1:2 two columns, B 1:53 single receipt-like confirmation; shared deposit 1:99/withdrawal 1:145/recipient check 1:191/unavailable 1:230/pending 1:266/refused 1:302/unknown 1:338/unopened ATM 1:374. 1920×1080 panel x212 y132 1496×816, #101814 95% scoped BANK v2 source, Fleeca green/white/Inter and source vectors. Amounts/recipient are concept fixtures only, unknown balance/fee/limits dashes, ATM never opens account. Exact canonical account/static ID resolution, no fake QR, no unsupported action enabled, unknown read-only recovery never automatic retry. Original Figma untouched. Sent to Kirill, await explicit selection; no CEF before trusted actual contracts.

## Телефон: утверждённые «Сообщения», вариант A (25.12, 19:25)

[9 editable states](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=5-314), contract 5:672. 410×864 shell, 390×844 inner x12/y12, Inter, source iOS glass. List 5:317 blue unread dot, dialogue 5:384 inline exact read-only recovery, pending 5:427, empty list 5:466, loading 5:501, refresh error 5:536, empty compose 5:573, valid draft 5:605, empty dialogue 5:637. Owner expressly picked A, B excluded; originals preserved. Blue dot only authoritative unread count, persisted own green bubble only; pending/unknown neutral, no fake delivery/read flag, no resend. Trusted whole-page presentation acknowledgement must reach current server scope; gap retains unread. No unsupported calls/SIM/numbers, attachments/voice or CEF yet.

## Телефон: «Контакты», утверждён B (25.12, 20:05)

[Editable A/B and shared states](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=10-314). A separate confirmation add 10:768/remove 10:849; B bottom card add 10:1230/remove 10:1334. Original Contacts 35:769 and approved Messages A preserved. Local filter of existing owner-scoped book only; trusted exact issued identity required to add, no manual UUID, public player directory or fictitious number. CAS stale/unknown refresh read-only, no automatic retry, list result not historical receipt. Owner explicitly selected B bottom card at 20:05; A excluded. [Final B-only editable handoff](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=11-314), contract 11:903. 12 reviewed exact copies: B add 11:576/remove 11:634/stale 11:699/unknown 11:759/pending 11:819/unavailable 11:861; shared empty 11:315/loading 11:364/read error 11:404/local search 11:446/no results 11:492/no trusted target 11:534. Bottom card x12 y420 366×383 r28 on 390×844 screen, 65% dim. No CEF yet.

## АЗС: утверждённый вариант A (25.12, 18:52)

[Начальный экран](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=30-519), [встроенное раскрытие снизу](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=30-610), 1920×1080, closed 1224×716 x348 y182, expanded 1224×916 x348 y82, Inter/#101114 30%, large 460px arc, branded logo centered and actual zero/max endpoints. No extra current/free label beneath, vehicle info directly under Esc, station identity top left, no header «Заправка», five price/availability cards with dots only (ARIA/tooltip, no visible legend), four original goods below. Owner explicitly selected A; B not selected, originals preserved. [13 state handoff](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=32-27) includes checking/quote loading/error/expiry/insufficient money or capacity/pending/unknown exact recovery/committed receipt/full/unavailable/Electro unsupported/amount mode; previewed to owner, same grid. Show only supported actions, never automatic retry after uncertain outcome, receipt confirmed only by persisted proof then separate fresh actual read, unknown gauge gray not zero; typed price/stock/model logos only from authorized actual profile. Prior LTD editable source is a concept, reconstructed logo collection not verified official runtime assets. No fabricated assets, tariffs, or actual station coordinates. No CEF yet.

Asset audit (19:00): [LTD editable reference](https://www.figma.com/design/jpUkR8EwKBsPCV4L02Yr4Z?node-id=25-6), [concept component](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=18-28). Prior gas station logo collection is labeled reconstruction, not confirmed official or calibrated. No verified discrete manufacturer badges found; garage thumbnails and reference screenshots are not badge sources. Require a verified exact model→manufacturer key→authorized asset mapping and stationId→display number/name/logo allowlist, no inference from model text or location, no network fallback; unknown neutral slot.

## АЗС: уточнения владельца 25.12 17:26–18:03

Цена рядом с видом топлива, крупная полукруглая шкала с нулём слева и фактической ёмкостью бака справа; логотип марки текущего авто в центре, сведения об авто справа сверху, АЗС слева, без заголовка «Заправка». Индикатор наличия зелёный/красный кружок и читаемый статус; неизвестные данные не выдавать за факты. Пять видов топлива по центру, оригинальные четыре товара внизу; меню объёма/суммы открывается только при выборе. [Начальный экран](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=26-89), [раскрытие A](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=26-218) и [B](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=26-382) — последнее уточнение отправлено владельцу для выбора. No approval or CEF. Do not equate capacity, free tank headroom and exact payable amount; no fabricated electric units or tariff. Brand assets only from verified source.

## АЗС: варианты на согласовании

Owner-approved scope from earlier [source updated with slider and original four item images](https://www.figma.com/design/jpUkR8EwKBsPCV4L02Yr4Z?node-id=25-2). Owner on 25.12 дополнительно указал пять видов Regular, Plus, Premium, Diesel, Electro и иконки наличия, название/порядковый номер/логотип АЗС, сведения об автомобиле и рекомендованном топливе/логотип производителя. [Расширенный A](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=18-79) и [расширенный B](https://www.figma.com/design/Q9e1foHY01xXgkJvOjWgDh?node-id=18-197) на отдельной странице, варианты отправлены владельцу без финального выбора; A2 only baseline. Four original goods image atlas/crops verified in concept, car logo is neutral placeholder pending actual authorized asset. Each new design presents 2–3 editable alternatives for explicit owner selection before CEF. No fake live prices/availability/logo/model, Electro ≠ litres, no unsupported purchase. Exact liquidity contract: remaining headroom is not necessarily maximum payable, refresh quote on quantity/time changes, unknown payment only scoped receipt, no silent rounding. Existing broader goods/slider and source assets preserved.

## Телефон: проверенный ранее утверждённый источник

Owner's phone design in [file](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=35-118), lock 35:71, contacts 35:769, messages 35:699, dialogue 35:742, compose 51:232. Read-only designer audit verified editable 410×864 shell / 390×844 screen, Inter black apps, scoped original glass gradients and avatar styling; do not replace with generic red layout. Original frames unchanged. Missing empty/loading/unavailable/unknown/sent states and unread/outgoing controls need truthful data/approved new variants, no fake delivery, attachments or calls. UI not implemented.

## HUD: подтверждённые наличные

[Редактируемая Figma](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=23-6): отдельная страница, 4 состояния. 154×52/270×52, Inter 12/20, графит 30%, тонкий контур, без банковской карты. Внизу map-context выше резервированной зоны радара, после адреса и времени; скрытие возвращает геометрию. [Сравнение с CEF](docs/design/comparisons/cash-hud/README.md). Флаг false, реальные safe-zone и GTA ожидают проверки.

## Автосалон: активное превью

[Состояние Figma 9:34](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=9-34) добавлено к исходным 15 состояниям, без изменения композиции. Нижняя центральная панель 308×116 (806,919 на 1920×1080), Inter, прежние графит/контур/радиус; две группы с кнопками 58×58 и подписями «ПОВОРОТ», «МАСШТАБ». Только native-active, скрывается при остальных состояниях; пределы масштаба disabled, клавиатурный фокус виден. [Сравнение с браузером](docs/design/comparisons/showroom/README.md#активное-превью). Никаких fake моделей/фонов/характеристик.

## Автосалон: общая подсказка E

В существующей контекстной HUD-карточке «Автосалон / Открыть автосалон» только при свежей подтверждённой доступности и отсутствии более приоритетного взаимодействия. Компоновка и токены прежние; четыре разрешения Chromium, проверены границы/длина текста и приоритет гаража/спавна. Figma showroom и его CEF без изменений.


## Автосалон: актуальный cash-only Figma

[Редактируемый Figma](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=0-1), A (2:10) и B (2:38); A выбран после Vision: модель/переключение внизу слева, наличные справа, свободна центральная сцена. Inter; #D6293E; панели #101114 на 30%, тонкий контур и радиус 8–9, без градиентов, декора или сплошного затемнения. Точный [offer 3:8](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=3-8), [confirm 3:36](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=3-36), [receipt 3:270](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=3-270), [recover 3:408](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=3-408). На схеме нет утверждения о реальной машине, географии или ценах. Runtime скрыт без native bind и не включает схематичный фон, подписи макета, тестовые данные или bitmap. Предыдущий showroom prototype остаётся архивом неподключённой визуальной работы; его неподтверждённые характеристики, краски и детали не перенесены в новый CEF. [Браузерное сравнение](docs/design/comparisons/showroom/README.md).

## Инвентарь: восстановление потерянного ответа

При пассивной сверке той же сетки сохраняется подтверждённое изображение, но временно блокируются действия/маршрут, не рисуется оптимистичный перенос. Ошибка сбрасывает недостоверный снимок; успешное чтение с новой ревизией восстанавливает обычный интерфейс. Компоновка Figma 2:138 прежняя.

## REGAL DELIVERY: ревизии защищённых посылок

Карточка 2:138 сохраняет утверждённую компоновку. Если очередной авторитетный снимок больше не содержит её ID, карточка закрывается, сетка возвращается, фокус переходит к прежней ячейке. Данные и ревизия только из существующего инвентарного read.

## REGAL CONSTRUCTION: рабочий HUD и E

Figma [2:67/2:84/2:101/2:121](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=2-67): задачи справа 336×134, чек 336×180, подсказка E ниже, прогресс 404×82. Родной мир, Inter #D6293E, реальные этапы, количество из DB; общая HUD identity сохраняется. [Сравнение браузерных кадров](docs/design/comparisons/construction-hud/README.md).


## REGAL CONSTRUCTION: прораб и отчёт

Утверждённые Figma [2:41/3:2/2:132](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=2-41): 564×466/474, Inter, #D6293E и прозрачный мир. Вместо условного стажёр/100 XP — реальный накопленный XP, порог ещё не определён. [Сравнение браузерных кадров](docs/design/comparisons/construction-office/README.md).


Актуальное направление: **Premium Cinematic Game UI**. Спецификация и визуальные критерии: [CINEMATIC_UI.md](docs/CINEMATIC_UI.md). Редизайн начинается с ателье и игрового HUD; серверные контракты и существующие игровые данные сохраняются. Состояние новых экранов и игровые проверки ведутся отдельно. [Полноразмерные QA-снимки и сравнение](docs/visual-qa/README.md).

Игровые время и погода читаются у GTA, отображаются компактной строкой над адресом у радара. Белые табличные цифры, контурный SVG, короткая подпись. Неизвестный показатель скрывается независимо от других. [Подробности HUD](docs/CINEMATIC_HUD.md).

Не показывать микрофон до появления и приёмки голосовой системы Regal. Наличие штатного API движка ещё не означает, что игроки слышат друг друга.

## Процесс от концепта до приёмки

1. **Проектирование.** Определи игровую задачу, действия, состояния, данные и ракурс. До CEF собери весь экран 16:9 в Figma: композицию игрового кадра, редактируемые компоненты, сетку, типографику, состояние фокуса и читаемость. Для сцены используй разрешённый игровой кадр без интерфейса или явно обозначенную схему; допустима генерация оригинальных отдельных визуальных ассетов, не подменяющих нативный мир. Для каждого существенного нового дизайна сделай 2–3 варианта, различающихся размещением и иерархией, а не только цветом. Открой их через Vision, самостоятельно выбери сильнейший вариант, запиши причины и визуальные доказательства. Независимые механики продолжай.
2. **CEF.** Воссоздай выбранную композицию, пропорции, шрифт, цвета и иконки в отдельных интерактивных компонентах HTML/CSS/SVG. Мир, автомобили, персонажи и камера в рабочем интерфейсе нативные, данные из игры. Не показывай неподключённые покупки и тест-драйвы. Исключи шапки и подвалы сайтов, карточки внутри карточек, лишние рамки, декоративные технические строки и ненужный английский. Тестовые данные и сцены допустимы только в явно отмеченном стенде, отдельно от игрового компонента.
3. **Сравнение.** Сними полный кадр Playwright в совпадающем состоянии и аспекте. Открой исходный макет и браузерный кадр через Vision; зафиксируй отличия композиции, оптических размеров, контраста, текста, иконок, фокуса и читаемости. Исправь конкретные замечания и пересними. Проверь дневной и ночной фон, мышь/клавиатуру и размерный ряд. Приёмку нативной сцены и игровых данных в GTA отмечай отдельно.
4. **Архив по системе.** Исходные концепты и краткое обоснование выбора — `docs/design/concepts/<system>/`. Полноэкранный скриншот реализации — `docs/design/implemented/<system>/`. Наблюдения, исправления, повторная проверка — `docs/design/comparisons/<system>/`. Подпиши версию, разрешение, состояние экрана и источник фона. Старые материалы не перемещай; не сохраняй персональные или неразрешённые данные.

## Создание персонажа

Трёхшаговый поток «данные → образ → место входа» вместо декоративной «регистрационной палаты». В оформлении внешности середину кадра занимает живая GTA-модель, реальные настройки остаются по краям. Для старого персонажа вход остаётся коротким. Надписи на русском, без бесполезных статусов и искусственных портретов. [Поток создания](docs/CHARACTER_ENTRY.md).

## Рабочие интерфейсы до редизайна

Карточки выбора места входа встроены в реестр персонажей и используют обычные радиокнопки (Tab и стрелки), текст мест приходит с сервера. HUD использует фирменный верхний правый угол; это пассивный слой вне модального фокуса. Экраны регистрации, внешности и инвентаря используют те же токены, локальный Inter и контролы; контент читает подтверждённое состояние.

## Исторические токены оставшихся экранов

| Токен CSS | Значение | Назначение |
|---|---|---|
| --regal-canvas | transparent | Фон документа CEF, мир не закрывается без причины |
| --regal-panel | rgba(12, 14, 18, .30) | Пассивные HUD-панели, только при читаемом фоне |
| --regal-surface | #151820 | Меню, формы, инвентарь |
| --regal-surface-raised | #1E2230 | Диалоги, выпадающие списки, активные карточки |
| --regal-text | #F5F7FA | Основной текст и иконки |
| --regal-text-muted | #A9B2C2 | Вторичный текст |
| --regal-border | #384254 | Границы; активное состояние выделяется отдельно |
| --regal-accent | #D6293E | Заливка основного действия; текст #F5F7FA |
| --regal-accent-text | #FF6678 | Красный текст/иконки на тёмных поверхностях |
| --regal-success | #55DA91 | Деньги и подтверждённое действие |
| --regal-warning | #F0C75E | Внимание, голод и солнце |
| --regal-info | #6CB9FF | Информация, жажда, дальний свет |
| --regal-focus | #F5F7FA | Контрастное кольцо клавиатурного фокуса |

- Локально поставляемый Inter с кириллицей, системный fallback; обычные веса 400/500/600/700, цифры HUD и сумм табличные. Шкала 12/14/16/20/24/32 px; основной текст от 14 px при 720p. Строки не сокращают важное число или подпись действия.
- Отступы 4/8/12/16/24/32 px; радиусы 6/10/14 px. SVG-иконки в единой сетке 24 px, простой контур и одинаковый визуальный вес; без эмодзи вместо системных иконок.
- Переходы 150 мс для нажатия, 200 мс для открытия, не более 300 мс для перехода. Только transform/opacity по умолчанию; без постоянных эффектов. Учитывать prefers-reduced-motion. Blur не обязателен: при дорогом рендере заменить непрозрачной поверхностью.
- Проверять контраст текста не менее 4,5:1 на реальной подложке; для HUD проверить светлое небо, ночь, дождь. Для ошибок и статусов недостаточно цвета: добавь форму, иконку или подпись. Слой декоративных элементов не перехватывает мышь и не выделяется; в полях ввода текст выделяется.

## Библиотека компонентов

- Кнопка: основная / вторичная / опасная; default, hover, pressed, focus, disabled, busy. Недоступное действие объясняется подсказкой; опасное подтверждается.
- Поля и выпадающие меню: подпись, значение, подсказка, ошибка, переход по Tab; Enter отправляет только валидную форму. Переключатель показывает фактическое состояние после подтверждения.
- Диалог: только один владелец фокуса, ESC закрывает верхний безопасный слой, после закрытия фокус возвращается. Запросы в процессе не показывают фиктивный успех.
- Карточки, подсказки, контекстное меню, индикаторы прогресса и уведомления используют те же токены. Для списков обязательны состояния «загрузка / пусто / ошибка / есть данные». HUD отдельно от интерактивных оболочек и их слоёв.
- На экранах создания/выбора персонажа показать имя и реальный статус, активировать «Начать игру» только после выбора валидного персонажа. На HUD оставить контекстные подсказки и статусы без лишних заголовков. Чат и миникарта не перекрываются панелями.

## Адаптивность и приёмка

Матрица: 1280×720, 1366×768, 1920×1080, 2560×1440, 3440×1440, 3840×2160. HUD привязан к безопасной зоне с базовым полем 16 px; ширина больших панелей ограничена, контент прокручивается внутри панели. Не масштабировать весь экран одной пропорцией: ultrawide не растягивает диалоги, на 720p сначала убираются второстепенные блоки, не основные кнопки. Проверить ввод с клавиатуры, возврат фокуса, ESC, разрешение 720p и ultrawide в GTA. Сравнить FPS/время кадра со скрытым и открытым CEF на одинаковой сцене, не принимать неподтверждённые цели производительности за результаты.

## Первый экран в dev/character-creation

Регистрационная палата Regal: полупрозрачная тёмная композиция, стилизованная карта района, Inter и красный акцент. Два реальных слота, следующий слот обозначен как недоступный без интерактивного обещания покупки. Форма запрашивает имя и фамилию; валидирует состояние, возвращает фокус и не подтверждает результат до ответа сервера. Для нового модуля визуальной приёмкой в GTA остаются реальный CEF, игровая камера, ESC и восстановление ввода после спавна. Редактор внешности и 3D-превью — следующие задачи, не готовые функции.

## Вход и регистрация

Для экрана до появления персонажа выбран полноэкранный фон с видом на город и формой слева. Центральная форма перекрывала бы силуэт машины, а прозрачная панель оставляла бы видимой игровую сцену. Вход и регистрация используют одно положение логотипа и одинаковые поля. Фон локальный, без сетевых запросов. Превью Chromium с имитацией готовности CEF и тестовыми данными — [вход](docs/qa/entry/login1920.png) и [регистрация](docs/qa/entry/register1920.png).


- Жажда: контурная голубая капля и короткая шкала над игровым временем и адресом. Нативное здоровье и броня не меняются. Без подтверждённого сервером значения слой скрыт; 0% не равно отсутствию данных. «Выпить» появляется только для реально доступной воды. Сетка и фокус инвентаря сохраняются при пассивном обновлении.

## Личный транспорт: гараж

Выбран [макет A](docs/design/concepts/garage/README.md): список машин слева и одно действие справа; центр полностью прозрачный под мир GTA. Строки показывают только подтверждённое владение и состояние «Не выдан» / «Выдан» (не утверждение о положении на парковке). Кнопки выдачи и возврата, G у закрытой серверной площадки и Esc. Не показывать действие при неизвестном состоянии. [Визуальная проверка](docs/design/comparisons/garage/README.md).

## Работа курьера: пассивный HUD

[Вариант A из Figma](docs/design/concepts/courier/README.md): компактная правая панель, свободная центральная сцена, значок E только у подтверждённой доступной точки. Пассивный HUD не захватывает фокус; отсутствие данных скрывает панель, устаревшая цель снимается после тайм-аута. Вознаграждение приходит из серверного контракта, а подтверждение выплаты из квитанции. [Браузерное сравнение с Figma](docs/design/comparisons/courier/README.md) выполнено на четырёх разрешениях и светлом/тёмном фоне; нативная приёмка отдельно.

## REGAL DELIVERY: эталон владельца

[Все 10 экранов Figma](docs/design/concepts/delivery-owner/README.md) — обязательный локальный эталон профессии. Лайм #E7FF39 только для доставки, Inter и графит. Первый новый экран F3 из узла 2:112 сравнен в [Playwright](docs/design/comparisons/delivery-jobs/README.md); фон мира и карта маршрута GTA нативные, декоративная схема помечена; вместо условной метки сделана кнопка открытия нативной карты GTA, встроенная интерактивная карта ждёт проверенной геопривязки. [Диспетчер и отчёт 2:2 / 2:87](docs/design/comparisons/delivery-office/README.md): точный портрет, композиция, реальные суммы, доступна только пешая смена, визуальная проверка на четырёх разрешениях. [Склад и одиночный HUD 2:29 / 1:56 / 1:79](docs/design/comparisons/delivery-warehouse/README.md): реальные предложения, отдельный лаймовый пассивный HUD, нет фиктивных цен/партий; native GTA route.

[Карточка защищённой посылки 2:138](docs/design/comparisons/delivery-parcel/README.md): 524×444, лаймовый маршрут, только подтверждённый заказ, локальный ESC возвращает в сетку.

[Квитанция и восстановление 2:66/2:78](docs/design/comparisons/delivery-receipt/README.md): точные панели, реальные ID/XP/время, одна посылка, клавиатурная E в пассивном HUD, без фиктивной партии или процента уровня.

Передача 1:79: в существующем HUD подтверждённый этап «Передача посылки…», E скрыт до ответа сервера. Выплата не рисуется до атомарной квитанции; нативная анимация не является браузерным скриншотом.

Автошкола — [отдельный Figma 1:2/1:27](https://www.figma.com/design/J7BerBQZjHampFTevjDPyd?node-id=1-2), расширение сетки F3 2:112 без изменения файла владельца. Школа использует глобальный красный #D6293E; лайм только REGAL DELIVERY. В нативном мире физические NPC/маршруты, CEF — реальные категории и действия.

- REGAL DELIVERY пакетный экран: [Figma 1:6 и браузерное сравнение](docs/design/comparisons/delivery-batch/README.md). Реальные данные/выбор 3–5 адресов; правый блок сохраняет геометрию, но открывает нативную карту GTA до разрешённой геопривязки, не рисует неподтверждённые метки.

### REGAL DELIVERY: интерактивная карта F3 / 1:6
До подтверждения разрешённой геопривязанной карты показываем только честную интерактивную XY-схему на месте картообласти из Figma (офис, школы, адреса, игрок, масштаб, зум/drag). Акцент выбранной точки #E7FF39, остальные белые, игрок синяя точка, понятная подпись «Схема по координатам». Нативная карта остаётся доступной для реальных дорог и GPS. [Сравнение в Chromium](docs/design/comparisons/delivery-embedded-map/README.md). Не выдавать схему или декоративный Figma-фон за финальную карту Los Santos.

- Опциональная локальная дорожная подложка F3/1:6: прежняя компоновка и
  управляющие элементы из Figma, реальные метки поверх проверенного растра
  с видимой атрибуцией; при недоступности или вне его охвата — прежняя
  честная координатная схема. [Контракт и проверка](docs/design/comparisons/delivery-road-layer/README.md).
  Тестовый растр — синтетическая сетка, не визуал GTA; нового дизайна
  или импорта сторонней карты не требуется.

### REGAL CONSTRUCTION
Владелец 23.12 принял [восемь экранов Figma](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=0-1)
и простой соло-цикл. Inter, графит, глобальный красный #D6293E,
правый HUD и E, без бригад/сложных окон. Серый фон макета — нативный
мир при реализации, не импортировать. Фигурирующие $150/10 XP
условны. Игровую логику отделяем от CEF: владелец согласовал
сначала механики, единый редизайн систем позже.

## REGAL CONSTRUCTION: F3

Принятый Figma [2:9](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=2-9): отдельная красная карточка в общем каталоге; прозрачный игровой мир, без декоративной карты. [Сравнение браузерного кадра](docs/design/comparisons/construction-f3/README.md).
