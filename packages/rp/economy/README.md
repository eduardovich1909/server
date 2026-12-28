# Наличные персонажа: закрытый денежный журнал

`cash.js` — внутренняя основа игровой экономики REGAL RP. Это только игровые доллары без реальной стоимости. Банк, карта, RB, обмен, реальные платежи и начальная сумма не заданы.

- Миграция 47 вызывается явно через `prepareCash`, создаёт отдельные таблицы балансов и операций, не меняет существующие персонажи и не выполняется при запуске. У подтверждённого пустого персонажа баланс 0; не принадлежащий аккаунту персонаж не раскрывает даже размер баланса.
- `readCash` возвращает целое неотрицательное количество как десятичную строку. Диапазон 0..9007199254740991, операции только целыми долларами; точность и диапазон обеспечиваются в JS и SQL. Отрицательный итог, переполнение, дробная сумма или невалидный ввод отклоняются.
- `applyCash` и `applyInTransaction` принимают идентификаторы владельца и выбранного персонажа, знаковую сумму `delta`, серверный источник `source` и глобально уникальный серверный ключ операции. Клиенту нельзя давать прямой доступ к этим операциям.
- Сначала блокируется строка персонажа, затем сверяется ключ журнала, доступный остаток и лимиты. Журнал и баланс записываются атомарно. Точный повтор возвращает историческую квитанцию без повторного списания/начисления, чужой или изменённый ключ — конфликт без раскрытия квитанции. `balanceAfter` в повторной квитанции не является текущим балансом: для него использовать `readCash`.
- Неуспешная операция без средств не списывает ничего и не фиксируется как успешная; после получения денег новую попытку допускает бизнес-правило вызывающей системы.
- `applyInTransaction` работает с общей открытой транзакцией: например, затем вызвать `recordInTransaction` транспорта. Если следующий этап не удался, вызывающая система должна откатить всю транзакцию. Для атомарной покупки необходим отдельный доверенный контракт между ценой, денежной квитанцией и автомобилем; в этой версии такой покупки нет.
- Проверки охватывают PGlite и настоящую PostgreSQL: гонка повторного начисления, два списания с одного остатка, конфликт глобального ключа, отсутствие частичной операции и повторное подключение. Запуск настоящей PostgreSQL только на новой одноразовой loopback-базе `regal_test` через `REGAL_DISPOSABLE_CASH_PG_URL`.

Не подключены игровые выплаты, покупки, HUD наличных, банк, наличные переводы и любые изменения живого сервера. Следом: серверная цена и атомарная покупка автомобиля; цену не брать с CEF.

## Закрытый снимок для HUD

При явном `REGAL_CASH_HUD_ENABLED=1` и private authenticated regal_test (не QA) событие `regal:cash:request(requestId)` принимает ровно один ID формата [a-zA-Z0-9_.:-]{1,64}. Ответ `regal:cash:result(requestId,json)`: `{"kind":"balance","amount":"0"}` либо `{"kind":"unavailable"}`. Ноль только по подтверждённому чтению существующей записи персонажа; нет суммы при unknown. Не эхо owner/character и не принимать их от клиента. Shared lazy prepare существующей migration 47; max 4 concurrent, один pending на player/character, 5s cooldown, drop stale/overload/disconnected/≥8s. Stable selectedIdentity reference привязана к серверной сессии. Никаких cash writes, new ledger или CEF. Release flag false. Server selected state включает cashHud:true только если адаптер реально установлен; native sample ≥6s при ready/active HUD, TTL 12s, timeout 8s и до 3 последовательных сбоев с backoff. В CEF только безопасное поле cash контекста, отображается в строке наличных; неизвестность очищает строку, no bank/card.

## Fleeca: внутренний счет и перемещение наличных

`fleeca.js` explicit prepareFleeca migration 59 after existing cash 47; game dollars only, no real payments. One account per character, distinct from static character ID. `regal_bank_counter` is transactional singleton initialized to 0; new openings lock selected character, then the short counter row, allocate previous+1, and create zero-balance account. First committed number 1, next 2 etc; competing same key, repeat, refusal/rollback do not consume a number. No account number randomness, reassignment, auto-create or existing data change. Future account transfer/deletion not supported.

- `readAccount(c,{owner,characterId})`: null if denied/invalid; `{kind:'unopened'}` only for confirmed owned character with no account; `{kind:'account',accountNumber,balance}` on true SQL record. Numbers/amounts exact decimal text.
- `openInTransaction(t,{owner,characterId,branchId,operationKey})` (and internal `openAccount` wrapper) only trusted server provisioning, no gameplay boot/remotes. `bank:open:` key, explicit branch ID (not a coordinate or proof of position). Exact replay returns original accountNumber, new key for existing own account returns exists, wrong key/branch scope conflict, no changed balance. **Not a public free account opening.** A future NPC-only adapter must enforce selected identity, schedule, actual position, current verified card fee and initial cash payment in the SAME transaction through this helper. ATM/phone must never open accounts; no free account, card or tariff is enabled here.
- `moveCash(c,{owner,characterId,operationKey,kind,amount})`, trusted internal `bank:cash:` key and kind deposit/withdraw only. Whole positive canonical dollars ≤9007199254740991. Lock character → account → existing cash ledger; amount and both resulting balances bounded. One opposite cash journal entry + linked bank receipt + balance update in a single transaction. No generic arbitrary credit/debit. Historical replay identical regardless of later balance, mismatched key/kind/amount/owner/character conflicts, insufficient/overflow/unopened/denied no mutation, orphan cash record cannot credit bank. Any later failure rolls all writes back. Actual access, fees/limits and live-session guards must precede activation; no CEF event, no unauthorized tariff/rounding, transfer or payment to phone yet.
- Tests: PGlite rollback/no data or key reuse; real PostgreSQL in isolated CI fixture (opening race/committed number, conflicting global key, deposit/withdraw race, persistence). No funds or user data touched on live server.

Bank visual references for future implementation: existing BANK v2 [main 21:36](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=21-36), [initial opening 21:295](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=21-295), [card tariffs 21:131](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=21-131), [deposits 21:478](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=21-478), [ATM 1:2](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=1-2). Reuse original approved frames (don't edit them), Inter black/white/green scoped to Fleeca, transparent game behind panels. Phone app shown only after account, not remote account creation; bank/ATM/mobile views must be authoritative. Branch 09–22, break 13–14; ATM 24h; actual NPC/ATM points and game time still to verify. Transfer by account number/static character ID as in bank prompt; phone identity/association requires existing phone system. Conflicting tariff versions/limits, first fee, monthly period and deposit timing still require reconciliation against latest confirmed owner requirements before gameplay activation. No speculative first/monthly charge, interest or bank cashback.


## Fleeca: внутренние переводы

`prepareTransfers(c)` явно вызывает 59 после 47 и migration 60, no boot or implicit data creation. `resolveRecipient(c,claim,{kind:'account'|'character',value})`: only authenticated owned opened sender with exact canonical positive lookup; returns ready + recipient accountNumber, static characterId and current name, never recipient owner/balance, no listing, phone or self, works offline. Invalid/unavailable distinct internally. Caller must bind chosen account/character to a server quotation and rate-limit lookup before exposing gameplay.

`transfer(c,{owner,characterId,operationKey,recipientCharacterId,recipientAccountNumber,amount,fee})`: trusted exact quote, whole positive game USD amount, explicit nonnegative fee (zero only explicitly quoted), total <= maximum. No defaults or fee policy here. Lock both characters by numeric ID (not text sort), then both account rows in same order; confirm sender ownership and recipient identity, claim unique `bank:transfer:` receipt with both account-character FKs, debit amount+fee and add exact amount to recipient in one transaction. Explicit fee is retained in history, not credited to another wallet. No cash, generic credit or user-data change. Insufficient/overflow/unavailable/denied/conflict no mutation. Receipt includes name at settlement, amount, fee, debited and historical sender bankAfter (not current balance); no recipient after exposed. Exact replay returns original receipt; changed recipient/amount/fee/sender conflict. Failure during either update rolls back all writes. In CI independent true PostgreSQL connections cover opposite transfers, same/disjoint key, spending and cash withdrawal race, replay/reconnect and total-balance conservation minus quoted fees. Local PGlite tests verify bounds, rollback and identity. NPC/ATM/phone access, rate and fee/limit checks, quote expiry, current session, initial/monthly card charges and native acceptance are prerequisites before any public integration. No tariff is assigned by this migration.


## Fleeca: платное открытие и первая карта

Explicit `prepareCardOpening(c)` migration 61 after 60, 59, 47. `createOpeningPolicy({version,fees:{standard,premium,luxury}})` accepts only explicit valid version + three positive canonical whole USD amounts, defensive frozen copy, returns null on missing/invalid; `quoteOpening(policy,tariff)` trusted policy only. The semantic version must change when operator terms change. **No production prices/defaults**, no fee policy is automatically loaded from the historical conflicting terms. This is initial cash fee only, not a monthly charge, period, limits or actual active-card access.

`openWithCard(c,policy,{owner,characterId,operationKey,branchId,policyVersion,tariff,initialFee})` requires exact current trusted quote for new opening; character lock, exact historical replay checked first against linked existing account and matching `bank:open` cash journal even if operator version changes. New key for owned existing account does not charge; legacy unlinked receipt conflicts. Existing `openInTransaction` allocates next sequential number, shared cash journal debits first fee with same opening key, and `regal_bank_card_openings` durable receipt is inserted in the same transaction. Insufficient/conflict or later failure rolls back debit, account and transactional counter; no gap, no arbitrary credit. Prior orphan cash record cannot authorize paid opening. Account balance starts zero. `readInitialCard` returns minimal owner-scoped issuance (number/tariff/version/initialFee) or null; no current billing status. Receipt on replay returns historical cashAfter, not a current cash snapshot. Date recorded by database only for audit; no assumed game/calendar billing month. PGlite and independent disposable true PostgreSQL opening/key, spending, rollback and reconnect suites. Branch NPC-only access, actual schedule/coordinates, current session quote/consent, confirmed tariff policy, service charging/blocks and native acceptance remain prerequisites. No CEF, remote, live/boot or flag changes.

## Fleeca: закрытая версия условий и окна расчётных периодов

Миграция 62 `prepareCardBilling(c)` явно после 61; существующая платная выдача не создаёт автоматически период и не запускает обслуживание. `createBillingPolicy({version,timeBasis,fees:{standard,premium,luxury}})` требует подтверждённые вызывающей серверной системой версию, идентификатор шкалы времени (единица и начало отсчёта определяются вызывающей системой) и три положительные целые суммы. Нет тарифов по умолчанию, привязки к issued_at, UTC, игровым часам или длительности месяца. Политика immutable; подделанный объект не принимается.

`quoteBillingPeriod(policy,tariff,{periodId,startTick,endTick})` — чистая котировка, не списание, все границы обязательны; канонические неотрицательные целые строки до signed bigint max, start < end. `recordCardPeriod(c,policy,{owner,characterId,...quote,observedTick})` принимает точную котировку только из доверенного сервера; для нового периода observedTick находится в полуоткрытом окне [start,end) и сохраняется для аудита; повтор его не меняет. Character → account lock; только связанная платная выдача 61 с открытием и кассовой квитанцией, тариф самой карты. Версия фиксирует все три суммы и шкалу для всех карт; попытка изменить любое условие под той же версией отклоняется. ID периода уникален в рамках карты; новый ID требует start >= previous end и той же шкалы. Разрывы допустимы только как явный неизвестный интервал, не означают бесплатного доступа/погашения; смена шкалы требует отдельного договора. Повтор точного исторического периода возвращает его прежнюю котировку (даже после изменения текущей политики или выхода из окна), изменённый ID/условия не создают дубликат; никакие деньги не затрагиваются. Ошибка записи откатывает и новую версию политики.

`readCardBillingState` owner scoped: null без подтверждённой платной выдачи/при отказе, `{kind:'unconfigured',accountNumber}` без периодов, `kind:'quoted'` с последним сохранённым окном и serviceFee. Это **не** активность или оплата; даже истекшее окно остаётся исторической котировкой, не текущим статусом доступа. Нет таймера, автоматического начисления, списания bank/cash, блокировки/разблокировки, карточных прав, boot, flags, CEF или remotes. Источники точного ежемесячного платежа и правил просрочки/смены условий ещё нужны; следующая операция должна отдельно связывать подтверждённую оплату с уникальным периодом атомарно без повторов и без выдуманного источника средств.

Проверки: `node --test test/fleeca-billing.test.cjs` PGlite; отдельный opt-in `test/fleeca-billing-postgres.test.cjs` через `REGAL_DISPOSABLE_FLEECABILLING_PG_URL` только на новой одноразовой loopback-базе regal_test. Гонки подготовки, повторов/пересечения окон, конфликтов версии на двух картах; повторное подключение и отсутствие изменений кошельков. Реальные тарифы, таймер, нативная GTA-приёмка и живые данные не используются.

## Fleeca: закрытый профиль доступа отделений и ATM

`fleeca-access.js` — read-only проверка местоположения и подтверждённого расписания; не пользовательский API, не запуск NPC/ATM и не банковская авторизация. `normalizeFleecaLocations(raw)` принимает явный массив 2–64 точек с хотя бы одним `branch` и одним `atm`: `{id,kind,point:{x,y,z,dimension},radius}`. ID уникальны, координаты конечны (технический предел ±100000), измерение явное целое >=0, 3D радиус >0 и <=100 м. Сферы одного измерения (включая разные виды и касание границ) не пересекаются. Никаких реальных координат, радиусов или точек по умолчанию; валидный технический профиль не подтверждает наличие объекта/коллизий в GTA.

`createFleecaAccess({locations,getSelectedIdentity,readGameTime,readBranchNpc})` требует доверенные синхронные серверные observers. `getSelectedIdentity(player)` — живой stable reference выбранной авторизованной личности из character session; не новый объект с теми же полями. Из реального server player читаются health>0, отсутствие машины и текущая 3D position/dimension через общий interactionOrigin. `readGameTime()` должен возвращать явные проверенные игровые целые `{hour,minute}` (0–23, 0–59), не UTC/локальные системные часы. Никакого таймера или автоматического источника. Отделение открыто [09:00,13:00) и [14:00,22:00); перерыв [13:00,14:00). ATM доступен в любые валидные игровые часы. Для отделения `readBranchNpc(siteId)` обязан проверить, что реальный NPC присутствует, и вернуть `{entity,position,dimension}` с живой стабильной ссылкой на entity и фактической позицией, или null; NPC и игрок должны лежать в сфере отделения и расстояние игрок–NPC <= radius в одном измерении. Нельзя подменять NPC координатой из конфига или принимать нативный handle от клиента.

`available(player)` возвращает null при неизвестной/невалидной личности, времени или позиции; иначе immutable минимальный снимок `{siteId,kind,status,operations}`, status: available, closed, break либо unavailable (нет актуального NPC). При закрытии/неизвестном NPC список операций пуст. `bind(player,siteId,operation)` проверяет выбранную точку и даёт внутренний immutable `{terms,current()}` только для доступной операции: branch — `open-card` или `account-access`, ATM — только `account-access`. terms содержит подтверждённого owner/characterId, siteId, kind, operation; чужой объект/идентификаторы, неподходящая точка, невалидный контекст и неизвестная операция не принимаются. `open-card` — исключительно gate будущего платного открытия через 61, не открытие; `account-access` — исключительно доступ к месту, не доказательство счёта, карточных прав/платежа, разрешение перевода или списания. Нет вызовов денежных функций или SQL.

`current()` повторно читает контекст, проверяет exact identity reference и поля, site, действующее время и ту же entity NPC; при наблюдаемом расхождении capability окончательно отзывается, как и при новом успешном bind или `invalidate(player)` (обязан вызываться будущим адаптером при смерти, disconnect, смене личности, телепорте и смене native lifecycle, даже между выборками). Проверка не доказывает непрерывное присутствие между вызовами. Будущий transaction adapter обязан перепроверять current вокруг await и внутри atomic paid operation; capability никогда не сериализуется/не отдаётся CEF или клиенту. Готовы только технические проверки узкого места и часы; далее проверенные координаты/NPC/ATM native lifecycle, источник game clock, сессионная котировка и atomic paid opening с повторными guard checks, действующая карточная политика/права. Никаких новых миграций, remote, boot, feature flag, CEF, native QA или активации.

Проверки: `node --test test/fleeca-access.test.cjs` — границы часов, невалидные профили/снапшоты, 3D radius/dimension, отсутствие/смена NPC, смена selection generation, отзыв context и отказ открытия через ATM; только native doubles.

## Fleeca: закрытая котировка и атомарное платное открытие

`fleeca-opening-quotes.js` объединяет проверку реального branch из `createFleecaAccess` и уже подготовленный домен 61. `createOpeningQuotes({...accessConfig,db,getPolicy})`: доверенный серверный `getPolicy()` возвращает актуальный immutable объект `createOpeningPolicy`, stable reference на весь срок котировки (при замене требуется новая котировка). Нет реальных цен по умолчанию, координат, текущих часов, миграции или boot. `issue(player,siteId,tariff)` принимает только точку и название тарифа, требует branch/open-card и актуальную политику, выдаёт server-generated случайный `bank:open:<32 hex>` и точную version/initialFee/tariff/branchId. Котировка ещё не доказывает отсутствие счёта и ничего не списывает. Один текущий intent на игрока, новая котировка или invalidate отзывает предыдущую; lifecycle invalidation и доверенный server game time те же, что выше. Без клиента/CEF.

`pay(player,operationKey)` — one-shot по точной живой котировке, без входных суммы, владельца, статуса, цены или тарифа; другой игрок/ATM, подмена ключа, смена политики/контекста отклоняются. Максимум 4 pending, один на игрока/персонажа; повтор claimed не вызывает второй debit. `openWithCardAt` использует прежний `openWithCard` и проверяет current до и после каждого SQL включая вложенный cash ledger, перед выходом callback транзакции, после COMMIT. Отзыв внутри транзакции бросает sentinel для полного rollback (счёт, счётчик, дебет, issuing receipt); отзыв при/после COMMIT, потерянный ответ или exception на стороне адаптера возвращает unknown, не ложный успех. Повторное открытие не списывает деньги за существующий счёт.

`recover(player,operationKey)` — exact read-only historical receipt через `readCardOpeningReceipt` с owner+character+key в SQL, только точная linked paid issuance; stable selected identity до/после чтения, нет раскрытия чужому персонажу, неизвестность не означает отсутствия платежа. Работает при повторном подключении с сохранённым точным серверным ключом без новой котировки/позиции и не делает никаких writes. Исторический cashAfter не текущий баланс. Future adapter обязан хранить ключ для reconciliation и не выдавать клиенту эти internal capabilities, реализовать consent/rate limits/native lifecycle; нет готового публичного открытия, monthly fee/blocked/card policy всё ещё не подтверждены. Native GTA-приёмка и фактический профиль не выполнялись.

PGlite `test/fleeca-opening-quotes.test.cjs` покрывает scoped one-shot, invalidation, rollback после записи card и unknown после commit с recovery. Существующий disposable PG `test/fleeca-card-postgres.test.cjs`, `REGAL_DISPOSABLE_FLEECACARD_PG_URL`, расширен реальным SQL rollback/commit boundary, exact recovery и проверкой отсутствия повторного debit/пропуска номера. Без новой migration/CI fixture.

## Fleeca: закрытая проверка доступности движения наличных

`fleeca-cash-access.js` — read-only fallback вместо оплаты/депозита/снятия. Месячный платёж, его источник, действующая карточная блокировка, комиссии и лимиты cash movement не подтверждены; даже durable quoted period из 62 не доказывает оплату/активность. Прежний `moveCash` из 59 остаётся исключительно внутренней атомарной проводкой, не публичной операцией: он умеет менять только одинаковую сумму cash ↔ bank и не может корректно списать неподтверждённую комиссию. Нельзя предполагать нулевую комиссию или открывать счёт в ATM. Поэтому здесь нет котировки цены, operation key, one-shot settlement или новых денежных вызовов до подтверждения условий.

`createCashMoveAvailability({...accessConfig,db})` использует только подготовленное соединение 61, actual `createFleecaAccess` gate account-access и выбранную native identity. `inspect(player,siteId)` — единственный read-only вызов; требует действующий branch/ATM, часы, позицию/dimension и NPC при branch, повторно проверяет current до/после одного owner-scoped SQL snapshot. Максимум 4 pending, один на player/character. `invalidate(player)` отзывает текущую привязку при lifecycle. `readCashMoveAccount` различает неизвестного/чужого (null), unopened (нет счёта), unissued (счёт без подтверждённой paid card issuance), card_access_unverified (accountNumber, tariff только при owner-scoped связке account, issuance и exact initial fee cash ledger). Даже счёт с записью периода 62 остаётся card_access_unverified. Успешный внутренний результат включает siteId, вид точки и immutable пустой operations; нет суммы наличных/баланса, цен, автоматической блокировки или фиктивного успеха. Неактуальная личность/позиция/точка, отсутствие SQL-записи или отозванная привязка дают denied, ошибка чтения unavailable, конкурирующий read busy. Никакой мутации/создания счёта/карты. Native/boot/CEF/gameplay не подключены.

Следом подтвердить правила оплаты/блокировки карты и источник, cash deposit/withdraw комиссии/лимиты/округления. Затем отдельно реализовать durable current card access, trusted exact quote (не бесплатный default), one-shot server key и guarded atomic settlement/recovery, с совместимой cash/bank проводкой. Тесты `test/fleeca-cash-access.test.cjs` (PGlite с native doubles: branch/ATM, отсутствующая/legacy/issued/quoted card, orphan cash proof, wrong scope, lost context, no writes). Existing disposable PG `test/fleeca-card-postgres.test.cjs`, `REGAL_DISPOSABLE_FLEECACARD_PG_URL`, расширен проверкой read-only snapshot; миграций/новой CI fixture нет.

## Fleeca: независимая закрытая оценка комиссии и бесплатного объёма перевода

`fleeca-transfer-policy.js` — чистый внутренний расчёт **estimate**, не авторизация перевода или доказательство карточного доступа; без SQL, migration, счётчиков usage и списания. Фактические тарифы Standard/Premium/Luxury, расчётный период, состав учитываемых переводов, доля комиссии, округление и cap ещё требуют подтверждения владельцем. Нет ни одного default значения. Прежний `transfer` из 60 остаётся закрытой проводкой с явно предоставленной fee, не вызывается этим слоем.

`createTransferPolicy({version,timeBasis,usageScope,usageBasis:'principal',tariffs:{standard,premium,luxury}})` принимает доверенную явную версию/идентификатор шкалы времени/идентификатор состава учитываемых операций. Только явно выбранный в контракте principal (целая сумма перевода без fee; иных схем этот слой не поддерживает), не утверждение реального правила. Для каждой карты обязателен самостоятельный полный набор `{freeQuota,feeNumerator,feeDenominator,feeCap,capBasis:'per-transfer',rounding,crossing}`. Все суммы/отношение — канонические строки целых 0..9007199254740991; только freeQuota допускает 0, numerator/denominator/cap положительные. Ratio — явная дробь (например, fixture 3/10), не неявный процент; per-transfer cap должен быть явно выбран (не предположенный monthly cap). Rounding явно floor/ceil/half-up; crossing явно excess-only (комиссия только на превышение) или whole-transfer (если сумма пересекает свободный остаток, база — вся сумма). Эти варианты — поддерживаемая техника, ни один не принят автоматически как условия игры. Неизвестная/неподдерживаемая схема отклоняется. Политика defensively copied + frozen, произвольный сырой объект не принимается. Вызывающая система обязана выдать новую semantic version при изменении любого условия; этот pure слой не является durable registry версий.

`createTransferUsage(policy,{policyVersion,timeBasis,usageScope,accountNumber,tariff,periodId,startTick,endTick,observedTick,usedAmount})` требует trusted server measurement для exact account/version/tariff/scope/time basis в явном полуоткрытом окне [start,end); canonical signed bigint nonnegative ticks/aggregate usedAmount, positive account number. Никакого календаря, автоматического reset, UTC или game clock, и никаких client payload как authority. Политика и usage bound к exact validated in-memory object; такая валидация не превращает supplied usage в подтверждённый журнал. Сервер должен отдельно получить committed usage для установленного owner/card/window/состава операций и защищать от гонок при settlement; до подтверждения правил здесь не читаются никакие DB операции. Ранее quoted billing period 62 не является оплаченной картой или авторитетным источником transfer usage.

`quoteTransferFee(policy,usage,amount,quotedTick)`: positive canonical amount, exact same policy ref, observedTick <= quotedTick < endTick. Remaining = max(0, quota-used), after=max(0, remaining-amount) по явно выбранной principal-схеме; превышение либо whole-transfer согласно crossing. BigInt exact base*numerator/denominator с выбранным rounding, потом min(fee, per-transfer cap). Полный debit = principal+fee <= денежного MAX, иначе null. В рамках явной quota или floor результат может быть 0, но это только оценка из переданных условий, не бесплатная транзакция. Результат immutable `kind:'estimate',settlementAllowed:false` + bound window/scope/account/tariff/version, usedAmount/observed/quoted ticks, amount/quotaRemainingBefore/After/feeBase/fee/debited. Ни reservation quota, ни revalidation свежести между операциями, ни фактический decrement, ни operation key/receipt; estimated remainder не actual state. Не связывать с payment API до отдельной подтверждённой политики текущего card access, ledger usage semantics и атомарной защиты quota/fee и повторов. No boot, flags, CEF, remote, DB или native/активация.

Проверки: `node --test test/fleeca-transfer-policy.test.cjs` — обязательная явная версия/схема, defensive copy, чужая/невалидная usage/window, exact quota boundary и crossing, три rounding, cap и BigInt границы, overflow и no-settlement estimate. Все числа исключительно test fixtures; новый PG fixture не нужен (нет хранения).

## Fleeca: частичный журнал фактически проведённого transfer usage (future-only)

`prepareTransferUsage(c)` явно применяет migration 77 после 60. Нет backfill: существующий `recorded_at` базы не даёт соответствия подтверждённой шкале/оконному времени, а старые переводы не имеют scope/version. Новые таблицы периодов и marks, один mark на exact operation_key, FK на исходную передачу + sender account и точное окно; сумма не копируется из входных данных — читается из committed transfer receipt. SQL integrity исключает mark чужого sender/окна или исчезновение исходной квитанции. Нет отдельного API записи mark из исторического receipt.

В существующей закрытой `transfer(c,input[,tracking])` optional третий параметр только для будущего доверенного caller: `{policyVersion,timeBasis,usageScope,usageBasis:'principal',periodId,startTick,endTick,observedTick}`. Требуется явное canonical signed-bigint окно [start,end), observed в окне, версия, time basis и scope; не источник часов и не доказательство оплаты карты. Это **метаданные**, не денежная политика/разрешение. `input` и все прежние проверки, включая explicit fee, остаются прежними; estimate из transfer-policy не является authority, здесь нет расчёта/применения новых комиссий или режима бесплатного перевода. Старый вызов без tracking неизменён и не создаёт usage. Ни одного производственного caller с tracking не подключено.

Внутри исходной транзакции после character/account locks проверяются неизменность окна/version, та же шкала в рамках account/scope, отсутствие пересечения/обратного хода, неубывающий observedTick в текущем окне; новый период start >= previous end, ID не переиспользуется. Scope явный, один mark на операцию независимо от scope. Только после **нового** выигранного globally unique receipt и successful balance writes сохраняются период и mark в той же транзакции; ошибка откатывает receipt, баланс обеих сторон и usage вместе. Точный replay с tracking возвращает прежнюю квитанцию только при точном mark/окне/observedTick; changed/legacy replay — usage_conflict без нового mark/debit. Исторический replay без tracking по-прежнему read-only (не меняет usage). Неуспешная операция не создаёт период, не списывает и не метит usage. Изменение/пересечение условий отклоняется до проводки.

`readTrackedTransferUsage(c,{owner,characterId},tracking)` — owner-scoped join, агрегирует exact receipt principal (не fee) и count по точному существующему account/scope/version/period/window; строки decimal SQL sum/count без JS округления. Возвращает `coverage:'partial',trackedPrincipal,trackedCount,usageBasis:'principal',accountNumber,...window` либо null если нет подтверждённых marks/owner/точного окна. Это сумма всех отмеченных committed receipts в окне, **не as-of observedTick**, не полный usage, не свободный остаток. Для чтения observedTick не требуется и не используется как cut-off. Отсутствие marks не возвращает нулевой usage. Старые и новые untracked операции могут существовать, поэтому даже период с marks никогда не объявляется complete, не конвертируется автоматически в `createTransferUsage` и не используется для списания/расчёта активной комиссии. Необходимы отдельные подтверждённые правила current card access, scope/reset/window/time basis, обязательная полная coverage всех релевантных переводов с атомарной проверкой quota+fee и recovery. До этого нет boot, CEF, remote, feature flag, native или фактической активации.

Tests `test/fleeca-transfer-usage.test.cjs` (PGlite: no backfill old receipt, scoped aggregate partial, exact replay, conflicting/backdated window, rollback/insufficient); existing true disposable PG `test/fleeca-transfer-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECATRANSFER_PG_URL` extended concurrent prepare, duplicate mark, overlap race, independent connection read and exact balance. No production data/clock/fee or live migration.

## Fleeca: проверяемое будущее покрытие с явным enrollment

`prepareManagedTransferUsage(c)` — явная migration 80 после 77, никаких enrollment/backfill автоматически. `enrollManagedTransferUsage(c,{owner,characterId},tracking)` — закрытый будущий контракт, не активация карты/тарифа; окно и metadata как у 77, explicit observedTick == startTick (не доказательство настоящего игрового времени). Character → account lock; только существующий принадлежащий счёт, one managed enrollment per account в этой версии. Уже существующий partial period никогда не переводится в managed; новое окно/ID должно пройти прежнюю проверку nonoverlap/timeBasis для scope. Под блокировкой записываются exact committed lifetime sender receipt count и principal sum как **baseline**, не прошлый quota usage; создаётся пустое managed окно и enrollment атомарно. Точный replay не переустанавливает baseline. Необработанные старые квитанции не удаляются и не маркируются.

При active enrollment любой новый исходящий transfer по существующей закрытой проводке 60/77 обязан иметь exact tracking того же окна, scope/version/time basis, canonical observedTick в окне не раньше предыдущего. Без tracking usage_required; другой context usage_conflict; проверка до receipt/balance writes. Исторический replay остаётся read-only, даже без tracking, и не добавляет usage. Старый путь без tracking работает для unenrolled accounts и после явного закрытия. Нет автоматической expiry от неизвестного clock: по исчерпании окна новые операции fail closed до explicit close. DB BEFORE INSERT lock sender account сериализует enrollment и receipts, DEFERRABLE constraint trigger в конце транзакции требует соответствующий atomic mark для любой новой исходящей квитанции active account (даже legacy insert без guard). При ошибке mark/constraint откатывается вся денежная транзакция. Managed window/enrollment/marks/receipts immutable; закрытые managed marks нельзя создавать задним числом; обычные приложения не получают прямой SQL API. Привилегированные DB administration и сторонние таблицы/системы вне этого proof.

`readManagedTransferUsage(c,claim,window)` — single owner-scoped DB snapshot exact lifetime transfer count/principal minus immutable baseline must equal joined managed committed receipt count/principal; mismatch/unknown/wrong scope returns null. Only result `coverage:'managed-since-enrollment',clockVerified:false,settlementAllowed:false,status:'active'|'closed'` + account/window/baseline/tracked values. Zero before first tracked transfer is only provable **future baseline** in this managed contract, never historical zero. Existing readTrackedTransferUsage still returns partial (or null), no upgrade of legacy marks. This proves new recorded outgoing receipts after serialized enrollment, not whole real/game month or committed activity in any other system; time observer/fee policy/card rights still unsupported. Never pass this directly as settlement authorization or automatically turn it into createTransferUsage.

`closeManagedTransferUsage(c,claim,tracking)` requires exact context and explicit observedTick == endTick (trusted caller, not clock evidence), same locks, same coverage proof, immutable closing count/principal; exact replay, no new money. After closing, new regular untracked receipts permitted; read of closed managed window uses fixed closing aggregate, no later backfill. Further managed enrollment on same account deliberately unavailable in this slice (no invented renewal/reset). No default clock/tariff/payment/commission, current card access, automatic enrollment/closure, native/boot/CEF/remotes or live activation. Следом verified actual time observer and card/fee policy, durable renewal/coverage for all relevant transfer paths and atomic quote/recovery only under confirmed terms.

Tests `test/fleeca-managed-usage.test.cjs` PGlite: exact baseline vs legacy, existing partial window rejection, tracked-only future, direct SQL bypass blocked, immutable window/enrollment, rollback/no gap, close and legacy continuation. Existing disposable real PG `test/fleeca-transfer-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECATRANSFER_PG_URL` extended concurrent prepare, enrollment/legacy transfer race, duplicate, deferred constraint and independent close/read. No CI changes.

## Fleeca: закрытое явное renewal managed transfer usage

`prepareRenewableManagedTransferUsage(c)` — additive migration 83 после 80, сохраняет прежние enrollment как roots (predecessor null), не пересчитывает baseline/closed proof или marks. Вместо одного периода на account — составная identity account/scope/period, единственный root, единственный successor каждого predecessor и не более одного active enrollment. FK exact predecessor и SQL insert guard требуют тот же scope/timeBasis, exact closed predecessor, adjacent explicit window (next.startTick == previous.endTick), actual lifetime receipt baseline под sender account lock, prerequisite closed delta совпадает с committed marks; новый период не поглощает прежние marks. Прежние deferred mark constraint и immutable enrollment/period/receipts сохраняются, predecessor immutable.

`renewManagedTransferUsage(c,{owner,characterId},previous,next)` — отдельный закрытый будущий вызов. Previous exact window metadata без обязательного observedTick; next explicit canonical id/version/same scope/principal basis/timeBasis, новый periodId, contiguous start и end > start, observedTick == startTick. Это только предоставленная доверенным caller логическая шкала, не доказательство настоящего времени. Character → account lock; exact prior closed proof проверяется повторно, predecessor должен быть latest, новое окно не существовать как partial/managed/overlap. Lifetime count/sum берутся из **actual committed receipts** на момент renewal, в том числе любые явные старые untracked операции между close и renewal; они baseline, не new usage или доказательство полного времени. Период и linked enrollment записываются в одной транзакции; SQL error откатывает оба. Точный retry возвращает replayed только для той же predecessor/next immutable identity с проверяемым proof (даже после будущих renewal), changed parent/version/window — conflict, не новый baseline. Нельзя под видом renewal переиспользовать старый ID, менять scope/basis или backdate/skip window. Явный root enrollment по-прежнему отдельный, exact historical replay root сохранён.

`readManagedTransferUsage` и `closeManagedTransferUsage` теперь выбирают **точный** period, а не latest account enrollment; старый closed result сохраняется неизменным после новых операций и renewal, close exact retry не закрывает новый период. Пока новый latest enrollment active, любой исходящий transfer требует matching atomic mark; старые исторические retries read-only, нельзя добавлять поздние marks в закрытые окна. После явного close legacy path снова доступен до следующего renewal; нет автоматической смены периода/часов. Все read результаты остаются `coverage:'managed-since-enrollment',clockVerified:false,settlementAllowed:false`, даже при contiguous labels; не историческое zero, не полный календарный quota и не authority для перевода. No billing/card rights/default prices/debit by policy, production caller, boot/CEF/native/activation.

Проверки `test/fleeca-managed-renewal.test.cjs` (PGlite: миграция существующего enrollment, exact old closed proof, новые actual baseline, retry после дальнейшего renewal, wrong metadata/partial rejection, rollback, direct unmarked guard). Existing disposable PG `test/fleeca-transfer-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECATRANSFER_PG_URL` расширен конкурентной подготовкой/renewal, exact retry конфликтом, old proof и новым tracked-only окном, duplicate and closure. Следом verified actual clock and owner-approved current card/fee/quota rules, full source coverage and atomic quote/recovery; здесь charge не подключён.

## Fleeca: закрытая nonredeemable оценка current card evidence

`fleeca-card-entitlement.js` — частный read-only контракт оценки, не авторизация операций. Проверенный initial cash debit из 61 подтверждает только paid issuance; оплаченного renewal receipt или подтверждённого источника ежемесячной оплаты/длительности/срока карты в текущем домене нет. Запись quoted period 62 не является платёжной квитанцией. Поэтому новых paid/blocked/active записей, synthetic renewal, automatic billing, migration или debit нет.

`createCardEntitlementPolicy({version,timeBasis,evidenceSource,initialCoverage:'explicit-window',renewalCoverage:'unsupported'})` требует все явные значения, immutable defensive policy reference; нет default clock/длительности/источника. Это поддерживаемая closed схема оценки только initial evidence, не утверждённые бизнес-условия. `createInitialCardEvidence(policy,{owner,characterId,policyVersion,timeBasis,evidenceSource,source:'paid-initial',accountNumber,operationKey,tariff,openingPolicyVersion,initialFee,windowId,startTick,endTick})` принимает только доверенный declared initial window [start,end), exact identity/account/canonical paid opening key/version/tariff/positive whole initial fee, ticks canonical nonnegative signed bigint strings. Источник и policy version обязаны совпасть; arbitrary raw object, quote-only и paid-renewal отклоняются. Evidence immutable, bound к exact policy reference; валидная форма не доказывает полномочия реального источника или настоящую продолжительность. Trusted caller обязан отдельно подтвердить источник. Нельзя использовать issued_at для вычисления start/end или связывать их с 62/77/83 без подтверждения условий.

`createCardAccessAssessment({db,getSelectedIdentity,getPolicy,readEvidence,readClock})` требует заранее подготовленную БД 62 и trusted synchronous observers из серверного lifecycle; `inspect(player)` не принимает identity, evidence, tariff, суммы или ticks из клиента. `getSelectedIdentity(player)` — actual stable selected identity reference, `getPolicy()` — current immutable policy, `readEvidence(player,identity)` — exact stable validated initial evidence от доверенного источника, `readClock()` — явные `{timeBasis,tick}`, не runtime UTC/день/игровой месяц. Нет реального clock provider здесь. Max four pending, один на player/character; `invalidate(player)` отзывается при lifecycle (будущий caller). Сверяются exact references и scope до/после каждого SQL, неубывающий tick внутри чтения. Это наблюдения, не гарантия непрерывности между вызовами. Unknown/mismatched/foreign evidence -> unverified, stale context -> denied, SQL failure unavailable; никакого чужого receipt.

Два read-only scope-bound запроса: existing `readCardOpeningReceipt` подтверждает exact key + owner/character и account/tariff/opening version/initialFee через linked account/issuance/cash ledger, затем `readCardBillingState` только сообщает quoted или unconfigured для того же account; не используется как renewal proof. Результат immutable `code:'assessed',paidInitialVerified:true,renewalPaidVerified:false,currentCardAccess:'unverified',active:false,clockVerified:false,settlementAllowed:false,operations:[]` + account/tariff/declared window policy/source/bounds/observed tick, inside/outside и billingQuoteStatus. Даже inside и quoted **не** дают разрешение на операцию; outside не означает существующую бизнес-блокировку. Нет returned cash balance/fee quote/mutation/payment method/redeemable guard. Не интегрируется с cash movement/transfer или CEF. Для actual current card access необходимо separately подтвердить owner terms, источник/atomic paid renewal, действительную verified time policy и границы, правила blocking/activation/смены тарифа, затем bind authoritative receipt+eligibility к guarded financial transaction. No boot/native/feature flags/live activation.

Tests `test/fleeca-card-entitlement.test.cjs` PGlite: explicit immutable policy/evidence, exact initial receipt, scope and half-open window, quote never authorizes, absent/mismatched renewal/payment/clock, stale session/provider and invalidation, no wallet changes. Existing disposable PG `test/fleeca-billing-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECABILLING_PG_URL` extended checked issuance/billing quote after reconnect, foreign/stale access and no debit. No new migration or CI fixture.

## Fleeca: guarded cash ledger и точная recovery (internal only)

`moveCashAt(c,{owner,characterId,accountNumber,operationKey,kind,amount},current)` — закрытый low-level wrapper существующей атомарной проводки 59/47 на уже подготовленной БД. Exact expected accountNumber (canonical signed-bigint positive) сверяется с заблокированным счётом выбранного owner/character перед replay/writes. Остальные условия прежние (`bank:cash:` key, deposit/withdraw, positive canonical whole principal <= денежного MAX); старый `moveCash` остаётся прежним trusted internal путем. Это техника равного движения principal cash ↔ bank, входное поле fee отклоняется (не игнорируется), **не** подтверждение бесплатности/тарифа, месячной оплаты, действующей карты, доступа к отделению/ATM, лимита или разрешение на операцию. Никакого нового денежного правила, default fee, публичного/production caller.

`current()` — обязательный trusted synchronous guard, только exact boolean true допускает продолжение; caller обязан привязать к выбранной native identity, реальному branch/ATM account-access и **фактически подтверждённому текущему card rights/fee/limit/quote/consent**. Нельзя использовать `fleeca-cash-access` или `fleeca-card-entitlement` assessments как разрешение, они остаются unverified. Не подменять guard константой true в production. Проверяется перед транзакцией, до/после каждого SQL включая вложенный cash journal, перед завершением callback и после COMMIT. Потеря доступа/throw observer внутри transaction — sentinel rollback обоих journal/balance writes, denied. Потеря доступа при/после COMMIT или другой неизвестный exception — unknown, не ложное отсутствие операции или успех. Exact historical replay с живым guard возвращает прежний receipt, не второй debit. Не создаёт ни счёт, ни карту.

`readCashMoveReceipt(c,input)` — exact owner+character+account+key+kind+amount scoped SQL join bank account/receipt и linked cash counterpart (exact source/delta). Исторические bankAfter/cashAfter, не текущие балансы. Null при invalid/missing/mismatch, включая orphan cash journal; нет поиска/списка или repair. `readCashMoveReceiptAt(c,input,current)` дополнительно сверяет trusted selected identity guard до/после чтения; settled только exact receipt, denied если guard потерян до SQL, unknown при stale после SQL/ошибке/отсутствии. Recovery не требует старой локации/карточного права, но должна принадлежать **текущему** авторизованному selected owner/character и сохранённому точному server intent; никаких writes или повторного платежа. В будущем one-shot server quote обязан сохранять exact intent/key для recovery, проверять fee/limits/expiry и реальную текущую активность карты, не активировать cash-move по неподтверждённым условиям. No new migration/boot/CEF/remotes/flags/real server/native.

Tests `test/fleeca-cash-guard.test.cjs` PGlite: exact account/amount/key, deposit/withdraw, scoped historical replay, guard loss after nested cash/bank receipt/final update and callback, rollback/exception after actual commit/unknown, stale recovery, orphan cash record. Existing disposable true PG `test/fleeca-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECA_PG_URL` extended rollback/commit uncertainty and independent recovery/duplicate withdrawal; no new CI fixture.

## Fleeca: закрытый read snapshot счёта и реальных квитанций

`fleeca-bank-read.js` — owner-scoped private read adapter для будущих branch/ATM. Требует already prepared 61 (47/59/60), настоящие trusted `createFleecaAccess` observers, выбранную native identity, actual position/dimension, часы и NPC для branch. `createBankReadSession({...accessConfig,db})`: `open(player,siteId)` не принимает owner/character/account/price/time/offset от клиента; exact current account-access gate до/после SQL и после await. `invalidate(player)` обязателен при native lifecycle/selection/close, как в access. Не доказывает непрерывное присутствие между вызовами. Max 4 pending, один на player/character; pending — только read in flight, не денежная операция. Unknown при потере текущего контекста во время чтения; unavailable — SQL exception; denied при отказе scope/site/token; invalid — невалидный вызов.

Один SQL snapshot подтверждает owner/character, account, точную linked paid issuance 61 (совпадающий cash debit) и реальные current bank/cash balances decimal strings. `unopened` (нет счёта), `unissued` (нет paid proof) — без балансa/истории; `ready` — только private owned read, account содержит number/tariff/bankBalance/cashBalance и **cardAccess:'unverified',settlementAllowed:false**. Во всех доступных состояниях `operations:[]`, нет права deposit/withdraw/transfer/issue, не снимает запрет из cash-access/entitlement. Нет default/guessed fee/limits/access, открытие ATM запрещено прежним контрактом. Read balance 0 только из подтверждённой строки/отсутствия cash balance у реального owned персонажа, не UI fixture.

History только actual committed bank cash movement с exact linked cash journal source/delta (orphan исключён), outgoing/incoming transfer receipts 60; opening fee — отдельная cash issuance, не bank movement, не добавляется; нет synthetic monthly fees/pending/failed/delivery. Для каждого receipt kind, exact amount, bankAfter (историческое, не текущий баланс), UTC DB recordedAt (audit timestamp с microseconds, не игровые часы), counterparty account и recorded recipient name (outgoing only, incoming name отсутствует); incoming fee не раскрывает sender charge, cash fee отсутствует (null, **не** assumed zero). Для outgoing fee только сохранённая explicit fee. Raw receiptKey только для private internal contract, не authority/клиентский идентификатор. Источник balance и history — один SQL snapshot.

≤25 rows/page; по каждой из трёх веток берётся ≤26 кандидатов, merge stable DESC (DB recorded_at, global key ASCII C collation), limit 26; cursor actual last returned receipt time+key, never offset. `page(player,nextToken)` — opaque server-generated single-use token, bound exact player/site/identity and last observed cursor, no raw client key/date; no reuse/foreign token, fresh snapshot on each page (новые более старые committed entries могут появиться между запросами; это не frozen historical snapshot, выдаётся стабильная descending keyset без повторов). New open replaces previous; lost context/read error invalidates paging. Никаких SQL writes, CEF/remotes/boot/flags/native/activation. Будущий adapter обязан держать raw ledger key internal, согласовать owner UX и actual card access/fee/limit policy перед интерактивными действиями.

Tests `test/fleeca-bank-read.test.cjs` PGlite: actual paid/legacy/unopened, both directions/cash receipts+orphan exclusion, balance, tie timestamp microsecond, opaque bounded page/no foreign/replay, branch/ATM gate, concurrent/stale/unknown/unavailable. Existing disposable real PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended actual cross-ledger history and pagination after reconnect. No new migration/CI fixture.

## Fleeca: private native host и взаимоисключающий lifecycle

`fleeca-native-host.js` — явно создаваемый `createNativeFleecaHost(mp,config)`, нет boot/public remotes/CEF. Обязательное `nativeReadAccepted:true` только после actual GTA validation (тесты используют doubles), prepared DB, explicit locations, `getSelectedIdentity(player)` actual stable selected identity, `getAccessLease(player)` stable unique trusted interaction/focus lease `{identity,siteId}` и `canUseFleeca(player,lease,identity)===true` из owning system. Host проверяет actual server player `mp.players.at(player.id)===player` + `exists(player)`, alive/on-foot for access. `getBranchNpc(siteId)` — configured actual native ped registry; `mp.peds.at(id)===entity` + `exists(entity)`, actual position/dimension, не конфиг как fake NPC. Explicit `readGameTime()` и `getPolicy()` (validated opening policy, no defaults). Outer existing access bind + inner existing bank/opening modules recheck actual site/time/NPC/identity/lease, including await/transaction. Fails closed absent evidence, old leases revoked permanently; geometry/pool membership alone is not native acceptance.

`openBank(player,siteId)`, `pageBank(player,nextToken)` — private existing read account/history; `issueOpening(player,siteId,tariff)` — exact existing branch-only opening quote. Mode switching under same current lease invalidates old cursors/quotes, no simultaneous bank+opening. `payOpening(player,operationKey)` requires exact outstanding quote and trusted `getOpeningConsent(player,quote,lease,identity)` stable opaque proof with exact operationKey (verified real consent source, not client key/default boolean). Same consent reference and current native context checked through existing transaction guard; replacement rolls back, unknown after COMMIT not failure. Recovery `recoverOpening(player,operationKey)` exact original receipt by actual current selected owner independent of old branch lease, including after reconnect; no new debit. Max four async host operations, one per player/character. No cash/transfer payment or granted active card rights.

Native callbacks only documented playerStartEnterVehicle/StartExitVehicle/EnterVehicle/ExitVehicle/Death/Spawn/Quit invalidate both modes/pending; transition/death/retired objects blocked, fresh lease after revoke. `invalidateAccess(player,lease)` exact lease prevents stale close cancelling replacement; `invalidate(player)` must be called by actual selection/teleport/dimension/focus/registry owner for changes between samples (no invented events). `dispose()` unregisters exact callbacks and revokes guard. RAGE docs checked: [Pool::at](https://wiki.rage.mp/wiki/Pool%3A%3Aat), [Pool::exists](https://wiki.rage.mp/wiki/Pool%3A%3Aexists), [Entity::id](https://wiki.rage.mp/wiki/Entity%3A%3Aid), [position](https://wiki.rage.mp/wiki/Entity%3A%3Aposition), [dimension](https://wiki.rage.mp/wiki/Entity%3A%3Adimension), [health](https://wiki.rage.mp/wiki/Player%3A%3Ahealth), [vehicle](https://wiki.rage.mp/wiki/Player%3A%3Avehicle), [start enter](https://wiki.rage.mp/wiki/PlayerStartEnterVehicle), [start exit](https://wiki.rage.mp/wiki/PlayerStartExitVehicle), [enter](https://wiki.rage.mp/wiki/PlayerEnterVehicle), [exit](https://wiki.rage.mp/wiki/PlayerExitVehicle), [death](https://wiki.rage.mp/wiki/PlayerDeath), [spawn](https://wiki.rage.mp/wiki/PlayerSpawn), [quit](https://wiki.rage.mp/wiki/PlayerQuit), [events.add](https://wiki.rage.mp/wiki/Events%3A%3Aadd), [events.remove](https://wiki.rage.mp/wiki/Events%3A%3Aremove). Actual placement/clock/focus/consent source and GTA validation pending; no UI before owner choice.

Tests `test/fleeca-native-host.test.cjs` PGlite/native doubles actual read/opening/recovery, pool/lease/identity/time/NPC/consent, mode and lifecycle, SQL rollback/uncertain COMMIT. Existing disposable real PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended host doubles over actual rollback and recovery. No migration or CI fixture.

### Native host: reconciliation lock

Перед paid opening async call host резервирует ограниченный in-memory actor+exact operationKey (max 64 на native event bus, включая pending); при unknown сохраняет его независимо от смены lease/player reference, mode, disconnect и dispose/reinstall в том же процессе. Новый quote для того же selected owner/character требует `recoveryRequired` с exact prior key; повтор pay не делает нового списания. Bank read остаётся read-only и не снимает lock. При заполнении capacity новые opening intents fail closed (busy), нет eviction/TTL и предположения о неудаче. Exact current-owner `recoverOpening` снимает lock только после подтверждённой linked paid receipt; missing receipt, stale identity, чужой/другой key или ошибка не означают отказ и не дают retry authority. После доказанного settlement можно получить новую котировку (существующий счёт защищён прежней uniqueness/debit logic). Known success duplicate в той же current session возвращает cached historical replay без SQL или повторной оплаты. Удаление lock не является изменением карты/денег. Это process-local reconciliation, не durable pending registry: при restart caller обязан сохранить exact intent/key и восстановить unresolved state до новых операций; отдельный persistent unknown-resolution protocol не реализован и отсутствие receipt не считается proof of rollback. Нет production activation.

### Durable opening intent / restart reconciliation (migration 98)

`prepareOpeningIntents(c)` явно после 61 (no boot); host требует БД 98. Новая таблица хранит exact server-generated opening operationKey, immutable character/branch/tariff/policyVersion/initialFee и private random attemptToken, state pending/settled/released. Один pending на персонажа, global durable cap64 (lock + count), no expiry/eviction/backfill. FK settled key → issuance и DB guard exact linked account/issuance/cash debit, immutable terms/history, release нельзя при matching account/cash key. Сумма не вычисляется из новых тарифов; никаких новых цен или generic debit.

Host `issueOpening` теперь async: exact current native lease/identity, read durable pending before quote, returns recoveryRequired with original key; existing account returns exists without new quote. `pendingOpening(player)` owner-scoped discovery of unresolved key across native host/process restart, no token exposed; stable selected identity before/after read. Pay retains same-process bounded lock and commits durable reservation via `reserveOpeningIntent` **before** any financial SQL; character lock, account/key checks, exact terms. Только original fresh reservation returns one-shot internal attemptToken (never returned from pending/recovery or player UI); new/same-key reserve while pending = recoveryRequired. Existing paid opening domain checks pending row under character lock: wrong/new key or absent/wrong capability cannot start payment; exact existing receipt replay read-only. Host uses reserved token exclusively via private opening quote guard. No actual production caller, card authority or automatic retry.

Unknown reservation/payment/COMMIT response retains pending if reservation committed. `reconcileOpeningIntent` exact owner+key under lock, validates original paid receipt and matching terms; only positive linked receipt transitions settled and returns receipt, bookkeeping only, no second debit. Missing receipt, stale context, wrong key, SQL error remain unknown/recoveryRequired, never authorize re-pay. `releaseOpeningIntent` internal original token+terms + explicit known refusal code only after definitive returned precommit refusal (not exception/unknown); guarded SQL refuses if a linked monetary/account record exists, closes reservation on verified no-write refusal. If release response lost conservatively return unknown. A process restart after pending/no receipt can stay blocked until separate trusted investigation/resolution; no synthetic rollback evidence, no automatic cancellation/expiry. Existing account after settled cannot be quoted again via host; exact historical receipt remains recoverable. This supersedes the prior process-local-only limitation in previous section; process-local lock still conservatively covers uncertain transport before durable reservation response. Existing legacy low-level paid path unchanged for no pending (internal only), but never bypasses an unresolved durable intent for that character. No actual tariff/clock/card billing, no public activation.

Tests `test/fleeca-opening-intent.test.cjs` PGlite durable reserve/immutable/positive receipt/release, host tests updated for async quote + restart through independent event bus (no shared local unresolved map), actual commit and no receipt cases; existing disposable real PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended independent connection pending-key detection, blocked other key, exact recovery. No new CI fixture. Actual native acceptance and owner policy pending.

## Fleeca: закрытый foundation срочных вкладов Start/Growth/Capital

`fleeca-term-deposits.js` / explicit migration 101 после 61: isolated principal-held receipt + immutable versioned policy manifest. Не путать обычное cash deposit/withdraw из 59 с term deposit. Реальные min/max Growth, ставки, сроки, расчётная/game clock шкала, правила доступа карты/пополнения/досрочного возврата не подтверждены. Здесь нет initial production config, автоматического процента/выплаты/вывода principal, карточной авторизации или UI. **Не подключать в gameplay** до реализации подтверждённого полного lifecycle (включая возврат principal и interest, точная recovery/one-shot, actual consent/time/card rights). Все суммы в тестах — fixture only.

`createTermDepositPolicy({version,timeBasis,fundingSource:'bank-account',tiers:{start,growth,capital}})` требует explicitly approved trusted policy, все три независимых правила `{minPrincipal,maxPrincipal,durationTicks,rateNumerator,rateDenominator,rateBasis:'simple-at-maturity',rounding:'floor'|'ceil'|'half-up'}`. Только явный поддерживаемый prospective bank-account funding (не утверждение реального источника), principal/rate canonical positive whole decimal <= MAX, min<=max, positive signed bigint duration, explicit simple-at-maturity basis/rounding. Unknown source/basis/missing rate/time/terms отвергаются. Никакой расчёт interest не выполняется; rate metadata только фиксируется для будущего подтверждённого settlement. Defensive frozen exact policy, immutable persisted version manifest (любое изменённое условие требует новой версии).

`quoteTermDeposit(policy,{owner,characterId,accountNumber,operationKey,tier,principal,timeBasis,observedTick})` принимает только server-generated `bank:term:<32 hex>` и actual trusted selected account/amount/explicit clock tick. Canonical principal within selected tier, exact maturityTick=observedTick+durationTicks <= signed bigint max. WeakMap-bound immutable quote includes policy version, tier, principal, start/maturity/duration and rate metadata. Quote is not verified actual tariff/time/consent and not public. `placeTermDepositAt(c,policy,quote,current,readTime)` — private trusted financial primitive, MUST be called only after verified operator approved policy, actual owned account/current card rights, valid branch/site if required and explicit consent. No eligible production caller. Guard strict true from current(quote) + explicit trusted current time {timeBasis,tick} exactly same quote start tick before/after SQL (time advances/invalid -> deny, no guessed tolerance). The server's existing paid initial issuance is independently read, not evidence of current access. Missing current/clock or raw/unvalidated quote rejected. До/после nested SQL and final callback checks, character → account lock, scope exact, linked paid initial receipt, sufficient bank funds, immutable policy version check. Exact global key receipt claim then atomic bank principal debit; race loser exact replay or conflict without debit, any later failure rolls back receipt, balance and newly inserted policy. Principal held only in immutable distinct term receipt (not cash journal, not interest and not arbitrary credit), no double funds; actual bank source decremented by exact principal and cash untouched. Guard revoke inside tx rolls back; unknown after COMMIT/reply failure is not proof of refusal.

`readTermDepositReceipt(c,{owner,characterId},operationKey)` owner/account-scoped exact committed principal receipt, historical bankAfter/start/maturity/terms, state principal-held (not matured/available/paid). No synthetic maturity status or interest. No payout/redemption implemented; future private adapter must retain exact server key and reconcile unknown before new intent, add authoritative receipt/managed maturity/consent, relevant bank history read and verified owner terms before activation. No boot/CEF/remote/live usage.

Tests `test/fleeca-term-deposit.test.cjs` (PGlite explicit tiers/maturity/bounds, exact key replay and owner scope, immutable policy version, paid initial and explicit trusted guard, rollback/unknown/no payout). Existing disposable real PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended concurrent prepare and exact duplicate principal hold, scoped read and revoke/rollback; no CI changes.

### Closed mature principal return and unresolved interest (migration 104)

`prepareMaturePrincipalReturns(c)` explicitly after 101. Actual interest funding source/terms remain unconfirmed, so **only principal return** is supported, no interest credit, no completed interest settlement or early redemption. Separate immutable return receipt with unique exact deposit key + unique server operationKey, FK to same escrow/account/character. DB guard validates original principal, returnTick >= maturity and exact interest evidence derived by numeric div/mod rationals and stored rounding; no update/delete. No mutation of placement receipt or policy, no resetting history.

`quoteMaturePrincipalReturn(c,policy,{owner,characterId,accountNumber,depositKey,operationKey,settlementMode:'principal-only-interest-pending',timeBasis,observedTick})` requires linked owner escrow, exact original immutable policy manifest, explicit supported mode (not full payout), canonical time basis and tick >= maturity. Exact candidate interestEstimate = principal * stored positive numerator / denominator rounded by stored floor/ceil/half-up (BigInt, decimal text, may exceed wallet bound); rate basis strictly existing simple-at-maturity. This estimate is not a verified payable interest obligation or money source; no credit from it. BankCredit = principal only. Bound frozen quote; explicit separately trusted consent and approved principal-return terms required. No actual production policy/source/clock/default or auto maturation.

`returnMaturePrincipalAt(c,policy,quote,current,readTime)` — private transaction primitive with actual trusted owner/site/consent and verified policy/eligibility guard, explicit observed time basis and exact current tick, no accepted current-card capability assumed. Checks before/after SQL and final callback, character→account lock; reread exact owned escrow/manifest, maturity/principal/rate estimate match. Principal+current bank balance bounded <= MAX; claim unique return receipt then add **only principal** to own bank in same transaction. Different key same deposit already_returned, same exact receipt replay no duplicate credit, global key conflict no mutation; revoked within transaction rolls back receipt/balance, lost context/exception at COMMIT gives unknown. No cash change, fee, arbitrary credit or interest payout. Future verified adapter must retain exact intent/key and resolve unknown before new operation (one return per original deposit already enforced). No actual caller, UI/boot/remotes/flags/native or production.

`readMaturePrincipalReceipt(c,claim,operationKey)` owner/account scoped exact historical return, return tick/principal/interestEstimate, interestSettlement:'unsettled', bankAfter historical. Null absent/foreign not proof of failure. Existing `readTermDepositReceipt` remains **historical placement** receipt (state principal-held at placement, not current). New `readTermDepositPosition(c,claim,depositKey)` single SQL snapshot of immutable placement+linked return, current recorded state principal-held or principal-returned-interest-unsettled, never automatic mature/interest paid. Interest remains unresolved for a separate actual approved funding source and verified settlement contract; do not activate partial principal return in gameplay before owner-approved complete deposit rules/history, authoritative clock/card rights, consent and separate one-shot recovery. No actual rates, duration/time source or interest funding assumptions made.

Tests `test/fleeca-term-return.test.cjs` PGlite maturity exact manifest/rate rounding, explicit principal-only consent/time, huge BigInt estimate without credit, direct mismatched/early return rejection, one-time replay, overflow, scope, rollback and unknown. Existing disposable actual PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended concurrent prepare and competing return keys/rollback/owner receipt. No CI change.

## Fleeca: закрытое чтение портфеля срочных вкладов

`fleeca-term-portfolio.js` private read session + `readTermPortfolioPage` в существующем term domain, prepared 104 (101/61). Не выдаёт или погашает вклад. `createTermDepositReadSession({...accessConfig,db,readTermClock})` использует тот же actual branch/ATM account-access, current selected identity и NPC/часы branch, никакого публичного события/активации. Exact owned paid initial issuance проверяется одним SQL snapshot, возвращает unopened/unissued без портфеля, ready с exact accountNumber и **cardAccess:'unverified',settlementAllowed:false,operations:[]**. Empty paid portfolio — подтверждённый пустой массив, не placeholder. Нет текущего карточного статуса или разрешения на операцию.

Каждая position — exact immutable placementReceipt (principal, stored candidate policy/tier/rate rational/rounding/duration/start/maturity, historical bankAfter), exact linked returnReceipt через account+character+deposit FK либо null. State principal-held или principal-returned-interest-unsettled; returned подтверждён только реальной principal return receipt, interestEstimate и interestSettlement:'unsettled' сохраняются, не fully redeemed/forfeited/paid. Полей fake profit/current yield/interest owed as approved нет. Existing term receipt & return receipt shape reused. Нет default actual tariffs or funding. `maturityStatus` returned from stored return proof; principal-held shows matured/not-matured **only** from trusted `readTermClock(player)` sample `{source,timeBasis,tick}`, source object stable/unique actual accepted clock generation, canonical nonnegative signed-bigint tick and matching explicit stored basis. Source/basis exact before/after SQL, monotonic non-regressing tick within read and not before stored placement start, otherwise unknown with observedTick:null (still show actual principal state). No inferred UTC, branch minute, cross-basis conversion or real game month; callback must be wired to genuinely verified clock by future owner system, currently only doubles. Maturity is read classification, not payment authority; no cross-read monotonic claim.

`open(player,siteId)` / `page(player,nextToken)`: one owner-scoped query with <=26 result positions, ≤25 visible rows, opaque random single-use nextToken bound exact player/site/identity; stable keyset ASC immutable operation_key in existing indexed DB collation (same comparison/order; account+operation_key index), not chronological ordering (different stored time bases, no invented universal dates), no duplicate/offset/listing others. Each page fresh committed snapshot, not frozen portfolio; newly inserted keys earlier than cursor may require refresh. Max 4 concurrent, one per player/actor; pending (read only), unknown (stale), denied, unavailable/invalid; current rechecked after SQL/final await. New open or lifecycle invalidate revokes cursor, no raw cursor/owner/account authority from client. This is separate private term read session, not integrated into native bank host/CEF and no public activation; use only after actual access/clock/policy/design approvals. No mutations, new migration or payout.

Tests `test/fleeca-term-portfolio.test.cjs` PGlite actual held/matured/not matured/returned, linked unsettled estimate, absent/mismatched/regressing clock/source, paid/legacy/unopened/foreign, bounded tie-independent opaque paging, stale/pending/error/no writes. Existing true disposable PG `test/fleeca-card-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECACARD_PG_URL` extended real mixed committed principal rows and returned receipt, >25 pagination and no interest credit. No CI change.

## Fleeca: закрытый guarded transfer и exact sender recovery

`transferAt(c,input,current[,tracking])` — private wrapper исходной атомарной проводки 60 + optional managed usage 77/80/83. `input={owner,characterId,senderAccountNumber,operationKey,recipientCharacterId,recipientAccountNumber,amount,fee}`: exact canonical sender account сверяется после блокировки выбранного персонажа/счёта, exact recipient оба ID, positive whole principal и **explicit trusted fee** nonnegative (нет default, не считать бесплатной); прежний `transfer` legacy internal остаётся неизменным. `current()` строго true только от trusted будущего adapter с actual selected identity, verified current card/site, resolved recipient+consent, approved fee/limits/quota policy; никакая estimate, quoted billing или managed-since-enrollment сама по себе не authority. Нет production caller, actual tariff/clock/fee rules still unresolved.

Defensive exact terms + optional explicit tracking copy, прежние numeric ascending character/account locks, exact replay/global key claim, sender amount+fee / recipient amount; managed active window по-прежнему требует exact mark, no bypass. Guard проверяется до/после каждого SQL (включая tracking/managed checks, receipt, оба balance updates и mark), before callback commit and after COMMIT. Revocation inside TX throws sentinel -> rollback both balances/receipt/usage; unknown after COMMIT/transport/other error, not proof of failure. Historical exact replay returns original receipt without debit. No new ledger, generic credit, public event or money-policy activation.

`readTransferReceipt(c,input[,tracking])` — exact sender scoped owner/character/account + global key + recipient account/character + principal/fee in SQL. Returns original monetary receipt only (recipient name at settlement, amount, fee, debited, sender historical bankAfter), no recipient balance/owner or current balance. If supplied, tracking must exactly match actual linked mark including version/scope/basis/window/observedTick; omission reads monetary history only, not quota proof, not claim that transfer was untracked. Wrong/absent returns null, SQL error not proof of failure. `readTransferReceiptAt(c,input,current[,tracking])` trusted exact current selected sender guard before/after read, settled only exact committed receipt, denied if guard lost before read, unknown if stale/error/no exact receipt. Recovery can be outside original site and never mutates/retries. Future one-shot adapter must persist exact intent/key, actual authority/fee/usage verification and reconciliation; durable transfer pending journal not built in this slice, no auto-retry on missing receipt. No actual card/fee/clock/default or native/boot/CEF/remotes.

Tests `test/fleeca-transfer-guard.test.cjs` PGlite: exact sender/recipient/fee, scoped historical receipt, managed required tracking, revoke after each account/mark and final callback, unknown COMMIT and stale recovery. Existing disposable actual PG `test/fleeca-transfer-postgres.test.cjs` / `REGAL_DISPOSABLE_FLEECATRANSFER_PG_URL` extended real managed mark rollback, independent lost-COMMIT receipt recovery/replay and exact balances/usage. No new migration/CI.

### Closed durable transfer intent (113)
Call `prepareTransferIntents` explicitly on the isolated database only. A trusted
private caller supplies exact owner/character and sender account, recipient
character/account, operation key, principal and fee, and (if applicable) the
full explicit tracking window and observed tick. `reserveTransferIntent`
returns a fresh one-shot token only after the reservation commits. It neither
pays nor recognizes a tariff. `settleTransferIntent` first commits a claim, then
guards the existing atomic transfer and usage mark; the intent becomes settled
with the linked receipt in that same monetary transaction. A pending account
blocks other outgoing transfers, including legacy paths, and the key is
serialized even between disjoint pairs. `readPendingTransferIntent` discloses
only the scoped terms, never the token; `recoverTransferIntent` is an exact
read-only receipt lookup with current identity guard. Lost reservation, claim,
or settlement responses do not authorize retry. Deliberately no release API,
timeout or automatic recovery payment: even a known refusal remains locked
until a future trusted explicit resolution contract. No historic intent
backfill, card access, fee policy, clock source, UI, native activation or
production caller is established here.

### Closed Fleeca A2 presentation
Owner-approved exact A2 Figma source `tQ2if3HUK9Zi07tQ0WaIfR`, original
`3:3`, exact clone `8:3`, handoff `8:2`, contract `9:2`. The local CEF
`client_packages/regal/fleeca` uses the original downloaded logo and
transfer/deposit/withdraw SVGs (Figma asset IDs 2431d627843e38ea,
9579703def9e2466, c9f270fc1e50f9d1, 49eb9c911c3d13ec) and existing Inter
font. Transparent body, exact panel geometry, proportional stage scaling.
Private `createFleecaPresentation(actualNativeHost)` reads the scoped bank
snapshot, provides bounded one-shot opaque history selection tokens, re-reads
the exact previously observed historical outgoing row by its private key under the same current owned account and native read lease (independent of later entries in the first page), and exposes
no operation key, fee authority, or payment action. Historical receipts do
not show a current balance. Missing/stale evidence cannot become a receipt.
The CEF accepts only non-payable state, generation/revision-bound, and can
emit only local close/refresh requests; there is no registered native/client
bridge or boot/public activation. Current supported states are unavailable,
ATM unopened, unknown read and historical outgoing receipt. Other approved
states are test-only design fixtures, injected from the visual harness
without production fixture mode. No actual recipient lookup, quote acceptance,
deposit/withdraw, or settlement action is enabled by this presentation.
Run `python tools/check-fleeca-visual.py` with isolated Chromium to generate
11 × 4 labelled fixture frames and check geometry/assets, stale state,
disabled action and historical-only balance. Local browser executable and
download unavailable; Chromium workflow verification still required.

### Explicit private A2 host lifecycle
`createFleecaUiBinding` accepts an existing native host, exact player and site,
an externally acquired focus lease plus observer, explicit `uiAccepted:true`,
and a private emitter. It never creates a browser, takes focus, registers a
remote, or turns on gameplay. `open()` emits only the generation binding;
`ready(generation)` performs the actual host read and emits a non-payable
revisioned view. Host `bindPresentation` captures the exact native selected
identity, native access lease, location and NPC/time gate. The transport
checks the external focus lease and native capability before/after reads;
native invalidation emits the same-generation invalidation immediately.
Call `check()` when the external focus observer changes (and as appropriate
while visible), or `close()` on transport teardown. Each binding is one-shot;
new access requires a fresh lease/binding. No raw operation keys, attempt
tokens, or ownership data reach CEF.
When an actual owned pending transfer intent exists (migration 113 explicitly
prepared), the host captures original persisted terms in a server-only
recovery closure. CEF receives only an unknown-result read action, never
payment authority. `command(generation,'recover',revision)` performs exact
read-only recovery; absent receipt remains unknown, and a genuine settled
receipt alone yields the historical view with no current balance. Fresh
refresh re-reads the real account. A trusted surrounding navigation can use
`history()` and `selectReceipt(generation,opaqueToken)` to open an exact
historical outgoing receipt; the approved A2 panel has no history list.
Existing A2 artwork and fixture geometry are unchanged. This is a closed
transport contract, not live GTA/CEF registration, and no fee/card policy or
payment operation is exposed.

### Closed branch/ATM cash quote and durable original (119)
`createCashMoveQuotes` uses the existing branch/ATM spatial and explicit
schedule gate, actual owned paid initial issuance (exact opening receipt),
and a trusted server-only injected `getAuthorization(player,request)`.
It accepts only the same immutable, exact approved authorization object
throughout quote/consent/transaction: owner, character, account, tariff,
paid opening key/version/fee, exact site/kind/principal, explicit current
entitlement proof reference, version, and explicit per-operation amount
limit and approval. `getConsent` must give an exact stable server proof
for the generated operation key. These are injection contracts, not proof
that any actual game entitlement, tariff or clock has been approved.
**Only explicitly authorized fee "0" is supported**, because the existing
two linked journals represent principal without a fee; absent, unverified
or nonzero fee and cumulative limit policies fail closed. No default free
operations, production policy, actual card clock or fee source is supplied.
Migration 119 is explicitly prepared on the isolated DB. The trusted
settlement reserves the original exact terms and private attempt token in
a separate committed transaction before debit. Only that invocation can
move the principal, and the actual paid issuance is rechecked under the
locked account. Existing linked cash/bank ledgers and the intent receipt
link commit atomically; current authorization and consent are checked
before/after each SQL and final callback. Unresolved original blocks other
cash moves including legacy paths; no automatic expiry/release, even after
known precommit refusal, and no resend. Exact owner/key recovery reads the
original stored receipt plus zero-fee/policy metadata without paying again.
The persisted receipt also remains available via existing owner-scoped
history. No new UI/native/public event/boot/activation. A future trusted
resolution contract, actual card/fee/limit approval and positive-fee atomic
ledger semantics remain necessary before gameplay enablement.

### A2 exact cash-move recovery and historical receipt (119)
No nonzero fee settlement was added: the existing cash/bank principal
journals still have no verified fee recipient or funding/sink contract.
The existing private A2 binding now also discovers an actual owner-scoped
pending cash-move intent if migration 119 is installed. Its server-only
closure retains the original immutable scoped terms; read-only recovery
checks the exact linked receipt and original terms, without resending
payment or inferring a refusal from missing evidence. The unknown view
identifies deposit/withdraw but leaves all unknown monetary values blank
(dashes). A genuine settled receipt displays historical principal and the
explicit persisted zero fee on the original account, never a fresh balance.
Bank history still returns null fee for legacy cash movements; only an
exact settled intent linked to both cash and bank journals contributes
its explicit zero fee and is eligible for an opaque historical selection.
Both pending cash and outgoing transfer can coexist; the cash request is
shown first as an explicit presentation order, not a claim of chronology.
Trusted surrounding navigation can obtain the bounded `pendingOperations()`
list and select an exact opaque pending token with `selectPending`, without
raw keys, owner IDs, attempt tokens or payment. Existing CEF actions remain
close, read-only recover and refresh; operation-specific historical titles
and original authorized deposit/withdraw icons reuse the exact A2 grid,
no new layout or gameplay activation. The visual harness keeps all 44
original synthetic fixtures, eight prior unknown renderer frames and adds
16 actual-renderer test frames (deposit/withdraw pending/settled at four
viewports), visibly marked non-live. Chrome CI verification remains
separate from native/game acceptance.

### Private playable read command (not wired or enabled)
`fleeca-read-command.js` provides an actual RAGE:MP `/bank` server
command, not a client-supplied account lookup. The coordinator may install
it within the existing authenticated boot branch after confirming the
real site profile:
```js
require('./economy/fleeca-read-command').install(mp, {
  env: process.env, config, locations: verifiedFleecaLocations,
  getStore, getSelectedIdentity: flow.selectedIdentity,
  getBranchNpc: verifiedNativeNpcLookup,
  readGameTime: verifiedServerGameClock,
  nativeReadAccepted: true // only after accepting actual native contract
});
```
Requires explicit `REGAL_FLEECA_READ_ENABLED=1`, authenticated private
local non-QA `regal_test` (bind 127.0.0.1, announce false), explicit
nonoverlapping branch+ATM sites with points, dimensions and radii, actual
native player/ped registry and live NPC/server game-clock observers. No
default coordinates, NPC, time, policy or card access. Missing/invalid
configuration returns null and registers no command; the server manifest
must keep the new switch false until actual site profile is verified.
The command accepts no arguments and reads only the current selected
character. It emits private `player.outputChatBox` lines to that requesting
player: actual paid-account bank balance and most recent committed
receipt (principal, historical kind, explicit fee or dash); raw journal
key, recipient identity and other account details are not printed.
Closed/offsite/invalid/death/vehicle contexts do not read; stale identity,
NPC or late result is discarded. Lazy `getStore().connection` uses the
existing prepared Fleeca schema (through 61, optional 119); **no schema
migration, money mutation, open-card or payment call** is performed by
the command. PGlite entry-point tests use actual registered command and
private player outputs; no native GTA acceptance or actual site coordinates.
This read-only diagnostic is not replacement for approved A2 CEF, which
still requires actual native site/focus/browser wiring.

### Native cash HUD client gate correction
The RAGE wiki classifies [Player::health](https://wiki.rage.mp/wiki/Player::health)
as a server-side property; the client local entity exposes
[Entity::getHealth](https://wiki.rage.mp/wiki/Entity::getHealth) and
[Player::isDead](https://wiki.rage.mp/wiki/Player::isDead). The old generated
client used the server-side property on the local client object, while the
isolated double reused a server player with that property. The revised
double has separate client-local objects without `health`; it reproduces
the missing cash amount with the old bundle. The cash module now exports
`nativeGate(mp)`: client getter/death evidence and documented strict
[Cursor.visible](https://wiki.rage.mp/wiki/Cursor.visible) and
[isPauseMenuActive](https://wiki.rage.mp/wiki/Ui::isPauseMenuActive),
fail-closed when unavailable. The shared entry must preserve its existing
HUD-ready/active, modal, lock and browser gates and use the helper instead
of the server-only property; regenerate the client bundle separately.
Local F11 [Console.logInfo](https://wiki.rage.mp/wiki/Console::logInfo)
reports each fixed cash state/reason at most once per client module
lifetime, without save flags, identity, request keys, balances, raw
payloads or errors. Missing selected capability, native evidence,
cursor/pause, transport, timeout, invalid/unavailable response and
confirmed result are distinguishable; no new chat command or UI.
Three consecutive failures now back off to at most one read request per
minute until a confirmed response rather than hiding forever while still
selected. No cached amount survives an error or lost visibility; actual
zero still requires the exact confirmed server DTO. Native GTA retest:
authenticate/choose a character, wait for passive HUD and real cash row,
open/close pause and other modal, verify row hides/restores; if absent,
inspect fixed F11 cash HUD reason. The private profile gate and monetary
ledger are unchanged. No real GTA run or deployed data observed here.

### Closed NPC E read-only bridge
`fleeca-npc-bridge.js::install(mp, options)` is a separate opt-in server
installer; it does not register the old chat command, spawn a ped, enable a
flag or install a browser. Requires the explicit existing read flag,
authenticated local non-QA profile, accepted native/UI contracts, validated
branch+ATM locations, actual player/ped pools, stable selected identity,
trusted branch NPC registry and game clock, and owning focus callbacks
`acquireFocus(player)`, `getFocusLease(player)`, `releaseFocus(player, lease)`.
The trusted future client E owner sends `regal:fleeca:interact(nonce)` with
only a fresh 32-lowercase-hex correlation token, no site, identity or money.
The server emits `regal:fleeca:admitted(nonce,generation)` or a generic
`regal:fleeca:refused(nonce)`. Refused and pre-cancelled tokens remain
consumed for this native connection (bounded 4096, no eviction; saturation
fails closed). A duplicate active request is not re-admitted or refused anew. Only the live branch NPC site is eligible; ATM is not an NPC
entry. The server emits `regal:fleeca:state(nonce,generation,raw)` and
`regal:fleeca:invalidate(nonce,generation)` only to that player; external
transport must unwrap into the exact local A2 owner and browser, which
binds only after native DOM readiness. Incoming `regal:fleeca:ready(nonce,generation)`
and `regal:fleeca:command(nonce,generation,action,revision)` accept only current
close/refresh/recover, not opening or payment. The internal host has no
opening policy, consent or transaction capability; exact
`regal:fleeca:cancel(nonce,generation|null)` never releases another nonce
or generation; null means cancel before admission delivery and may tombstone
a not-yet-arrived E request. Recovery reads only
existing linked receipts. Invalid/late focus, death, vehicle transition,
identity change or departure closes the exact lease. The owning integration
must schedule `pulse()` (including the 15-second ready deadline) and call
`dispose()` on teardown; no production timer or boot wiring is added.
`node --test test/fleeca-npc-bridge.test.cjs` exercises the actual registered
server event using native doubles and PGlite paid-account fixture, including
closure and unchanged ledger. Actual verified site/NPC/time/focus provider,
client E/CEF owner, release gating and GTA acceptance remain prerequisites.

### Closed NPC availability observation
`fleeca-availability.js::install(mp, options)` uses the same explicit
private authenticated non-QA read profile and actual selected identity,
native player/ped pools, verified branch NPC registry, nonoverlapping
locations, and injected audited game-clock provider as the read bridge.
The separate injected `now()` is a monotonic technical clock, not game
time. No clock, location, NPC, SQL, remote request, E key, timer, or boot
configuration is created. The trusted owning server loop discovers eligible
actors through `sample(player)` and may recheck only its tracked actors
with `pulse()`. `dispose()` retires observations and event handlers.
It sends only its own player's `regal:fleeca:availability` JSON
`{version:1,available,generation,sequence,ttlMs}`. The generation is a
display observation number, not an access lease, operation key or proof of
admission. Sequence increases for every emitted frame; positive TTL 1500 ms
and heartbeat no more frequent than 500 ms. A fresh observation with the
same current scope keeps its generation; identity/NPC/site replacement,
closure, loss or elapsed TTL retires it with `available:false,ttlMs:0`
before any new generation. Trusted explicit
`invalidate(player,generation)` only retires that generation. Native
death, vehicle transition, spawn, quit, clock errors and disposal revoke
tracked observations; transport failure or missed frames must expire on the
client. At most 64 positive observations; counters are weak and survive
same-event-bus reinstall. The client must reject stale sequence, expire
freshness locally, and discard on native/selection loss. An availability
frame is only a prompt hint: a delayed frame may briefly be stale, and
actual E admission always independently rechecks the current server scope.
No payment, card authority, or actual server clock/native acceptance is
claimed. Lightweight native doubles: `node --test test/fleeca-availability.test.cjs`.

The uninstalled client half, `client_packages/regal/fleeca/availability-client.js`,
creates `createFleecaAvailabilityReceiver(mp,{clientUiAccepted:true,getSelectedGeneration,now})`.
A future external native dispatcher calls `receive(localPlayer,selectedGeneration,raw)`
with its own current local references, not identifiers taken from the wire,
and passes the receiver's `getAvailability` directly to the existing
private Fleeca client owner. The receiver has no global event/key
registration; its owner calls `pulse()`, exact
`invalidate(player,selection,proof)` on observed lifecycle loss and
`dispose()` at connection teardown. The returned proof is a frozen empty
local object stable only during a current observation, not a server token.
Strict generation/sequence, fixed TTL and exact native player/auth scope
are checked on receipt and lookup. Expiry, clock rollback, pause, vehicle,
death, selection/scope replacement, unavailable or explicit revocation
retire the generation; later heartbeats of that generation cannot revive
it. After temporary local pause/chat/TTL loss, the retired observation may only request a fresh server generation after controls return and a new positive heartbeat is observed; it never revives locally.
A previously unseen delayed frame cannot establish its original auth
scope or sender provenance: it remains only a prompt hint, never an
admission proof. Actual E is still uninstalled and must independently
obtain a fresh server admission. Test:
`node --test test/fleeca-availability-client.test.cjs` (native doubles,
including the actual closed client owner, no GTA).

### Closed site preflight and owned NPC registry
`fleeca-site-profile.js::createSiteProfile({locations,reservations})` reuses
the existing branch/ATM geometry normalizer. Strict branch records add
`npc:{role:"bank-clerk",model,heading}`; ATM records have no NPC. Every
point is explicit `{x,y,z,dimension}`, radius explicit, heading [0,360),
model an explicit canonical native model name. No real values are supplied.
Reservations are explicit trusted existing interaction spheres
`{id,point,radius}`; unique IDs and dimension-aware touching/overlap
with bank sites are denied. The owning preflight must build the complete
reservation list from actual installed systems; an explicit empty list
does not prove the world has no other interaction. Config is deep-copied
and immutable; validation is not native acceptance.

`createOwnedRegistry({profile,nativeAccepted:true,adapter,readGameTime})`
accepts only the exact locally validated profile, explicit native
acceptance and injected audited game clock. The trusted adapter provides
`snapshot()` (complete current native ped pool, max 4096), `at(id)`,
`exists(entity)`, `resolveModel(name)` (actual native hash),
`createNpc(plan)` (new owned entity only; must itself roll back any
partial failure before returning), `observeNpc(entity)` (actual position,
dimension, modelHash, heading), `destroyNpc(entity)`. No actual native
adapter is registered. The registry pre-resolves models, captures the
pool before each creation, rejects existing/duplicate native identity,
observes exact entity/model/heading/dimension/radius and rolls back
already proven owned entities on failure. It cannot adopt or destroy a
foreign replacement. A lost/mismatched observed NPC is permanently
unavailable until a fresh registry is deliberately created; failed
cleanup quarantines that adapter rather than retrying spawn. Exact owned
cleanup can be retried with `dispose()` when a registry was successfully
returned; ambiguous factory failure requires operator inspection.
`locations`, `getBranchNpc(siteId)` and `readGameTime()` are direct
trusted inputs for the closed availability/read bridge. No DB, financial
authority, boot, QA setting or player-facing entry is added. Native
acceptance still requires actual approved sites, world models, clock and
QA. Lightweight regression:
`node --test test/fleeca-site-profile.test.cjs test/fleeca-access.test.cjs`.

### Private QA-only acceptance probe (no gameplay entry)
`fleeca-qa-probe.js::preflight(env,config,proof)` reuses the existing QA
diagnostic profile validator with stricter unique supported account IDs,
exact externally supplied wrapper SHA/resource digest/boot ID comparison,
dedicated loopback `regal_qa` and no ordinary database environment.
This is a pure comparison of trusted wrapper-reported values, not
attestation of installed resources or native execution. It forwards no
environment and does not add a QA feature flag.

`createQaFleecaProbe(mp,{env,config,proof,qaAccepted:true,registry,player,
getSelectedIdentity,acquireFocus,getFocusLease,releaseFocus})` consumes
only an existing active exact owned registry, never creates or disposes
one. It binds a single chosen allowlisted actual selected actor and uses
the existing branch gate and exact native player/ped pool checks.
`availability()` is a boolean branch observation, `open()` returns a
private frozen empty acceptance handle or null, `current(handle)`
rechecks the selected reference/site/NPC/clock/focus, and
`close(handle)` releases only its exact focus, never a replacement.
The trusted caller must continuously recheck and close on actual native
transitions, and call `dispose()` on teardown. A changed chosen identity
cannot resurrect the probe; focus leases must be stable unique references
from their actual owner. This probe registers no event, remote, timer, E
binding, CEF, spawn, DB read/write, payment or boot; existing ordinary
Fleeca gates still deny QA. A fixture acceptance handle is **not** real
account data or GTA/native acceptance. Lightweight regression:
`node --test test/fleeca-qa-probe.test.cjs`.

### Closed Fleeca A2 read pacing

The existing read-only NPC bridge accepts at most one non-close command per
1000 ms, without a response for a rate-limited command. The closed native
client owner now holds one exact `recover` or `refresh` intent per displayed
revision, paced from the last observed state (not the preceding send). It
rechecks the same browser, focus, selected character, availability, nonce,
generation and revision immediately before forwarding once. A queued or
sent read expires after 15 seconds without progress and releases its own UI;
there is no automatic resend, new payment, or claimed failure of the
original transaction. Close is immediate. The server limiter, tariffs and
A2 layout are unchanged. The actual renderer/native owner/bridge regression
uses isolated PGlite and simulated native/DOM endpoints: pending deposit,
read-only recovery, historical receipt and immediate fresh balance read
produce one fixture transaction. This is not a GTA test or a registered
client transport. Before enabling, verify the real branch/NPC, game clock,
shared E/focus, callback provenance, lifecycle and the same fast click
sequence in actual GTA.

### Изолированный обычный запуск Fleeca (только чтение)

`fleeca-private-boot.js` связывает существующие реестр NPC, текущее серверное игровое время, availability и NPC bridge с настоящим `packages/rp/index.js`. Только явно согласованный закрытый профиль `127.0.0.1:22205`, `announce:false`, отдельная БД `regal_test`, обычная авторизация, `REGAL_FLEECA_READ_ENABLED=1`, `REGAL_PRIVATE_FLEECA_NATIVE_ACCEPTED=1`, `REGAL_PRIVATE_FLEECA_UI_ACCEPTED=1`, точный UTF-8 `REGAL_PRIVATE_FLEECA_PROFILE_JSON` (locations/reservations), SHA-256 в `REGAL_PRIVATE_FLEECA_PROFILE_SHA256`. Никаких стандартных мест или значений; измеренные точки только в dimension 0 вне публичного спавна, остальные серверные меню исключены в одиночном пилоте. Для совмещённого закрытого Fleeca/АЗС/гараж существует отдельный серверный арбитраж ниже. NPC создаётся как собственный статический ped и независимо читается обратно; если native pool/model/heading/clock недоступны, запуск закрывается. Игровое время берётся из документированных [World::time.hour](https://wiki.rage.mp/wiki/World%3A%3Atime.hour), [World::time.minute](https://wiki.rage.mp/wiki/World%3A%3Atime.minute), нативные ped и pool: [Ped::Ped](https://wiki.rage.mp/wiki/Ped%3A%3APed), [Ped::isDynamic](https://wiki.rage.mp/wiki/Ped%3A%3AisDynamic), [Pool::toArray](https://wiki.rage.mp/wiki/Pool%3A%3AtoArray). Это API-документация, не доказательство конкретной версии RAGE.

Сервер открывает только read-only сессию при фактической близости к своему NPC в рабочее время (09–22, перерыв 13–14), независимо от краткоживущей подсказки. 250-мс цикл обнаруживает приход игроков и отзывает устаревшие состояния; платёж, открытие счёта, ATM, настройки и телефон не включены. База лениво используется обычным store для **чтения уже подготовленных** таблиц, bridge не допускает транзакции.

`fleeca-rage-client.js` подключён к existing sole E/HUD и approved A2 CEF без изменения экрана. Выдача browser bind только после коррелированного nonce/generation, фактического собственного DOM-ready и подтверждения focus/cursor; глобальные RAGE CEF события не доказывают источник browser, поэтому только ограниченные действия чтения/close, карт/платежей нет. Теряет prompt при паузе/чате/потере наблюдения; после возврата управления и нового heartbeat запрашивает новое поколение у сервера, не открывая меню автоматически. Устаревший фрейм не восстанавливает proof локально. Проверить настоящие native model/heading, часовую границу, уход, повторный вход, чужой фокус, реальный экран и возвращение управления в GTA после измеренного профиля. Профиль и manifest false, запуск не производился. `node --test test/fleeca-private-boot.test.cjs test/fleeca-npc-bridge.test.cjs test/fleeca-availability*.test.cjs test/fleeca-client-owner.test.cjs` — doubles/изолированные PGlite, не GTA.

Совмещённый серверный пилот разрешён только при явном `REGAL_PRIVATE_SHARED_MODAL_ENABLED=1` и обоих самостоятельных accepted/pinned профилях. `private-modal-pilot.js` проверяет разнесение branch/ATM, станции, kiosk и точки выдачи; остальные модали остаются исключены. Общий lease привязан к native player, selected identity/owner/character, эпохе lifecycle и конкретному владельцу; максимум 64 точных акторов. Идентичность с другой native connection не получает второй lease. Старый cancel/close не снимает новый. Перед native и DB действиями каждый bridge продолжает свои проверки; гаражные kiosk-команды не допускаются при живом lease; потеря нативного владения во время SQL не приводит к списанию. Ни один дополнительный флаг не активирован, рабочая БД и сервер не затронуты. Реальная приёмка обеих систем и их переходов в GTA обязательна.

### Возврат подсказки после паузы и пропадания ответа

Только в установленном закрытом обычном Fleeca boot зарегистрирован `regal:fleeca:refreshAvailability(generation)`: непроверенный номер уже наблюдавшейся подсказки, не допуск и не финансовая команда. Серверный observer переиздаёт только текущее положительное поколение в той же свежей нативной ветке, независимо проверяет NPC/часы/игрока, не чаще раза в секунду. При активном банковском lease, изменении владельца/локации/часов, просроченной или неизвестной записи не выдаёт новое поколение. Клиент требует свежего heartbeat после возвращения управления, максимум три штатных запроса на старое поколение; auth/death/vehicle/clock rollback или серверное подтверждение отзыва не восстанавливаются локально. При потерянном close/cancel допускается ограниченный повтор только точного старого nonce/generation, отдельно от нового запроса подсказки или явного E. Это не повтор операции, не вмешательство в другие модали и не автоматическое открытие CEF. Проверено на реальном коде boot/пакетного клиента/рендерера CEF и изолированной PGlite с подменами RAGE. Реальные pause/chat/ESC/возвращение управления и локальный актор дополнительно проверяются непосредственно в GTA.
