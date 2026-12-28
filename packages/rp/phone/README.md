# Телефон — закрытый внутренний домен идентичности

Планируемый телефон открывается ↑, первые приложения — «Телефон», «Сообщения», «Контакты»; контакты подписаны игровыми никами персонажей. В текущем репозитории до этого среза не было ни телефонного хранилища, ни приложений. Этот срез — только серверная основа, **не доступный игроку телефон**. Не связан с Fleeca, cash, инвентарём или реальными номерами. Нет подтверждённых признаков формата игрового номера/SIM/оператора, цены, условий покупки или активации.

## Миграция 64, явный доверенный вызов

`preparePhone(c)` применяет SQL после базовой схемы персонажей через общий transaction migration lock. Повтор безопасен, существующие персонажи не получают идентичности автоматически. Одна строка на `character_id` (FK/PK), уникальный `phone_id`, время выдачи хранится в БД. Нет вызова при boot/чтении/создании персонажа, фонового процесса, событий, команды, флагов или CEF.

`phoneId` — внутренний непрозрачный ключ **`phone:<canonical lowercase UUID v4>`**, не телефонный номер и не идентификатор игрока/аккаунта/банка. Его нельзя отображать как номер, нормализовать свободный ввод, конвертировать в номер или считать доказательством авторизации. Если позже подтверждён игровой формат номера, добавить отдельную привязку номера к этому ключу; не заменять ключ существующей записи. Внешний серверный вызывающий код обязан сгенерировать ключ сам (поддерживаемым в Node 14 криптографическим способом), сохранить точное предложение до повтора и не принимать его из CEF или remote при выдаче. Пока такого адаптера нет.

- `readIdentity(c,{owner,characterId})` — `null` при недостоверном scope/чужом/неизвестном персонаже; `{kind:'unissued'}` при своём персонаже без выдачи; `{kind:'identity',phoneId}` при существующей идентичности. Ошибка БД не равна отсутствию и должна закрывать будущий доступ.
- `issueIdentity(c,{owner,characterId,phoneId})` — внутреннее создание только при явном доверенном вызове; `issueInTransaction(t,input)` позволяет будущему доверенному оператору связать выдачу и проверенную оплату в одной транзакции. Блокируется принадлежащая владельцу строка персонажа, затем единственная запись; `issued`, `replayed` (тот же точный ключ), `conflict` (иной ключ для этого персонажа или ключ занят другим), `denied` или `invalid`. У конфликтов нет чужого ключа и никакой замены/переноса. Общая уникальность БД разрешает гонки между разными персонажами. Вызов не подтверждает наличие устройства, оплаты, тарифа, SIM или физической точки; не должен быть непосредственно доступен игроку. Не выдаёт деньги или предметы.
- `lookupContact(c,{owner,characterId},phoneId)` — внутренний точечный lookup только от уже выданной идентичности своего выбранного персонажа; self/unknown/unauthorized/unissued → `{code:'unavailable'}`, неверный input → `invalid`; чужое точное совпадение → `{code:'ready',contact:{phoneId,nickname}}`, где `nickname` — актуальные `first_name + ' ' + last_name` из канонической записи персонажа. Другой слот того же владельца — отдельный игровой персонаж. Offline допустим; нет owner/static ID, онлайна, каталога, prefix-search или финансовой информации. Этот API не является сохранённой адресной книгой и не предоставляет публичной возможности поиска.

## Проверка и следующая задача

`node --test test/phone-identity.test.cjs` — изолированный PGlite; повтор миграции, ограничения, точная выдача/replay/rollback, валидация, минимальный контакт и проверка владельца/слота. `REGAL_DISPOSABLE_PHONE_PG_URL=... node --test test/phone-identity-postgres.test.cjs` — отдельная **новая пустая локальная** PostgreSQL `regal_test` (guard `testConfig`), независимые соединения, гонки, reconnect; без переменной skip. Не использовать рабочую БД. Ручная приёмка GTA не выполнялась.

## Миграция 67 — сохранённые контакты

`prepareContacts(c)` явно применяет 67 после 64, под тем же migration lock. Адресная книга привязана к выданной идентичности; две FK к идентичностям (книга и цель), PK пары исключает дубликаты, CHECK исключает self. Пустая книга не требует записи до первого изменения и не создаёт телефон. Записи односторонние, без произвольных пользовательских подписей; ник читается из актуальной записи персонажа. Offline допустим, разные слоты — разные книги. Не расширяет точечный `lookupContact` до каталога игроков.

`listContacts(c,{owner,characterId})` возвращает `null` для чужого, неизвестного, невалидного или невыданного scope; иначе `{revision,contacts:[{phoneId,nickname}]}`. Один MVCC snapshot, детерминированный порядок по неизменному `phoneId` (C collation); максимум 100 контактов (техническая защитная граница этого внутреннего API, не утверждённая игровая вместимость). Нет owner/static ID/онлайна/пользовательской информации и нет записи при чтении. Превышение внутренней границы в хранилище считается ошибкой, не частичной успешной выдачей.

`addContact(c,{owner,characterId,targetPhoneId,revision})` / `removeContact(c,input)` принимают точную каноническую цель и наблюдённую ревизию книги (десятичная строка bigint, начальная `0`). В транзакции блокируется своя строка персонажа, заново проверяется его выданная identity. Добавление проверяет точный существующий target; удаление действует только на собственную сохранённую связь. Возвращают `added`/`removed` с новой ревизией, `exists`/`absent` с неизменной текущей ревизией, `capacity` (граница API или исчерпана ревизия), `stale`, `invalid` либо `unavailable`. Не возвращают чужие записи и не меняют их. Мутация и увеличение ревизии атомарны, ревизия не сбрасывается при удалении последнего контакта. Блокировка персонажа сериализует одновременные операции даже в пустой книге.

Ревизия — CAS-защита от повторной/устаревшей мутации, **не историческая квитанция**. Повтор успешной мутации со старой ревизией возвращает `stale`, даже после последующих add/remove. При неизвестном результате будущий адаптер должен читать текущую книгу; не повторять операцию автоматически с новой ревизией. Никакой публичной мутации, автосоздания, звонков или банковских функций.

Проверка `node --test test/phone-contacts.test.cjs`: PGlite (изоляция, порядок, актуальный ник, отказ self/unknown/duplicate, rollback и техническая граница). `REGAL_DISPOSABLE_CONTACTS_PG_URL=... node --test test/phone-contacts-postgres.test.cjs` — независимая свежая пустая loopback `regal_test` с guard testConfig, две PostgreSQL-сессии (CAS race, rollback, reconnect). Без переменной skip; рабочие БД запрещены.

## Миграция 70 — закрытые текстовые сообщения

`prepareMessages(c)` явно применяет 70 после 67 через общий migration lock. `sendMessage(c,{owner,characterId,recipientPhoneId,operationKey,text})` — только доверенный внутренний вызов: выбранный персонаж должен владеть выданной identity, адресат — точная другая выданная identity, offline допустим. Адресная книга не обязательна и не меняется, self запрещён. Серверный adapter (пока отсутствует) обязан выдать `message:<canonical lowercase UUID v4>` и сохранить точные условия до повтора; не принимать произвольный authority/ключ от клиента. Точная глобально уникальная запись связывает отправителя, адресата, текст и ключ. Блокировки обеих строк персонажей в числовом порядке до генерации ID; в одной транзакции сообщение и две приватные указательные записи диалога. Конфликт глобального ключа у другой пары не раскрывает данные. `persisted` + `{receipt:{id,timestamp}}` означает только сохранение, `replayed` — та же неизменная квитанция, `conflict` — несовпадающий ключ/условия, `unavailable` — недоступный scope/цель, `invalid` — неверный input. Нет статуса доставки, прочтения, присутствия, звонков или вложений.

Технический payload: 1–2048 UTF-8 байт, NFC, не только whitespace, допустим LF, отвергаются остальные C0/C1 controls и непарные surrogate. Ничего не обрезается, не переписывается; точные пробелы, LF и emoji сохраняются. Это не подтверждённый игровой SMS-лимит. SQL параметризован; будущий CEF обязан отображать как текст (не HTML), добавить ограничения частоты, защиту от спама/сессионных гонок и согласованную политику обработки контента до запуска.

`listHistory(c,scope,peerPhoneId,before?)` — только точный двусторонний диалог своего выданного персонажа, newest first, до 25 сообщений `{id,timestamp,text,direction}` и `nextCursor` (исключающая decimal bigint ID либо null). Чужому/невыданному/невалидному scope, self или невалидному cursor возвращает null; несуществующая или неизвестная пара для своего scope — пустой результат без поиска/перечисления адресатов. `listConversations(c,scope,before?)` — до 25 собственных диалогов с `{phoneId,nickname,message}` и `nextCursor`. Ник берётся из актуальной канонической записи собеседника. В обоих случаях последовательность по ID, timestamp сервера UTC (не уникальный порядок, часы могут измениться). ID выделяется после обеих блокировок, поэтому история одного участника упорядочена; новые сообщения не меняют уже пройденную более старую страницу истории. Список диалогов — live newest activity: новый текст может переместить диалог выше старого cursor; при новых событиях повторно читать голову, не считать страницы застывшим снимком. FK указателей и проверка пары при чтении не раскрывают сообщения другого диалога. Нет поиска текста/игроков, DB IDs владельцев, произвольного чтения ключей, UI, автосоздания номера, оплаты или bank coupling.

Проверка `node --test test/phone-messages.test.cjs` — изолированный PGlite, точные повтор/конфликт, отказ self/unknown/чужому, payload, история/направление/ник, bounded pages и rollback. Реальная независимая свежая пустая loopback `regal_test`: `REGAL_DISPOSABLE_MESSAGES_PG_URL=... node --test test/phone-messages-postgres.test.cjs` (guard testConfig; race/reconnect/privacy, без переменной skip). Не использовать рабочие БД.

Следом — закрытый trusted session adapter с one-shot server-issued operation key, throttling, rollback/lost-response handling, подтверждённой политикой выдачи и privacy. Существующие утверждённые макеты сообщений Figma `8z4A9iNKwJPKoIuTyQ2Maz` nodes 35:699, 35:742, 51:232 (список/диалог/compose) ещё не интегрированы. Нативная GTA-приёмка, CEF, номера/SIM и звонки не подключены; это не игровой релиз.

## Закрытая сессионная отправка (без миграции)

`createMessageSession({db,getSelectedIdentity,getScenario,now})` — доверенный серверный мост, не installer. `getSelectedIdentity` обязан возвращать каноническую ссылку `characters/session.selectedIdentity`; `getScenario` — отдельную непрозрачную серверную ссылку только при разрешённом живом сценарии телефона, уникальную на каждое открытие, не флаг из CEF. При закрытии/смене персонажа/смерти/quit будущий native adapter отзывает сценарий и вызывает `invalidate(player)`. Пока этот адаптер не установлен; нельзя считать его проверкой нативного контекста. Повторное появление старой ссылки запрещено; время monotonic server clock, при аномалии fail closed.

`issue(player,recipientPhoneId,text)` проверяет canonical payload, выдаёт серверный UUIDv4 operation key на 30 с, фиксирует точную цель, текст и авторитетные owner/character и ссылки (does not send; existence/ownership of issued phone identities is confirmed only inside the send transaction). Одна заявка на игрока; новый issue заменяет прежний. `send(player,key)` принимает только точный ключ своей заявки, однократно claims её, не принимает дополнительные поля и заново сверяет сессию/сценарий. Защитный cooldown 1 с отдельно на issue/send/recover на owner, максимум 256 недавно активных owner buckets, pruning при запросах, переполнение fail closed; одновременно максимум 4 обращения к БД глобально, одно на owner и игрока. Это технические bounds, не игровой тариф/правило SMS. Не сбрасываются при `invalidate` или переподключении в рамках этого процесса; не долговременный антиспам.

`sendMessageAt` оборачивает существующую транзакцию 70 (без дублирования мутаций), проверяет current до/после каждой ожидаемой SQL и до возврата transaction callback; revocation до этого момента откатывает сообщение и оба указателя. Если авторизация потеряна только после COMMIT либо результат БД неизвестен, мост возвращает `unknown`, не ложный успех или отказ; повтор claimed key не вызывает вторую мутацию. Отдельный `recover(player,key,recipientPhoneId,text)` только читает точное серверное сохранение по текущим owner/character, исходному key/target/text; не принимает owner от игрока, сверяет current и epoch после await и ограничивает pending/rate так же. `settled` — только доказательство сохранения; при отсутствии/конфликте/чужом ключе/утрате контекста — `unknown`, отсутствие записи не доказывает отказ. Сохранять только точный изначальный intent для осознанной сверки, не повторять отправку автоматически; будущий вызывающий код обязан изолировать pending от разных персонажей. Никаких вымышленных unread/read/delivery status.

`node --test test/phone-message-session.test.cjs` — PGlite + doubles: одноразовый ключ, exact recovery, смена ссылки/сценария, expiry/clock rollback, SQL boundaries, rollback обоих указателей, lost COMMIT, pending и rate cap. Существующая PG fixture `test/phone-messages-postgres.test.cjs` (`REGAL_DISPOSABLE_MESSAGES_PG_URL`) дополнена откатом после insert и exact recovery после симуляции lost COMMIT. Следом — только durable proof для unread/read с owner-scoped monotonic marker и без фиктивного статуса; dialable/SIM/оператор/native/CEF ждут настоящих требований/приёмки.

## Миграция 76 — приватное подтверждение просмотренной части диалога

`prepareMessageReads(c)` явно после 70, общий migration lock. Добавлен составной UNIQUE `(id,sender_phone_id,recipient_phone_id)` для FK: `regal_phone_message_reads` хранит одну пару `own_phone_id,peer_phone_id`, связанную с реальным собственным диалогом, и `seen_message_id` только фактического входящего сообщения от этого собеседника этому получателю. Прежде существовавшая переписка не считается прочитанной автоматически. Нет массовой проставки, claim от отправителя, времени чтения, уведомления, двойных галочек или статуса доставки.

`markSeenAt(c,{owner,characterId,peerPhoneId,messageId},current)` — внутреннее подтверждение получателя. Будущий доверенный session adapter должен связать `current()` с той же выбранной identity, точной открытой парой и реально представленным high-water mark (явное подтверждение границы входящих сообщений до ID включительно, а не произвольный клиентский ID или факт доставки). Сам факт хранения/открытия списка не доказывает просмотр, этого native/CEF адаптера пока нет. Проверки scope/канонических bigint ID, действующего собственного персонажа/identity, существующего входящего сообщения и его текущего thread. В транзакции только блокировка своей строки персонажа, совместимая с числовым порядком отправки 70 (не брать второй character lock). UPSERT двигает маркер только вперёд, старый/повторный точный ID не сбрасывает более свежий. `advanced`/`unchanged` с `seenThrough`; `unavailable` для чужого/self/исходящего/несуществующего; `invalid`/`denied` при недействительном или отозванном контексте. Guard до/после всех awaited SQL и перед возвратом успешного callback, revoke откатывает; неизвестный COMMIT/утрата контекста после транзакции → `unknown`; восстановление только приватным чтением актуального маркера. Не приписывать фактическое прочтение каждого предыдущего сообщения человеку: это только подтверждённая граница просмотра, которую должен достоверно передать будущий адаптер.

`readUnread(c,scope,peerPhoneId)` — только точный существующий собственный thread, иначе null; `{seenThrough,unreadCount,unreadOverflow}` с `seenThrough:null` при отсутствии маркера. Учитываются **только входящие** после границы, включая вновь поступившие; отправитель не видит маркера получателя. `unreadCount` точен до 100, выше — 100 с `unreadOverflow:true` (технический bound, не игровой UI-тариф). Индекс 70 по sender/recipient/id и `LIMIT 101` ограничивают число сканируемых входящих записей на диалог. Нет общего неограниченного счётчика. `listUnreadConversations(c,scope,before?)` — приватный newest-activity keyset до 25 собственных диалогов, `{phoneId,nickname,lastMessageId,seenThrough,unreadCount,unreadOverflow}` и `nextCursor`; прежде счётчиков выбирает максимум 26 thread rows, одна MVCC snapshot. Живой список может перемещать новые диалоги выше старого cursor, следует перечитывать голову. Обычная история/квитанции 70 не меняются. Не интерпретировать zero как отправительский read/delivered статус.

`node --test test/phone-message-read.test.cjs` — изолированная PGlite: foreign/outgoing/self rejection, monotonic/replay, новое incoming, rollback/lost COMMIT, bounded counts/keyset. Существующая independent PostgreSQL CI fixture `test/phone-messages-postgres.test.cjs` (fresh `REGAL_DISPOSABLE_MESSAGES_PG_URL`) расширена гонкой двух marker updates с новым incoming, rollback/recovery и независимым чтением. Никакого публичного/native/CEF/SIM запуска. Следом — только закрытый session view proof (точная видимая граница и lifecycle), затем проверка UI-статусов по утверждённым макетам и реальная GTA-приёмка.

## Закрытое доказательство просмотра страницы (без миграции)

`createConversationView({db,getSelectedIdentity,getScenario,now})` — внутренний мост, не remote/CEF installer. `getSelectedIdentity` — стабильная каноническая ссылка выбранного персонажа, `getScenario` — уникальная на каждое открытие доверенная серверная ссылка текущего разрешённого **диалога** с `peerPhoneId`. Не восстанавливать старые ссылки после смены scope/диалога/смерти/quit; отзывать scenario и вызывать `invalidate(player)`. `open(player,peerPhoneId)` сверяет exact peer из scenario, читает только собственную newest history page (25) и отдельно актуальный собственный unread snapshot (это два чтения, не единый атомарный UI snapshot). Нет thread/пустая история → unavailable, не фиктивный разговор. `older(player,viewId)` читает только точный ранее сохранённый сервером `nextCursor`, не принимает произвольный ID/cursor от клиента. Каждая страница получает случайный opaque view ID на 30 с, фиксирует входящие ID из серверной страницы приватно (DTO не влияет на доказательство), заменяет прежний view. Чтение страницы **никогда** не меняет marker.

`acknowledge(player,viewId)` — одноразовый явный вызов доверенного адаптера **только после фактического полного предъявления и подтверждения всех входящих bubble данной страницы**. Не вызывать при загрузке, открытии списка, прокрутке без подтверждения, частичной видимости или по недоверенному remote. Не принимает произвольный message ID. Из замороженной страницы берётся максимальный входящий ID; `provePresentedBoundary` проверяет точный существующий входящий в текущем собственном диалоге и bounded prefix от текущего durable marker до выбранной границы. Считываются максимум 26 фактических incoming ID, каждый из них обязан присутствовать в подтверждённой странице. При пропуске любого старшего непрочитанного → `gap`, без мутации; newest page сама по себе не означает mark-all. Нет входящих → `no-incoming`, уже подтверждённая граница → `unchanged`. Подтверждать старые страницы последовательно и заново читать страницу после изменения границы. Позднее пришедшие сообщения имеют больший ID (recipient lock 70), не попадают в старое доказательство; конкурентный marker может только сократить prefix. При `proved` используется существующая guarded 76 транзакция `markSeenAt`, никакой новой записи или отдельной политики прочтения.

Guard точной selected identity/scenario/peer/view/TTL проверяется перед и после каждого awaited чтения, SQL изменения и callback/COMMIT. Revocation до callback откатывает, unknown COMMIT не считается успехом; `recover(player,viewId)` только читает собственный marker: `settled` означает, что он достиг уже доказанной границы, не историческая квитанция о конкретном вызове. При отсутствии доказательства/недостигнутой границе → `unknown`, без auto retry. Потерянный/просроченный/заменённый view не восстанавливается из клиентских данных; после нового легитимного открытия актуальный unread snapshot показывает текущее durable состояние. Смена scope не раскрывает старый ответ. Технические bounds: один view на player, четыре DB pending глобально и один на owner/player, 1 с отдельные read/ack/recover cooldown на owner, максимум 256 активных rate buckets, monotonic clock fail closed, не долговременный антиспам.

`node --test test/phone-conversation-view.test.cjs` — PGlite + doubles: без автоматической отметки, no arbitrary ID/cursor, frozen page, пропуск 26-го старого incoming, явное подтверждение более старой страницы, new arrival, expiry/close/session replacement, rate/concurrency, rollback/lost COMMIT, scoped read-only recovery. Существующий `test/phone-messages-postgres.test.cjs` (`REGAL_DISPOSABLE_MESSAGES_PG_URL`) дополнен проверкой gap/paged proof и нового incoming после снимка. Без новой миграции. Approved Messages A (blue dot) — только визуальный handoff, никакого публичного UI, SIM/номеров, sender delivery/read или native активации. Следом closed runtime integration только с достоверным фактическим ACK UI/lifecycle, отделить просмотр от загрузки и проверить в GTA.

## Private phone lifecycle handoff (no event registration)

`createPhoneLifecycle({db,getSelectedIdentity,getPlayerGeneration,isPhoneAllowed,hasPresented,now})` consolidates the existing `createMessageSession` and `createConversationView` behind a private server-side boundary, not a native/CEF installer. The future actual host must supply `characters/session.selectedIdentity`, a unique live player lifetime reference from the host, a true-only check of current native phone availability and a trusted presentation verifier (below). There is **no permissive default** for these callbacks, no claim that GTA currently supplies them, and no public event. Generation/identity references and eligibility must be revoked on quit/death/character or control/focus transition as appropriate; a previous reference must never be recycled. During a pending open before a handle is returned, the host must revoke eligibility or generation upon native close. Every later call validates the same references and exact owner/character, and stale async responses may not be published to a replacement context.

- `open(player)` checks issued identity in the DB, bounded 8 s observation; returns an opaque server object `handle`. An unissued phone does not open or create identity. `close(player,handle)` closes only that exact current lifetime. `select(player,handle,targetCapability)` uses the strict observed-relation target acquisition below; raw peer IDs are no longer accepted. Creates fresh opaque `conversation` capability and internally owned immutable scenario for that exact peer. Explicit switch revokes the old conversation, including pending selection; `leave(player,conversation)` closes only this exact selection. Old close/leave/ticket/intent references do not affect a new session even for the same owner/peer. No public phone number or SIM assumptions.
- `read(player,conversation)` / `older(player,conversation,ticket)` wrap the owned history and unread snapshot. Result contains a server-side opaque `ticket`, DTO messages, `hasOlder`, unread; not internal view ID. The ticket is a reference kept strictly in trusted server/host code, **never serialized or reconstructed from an event**. Older uses only server-retained cursor. Reading does not acknowledge. A new view replaces previous ticket.
- `acknowledgePresented(player,conversation,ticket)` requires that exact current unclaimed ticket **and** `hasPresented(player,ticket,frozenPageProof,selectedIdentity,playerGeneration)===true`. The immutable proof contains original server DTO rows and exact peer; mutating returned DTO cannot change it. Actual host must attest that every incoming bubble of that exact page was presented and explicitly accepted in the current live UI. A client boolean/JS "rendered" ping, fetched page, auto-open, partially visible messages, guessed message ID, or opaque ticket copied into client event is not proof. No native presentation verifier has been implemented; doubles only test the contract. Existing 76 contiguous prefix proof and guarded commit remain authoritative, gap/new arrivals remain unread. `recoverView` is scoped read-only, unknown after lost COMMIT or replacement is not a fake success.
- `issueMessage(player,conversation,text)` / `sendMessage(player,conversation,key)` / `recoverMessage(player,conversation,key,text)` are separate from view ACK and always bind the current peer from the private scenario (no arbitrary owner/recipient argument on send). Old one-shot intent is revoked on any leave/switch/close. Existing send guards and exact scoped recovery remain unchanged. No automatic mutation retry.

Combined wrapper admits at most 4 DB operations globally and one per owner/player (across opening, selection, read, send/ACK/recovery); additional owner-bounded 1s open/select cooldown and max 256 buckets, existing child view/send cooldown/TTL remain. The trusted host still must implement native focus/liveness, presentation verification, bounded event ingress, and actual callbacks before exposing anything. This foundation intentionally does not implement contacts UI, public lookup or new visual states, and does not claim a completed GTA flow. Approved editable [Messages A blue unread dot](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=5-314) and [Contacts B bottom card](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=11-314) are handoff references only. Next private contact-book lifecycle/CAS adapter and verified actual native/CEF presentation, no player directory, fake delivery or SIM activation.

`node --test test/phone-lifecycle.test.cjs` — PGlite + authoritative doubles, exact opaque lifecycle handles, revoked pending selection, no auto ACK, required trusted frozen proof, stale close, generation replacement, exact peer send/recovery, lost COMMIT and shared pending bound. No migration or CI configuration changes; actual GTA verification remains pending.

## Closed Contacts B lifecycle / CAS (no migration)

The same `createPhoneLifecycle` now has mutually exclusive contacts and conversation modes; phone lifetime remains tied to the same issued identity / owner / selected character / native generation / live eligibility. `openContacts(player,phoneHandle)` explicitly switches mode, revokes previous conversation/tickets/intents and reads only the own existing contact book. `leaveContacts(player,bookHandle)` affects only that exact current book; switching/close invalidates all its snapshot/row/intent references, and stale callbacks cannot close or mutate replacements. `refreshContacts(player,bookHandle)` is read-only reconciliation, replacing the last snapshot. Both return `{code:'book',book,snapshot,revision,contacts:[{phoneId,nickname,row}]}` with the current canonical nickname and stable existing domain order. Read bound 8 s, snapshot/intent bound 30 s; `book`, `snapshot`, `row` and mutation `ticket` are opaque server object references, never remote/CEF serializable or reconstructed. Search/filter for approved Contacts B must be local to the current own book, not a player directory.

`offerAdd(player,book,snapshot,proof)` now accepts only the transferred, exact own-thread add proof described below; former external resolver injection is not used. No native acquisition, arbitrary raw target or name lookup. Private relation lookup verifies the exact target and canonical nickname, and proof remains bound through mutation. `offerRemove(player,book,snapshot,row)` accepts only the actual opaque row of that current frozen snapshot; returned DTO mutation cannot alter the target. Both produce one replaceable opaque ticket bound to observed exact revision/operation/target, not a client-provided revision. `applyContact(player,book,ticket)` consumes the exact intent once; any mutation attempt requires fresh list before another intent (including stale/unknown); no auto retry with a new revision. The existing 67 CAS/ownership/target/duplicate/capacity rules remain definitive.

`mutateContactAt` wraps the existing CAS transaction, guard before/after every SQL and final callback, then post-COMMIT. Revocation inside the transaction rolls back revision and relation; DB ambiguity/lost scope after COMMIT → `unknown`; duplicate claimed ticket cannot invoke another mutation. Read-only refresh shows current book, never historical receipt or proof that this exact attempt committed. Shared global max4 DB pending, one per owner/player across phone operations; owner-bound 1 s contact read/offer/apply cooldowns and existing bounded rate table, monotonic fail closed. Proof remains scoped and bounded until consumed/revoked. Actual native/CEF events, trusted target acquisition, verified focus and user-visible Contacts B bottom card still pending; no public call, real number/SIM, player directory, bank or new UI. Existing Messages A lifecycle is preserved.

`node --test test/phone-contact-lifecycle.test.cjs` — PGlite + doubles: exact target proof/row provenance, CAS and stale scope/mode invalidation, expiry, guard rollback, lost COMMIT refresh, no reapply. Existing real PG `test/phone-contacts-postgres.test.cjs` (`REGAL_DISPOSABLE_CONTACTS_PG_URL`) extended guarded DELETE rollback and unknown COMMIT/read-only refresh in isolated fresh database. No migration, GTA acceptance pending.

## Closed target acquisition (observed own contact/thread only)

The former externally injected `resolveContactTarget` path and direct `select(...,peerPhoneId)` are intentionally superseded in this private lifecycle; they cannot authorize a native interaction or arbitrary peer. No actual native player-to-player acquisition has been verified. The only supported sources are a current own saved contact row or real own message thread with a matching persisted message pointer. The private `readRelatedTarget` query checks exact caller owner/character/issued identity, exact target issued identity, actual saved relation or thread and message pair; it is not a generic directory/lookup endpoint.

`openThreads(player,phoneHandle)` switches to an own recent-conversation source page (25 rows; current canonical nickname and actual latest text); `olderThreads(player,list,snapshot)` uses only the previous exact server cursor. Each page has opaque server-side `list`, `snapshot` and `row` reference; no caller cursor, static player ID or arbitrary target. `leaveThreads` only closes the exact current mode. Existing Contacts B `openContacts` produces its own observed book snapshot and row references. `targetFromThread(player,list,snapshot,row)` / `targetFromContact(player,book,snapshot,row)` accept only an exact currently observed private row (not serialized/refabricated references or a mutated DTO), issue an opaque `target` bound to exact selected identity/player generation/phone lifetime/source snapshot and peer, expiring with source (30 s). One replaceable target per scope; closing, switching, refresh, expiry or clock/session loss revokes it; owner rate 1 s, shared pending bounds. No player search, phone numbers, arbitrary names or native interactions.

`select(player,phoneHandle,target)` consumes this exact capability in a mode switch and rechecks the actual relation through scoped SQL before creating any conversation scenario. Deleted saved relationship → unavailable; a peer observed in existing durable history remains valid even if not saved as contact. A transferred **thread** capability can instead be consumed by `openContacts(player,phoneHandle,target)`, producing a new opaque `addProof` attached to that fresh observed own-book snapshot and original target expiry. `offerAdd` accepts only this new proof, verifies exact existing thread relationship again, then issues the normal guarded revision CAS ticket for that peer. No raw target, external resolver override, or new directory. `refreshContacts` drops add proof (no automatic retry); `offerRemove` remains own observed row. A capability is not a number, recipient address, permission to add another player, or historical receipt. Existing send/ACK/recovery guards still apply. These exact internal source references must be retained server-side by the eventual host. No CEF integration, arbitrary player IDs, SIM/calls or native callback invented.

`node --test test/phone-target.test.cjs` and existing lifecycle/contact lifecycle tests: exact observed source, cross-owner/foreign/fabricated row refusal, DTO tamper, deleted relation, transfer to Contacts B, removal/replacement/expiry/generation, no injection of resolver. Existing PG messages fixture `REGAL_DISPOSABLE_MESSAGES_PG_URL` checks actual exact relation query. No migration. Next real verified native focus/target acquisition (if owner specifies permitted in-game mechanism) and trusted presentation, approved design only; actual GTA not yet tested.

## Closed phone Garage A ownership read (no migration)

Approved editable [Garage A nine-state handoff](https://www.figma.com/design/CApoyT6FdYcz6ui57i1HCP?node-id=14-314) — visual reference only. The existing `createPhoneLifecycle` gains a mutually exclusive `openGarage(player,phoneHandle)` mode, `leaveGarage(player,garageHandle)`, read-only `refreshGarage(player,garageHandle)`, `nextGaragePage(player,garageHandle,snapshot)` and `inspectGarageRow(player,garageHandle,snapshot,row)`. Opening/switching/closing revokes previous contact/thread/conversation/garage scopes; exact stale handles cannot close new modes. Selected identity, active issued phone, actual player generation and live phone eligibility are required throughout. The same global max4 DB pending and one per owner/player, owner-bounded 1 s garage read/inspect cooldown, 8 s monotonic read deadline, 30 s observed snapshot expiry; no new background polling. The host must revoke eligibility on actual native context loss.

`garage-read.js` imports **only** existing `vehicles/ownership.listOwned/readOwned` read methods, uses their already prepared schema 46, never prepares/migrates/creates vehicles or instantiates another garage lifecycle. The owner-scoped list returns only current selected character's personal vehicles, max 25 in existing increasing owned ID keyset order. `nextGaragePage` uses only the server-retained exact cursor from that own page; `refreshGarage` starts from first page. Return `garage` with `garage/snapshot` opaque references, `vehicles:[{row,model,label,registryState,routeEnabled:false,deliveryEnabled:false}]`, `hasMore`. Each row token is a server reference to a frozen canonical actual owned ID/model, **not** a remote ID; raw vehicle ID, native handle or cursor is not exposed or accepted. Detail performs fresh owner-scoped `readOwned` for that exact private row, stale/deleted/mismatched data fails closed, returned mutable DTO cannot alter bound id/model. Only real catalog model and label; model variant/version, manufacturer, category, thumbnails/assets, position, parking location or vehicle price are not available from this domain, not invented. Valid own empty page is `garage` with `vehicles:[]`; missing/unprepared schema, SQL failure, invalid ownership DTO or unknown scope never means empty. Lost live context/deadline is denied with no stale data.

Optional `readGarageRegistryState(owner,characterId,ownedId,player,selectedIdentity)` may await the real **same dedicated world** `vehicles/session.readOwnedRegistryState` (see native host below) (no duplicate registry); read only on already-owned row, before/after guarded context. Its existing `stored`/`active`/`busy`/`unavailable` states describe only registry state, **not actual GTA parking/location, continuous physical presence, engine/driver or routing entitlement**. Missing, thrown or unexpected projection (including `parked`) → `registryState:'unknown'`. The garage installer exposes only a private read-only verified method; the native host below wires it only when explicitly supplied. This adapter does not assert native acceptance or infer stored from absence. No `spawn`, `return`, route, delivery or garage transfer methods; `routeEnabled` and `deliveryEnabled` explicitly false until actual trusted native and owner-confirmed parking/delivery semantics, approved design and GTA acceptance. No company/job/service ownership, bank, SIM or public CEF/remote/boot.

`node --test test/phone-garage.test.cjs` — PGlite actual owner/catalog/record store, same existing vehicle lifecycle projection with native doubles, personal/slot isolation, 25-keyset and private refs, invalid/unknown status, no DDL/empty conflation, expiry and live context revoke. Existing vehicle owner scoped tests remain unchanged. No storage mutation or migration added, no actual GTA run. Next actual verified same-world state/native location and entitlement inputs (if owner specifies), then approved Garage A CEF with real visible actions only.

## Private native host and actual same-world Garage registry (no activation)

`createNativePhoneHost(mp,{db,garage,getIdentity,getFocusLease,canUsePhone,hasPresented,nativeReadAccepted:true,now})` is a narrowly installed **private** host, not boot/CEF/public remote integration. Explicit accepted native reads required; no permissive default. `getIdentity` must be canonical server `characters/session.selectedIdentity`; `getFocusLease` must come from the actual owning focus system, a unique opaque reference only during a currently authorized phone focus lease. `canUsePhone` is an explicit trusted native/host eligibility verifier (strict true); actual eligibility/location/focus/presentation policies are not provided here. `hasPresented` remains exact trusted whole-page proof from actual UI host, not a client boolean. Native player identity/exists, numeric ID + exact pool object and positive health are checked before/after lifecycle operations via guarded current provider. Open binds a fresh opaque generation to exact selected identity and focus lease; one explicit phone lifetime, no implicit issue, stale handles cannot operate on replacement. `invalidateFocus(player,lease)` only revokes the exact current lease (including pending open); old focus close cannot affect fresh lease. New open requires a fresh lease after revocation; `invalidate(player)` is for real owning selection/teleport transitions, not a remote. The owning focus system **must** call exact lease invalidation when loss occurs between samples. No invented native focus callbacks; actual verified focus/presentation source integration remains pending.

Registers only existing native lifecycle names `playerStartEnterVehicle`, `playerStartExitVehicle`, `playerEnterVehicle`, `playerExitVehicle`, `playerDeath`, `playerSpawn`, `playerQuit` (same lifecycle names as the existing private station host). Start/finish revoke the phone view; pending vehicle transition blocks a new open until observed completion/spawn, not an assertion that phone is generally permitted/prohibited in a vehicle. Death/quit revoke, spawn enables only a new explicitly authorized open; retired native player object never reused. `dispose()` removes exactly its own registered function instances, leaves existing garage/job handlers, and disables all pending guards even if callback removal fails. One host per events surface. Tests use actual installer/lifecycle with native doubles, **not** actual GTA or native focus validation.

Coordinated narrow private method `vehicles/session.js` → `garage.readOwnedRegistryState(player,identity,ownedId)` uses its existing dedicated-world lifecycle; only awaits already-existing garage initialization (never calls lazy preparation itself). If installer hasn't initialized or identity/context/owned row cannot be verified, returns null (unknown). Before/after existing initialization and exact owner-scoped `readOwned`, verifies same selected identity reference and owner/character via `getContext`, no quit/retired player; projects existing `stateForOwned` twice around final identity check. No public event, action, state mutation, capability, raw result/coordinates or native location. Phone host binds this actual method to its own observed player/identity/owned row and rechecks the phone focus/generation after awaited projection. Page reads remain bounded 25 rows / 8s, each optional async status re-verifies actual ownership without new schema/DDL and fails closed on host loss. Missing same-world garage method/initialization → registry unknown (not stored). Existing sync verified projection only remains supported for independent tests/internal dependencies. `stored/active/busy/unavailable` mean registry state only, no proof of exact actual parked vehicle, native position, delivery, route or entitlement. Route/delivery continue disabled. No CEF/public activation or actual SIM/number.

`node --test test/phone-native-host.test.cjs` — disposable PGlite, actual existing garage installer + native doubles: no lazy prepare from phone read, real same-world registry active from existing spawn fixture, exact owner/foreign row and selected identity loss, focus revoke during SQL/registry await, recycled player pool ID, transitions/death/quit, stale lease, disposal isolation; existing vehicle-session/garage-snapshot/phone regressions. No native acceptance or live server test. Next real trusted focus/presentation implementation + actual accepted GTA verification, owner-confirmed route/park/delivery policy if requested, then approved visuals only.

## Private Garage A CEF presentation slice (no boot/activation)

`client_packages/regal/phone/` implements the approved 410×864 phone shell (source Figma `8z4A9iNKwJPKoIuTyQ2Maz` lock 35:71, desktop 35:118, original Garage 35:846/920 and category frames), with approved Garage A final handoff `CApoyT6FdYcz6ui57i1HCP` 14:314 and contract 14:763. Original six category icons/card/shell layout; detail status inline **below** selected real owned row. Neutral thumbnails because no authorized real model-to-photo runtime mapping is supplied. No fixture vehicles, fake time/weather/5G/SIM/battery/notifications, parked/position, model variant or invented manufacturer. Other apps/categories are inert (personal only); page refresh/next and own-row detail are genuine read actions. No route/delivery/payment/native controls or remote events. Empty only confirmed list, unknown distinct. Shell placement right/bottom is a private scaled preview placement, original Figma contains handset frame only, native placement/focus still needs acceptance. 48 local exact Figma static SVGs downloaded from context (home app icons and final Garage categories; no dynamic car photos); unknown dynamic calendar/time/weather removed or neutral, actual data integration pending. Inter reused from existing font CSS. Figma context and screenshots inspected; independent browser fixture visual PASS, no local Chromium download.

`createGaragePresenter({host,player,current,emit,now})` is a private per-browser host adapter. Host is current `createNativePhoneHost` or trusted equivalent existing lifecycle (private read contract); actual selected identity/focus lease current callback is mandatory from owning host, no permissive default. `start()` uses existing issued phone open, emits bind and immutable state. Transport `emit('bind',generation)` / `emit('state',generation,state)` / `emit('hide',generation)` must be wired by trusted native browser owner only to local `regal:phoneUI:bind/state/hide`, serializing state as JSON (no public route). CEF emits local `regal:phoneUI:action(generation,seq,action,index?)` only; future owning integration forwards strictly to its current presenter, no remote registration included. `action` exact current generation and sequence, bounded index mapped only to frozen host opaque row on current page; never serializes ownership ID/owner/row/snapshot or cursor. `start` one lifetime; `pulse`/`invalidate` mandatory on actual focus/identity loss (and host close) before exposing browser; late responses suppressed, no auto retry or mutations. Read-only list/detail snapshot display TTL 8s; CEF expires to unknown and server rejects stale inspections. Trusted host still must confirm actual modal focus/presentation, local CEF binding, event ingress and native GTA; no fake verified focus and no boot/bundle/feature flag changes.

`node --test test/phone-presenter.test.cjs` covers private generation/revision and row index, malformed/unsupported action flags, stale expiry, revoked pending results, actual PGlite issue+ownership+lifecycle read, local assets/no fake data. `tools/check-phone-visual.py` — synthetic browser harness, 1920×1080 / 1280×720 / 1366×768 / 2560×1080, 7 states ×4 screenshots (`REGAL_VISUAL_OUTPUT`, `REGAL_CHROMIUM`). No live server/native needed. Local Chromium unavailable; [CI run 51834821525](https://github.com/eduardovich1909/server/actions/runs/51834821525) 28 PNG, designer compared all 7 1080p states + five other resolutions to approved Figma, PASS. [Corrected combined run 51835388649](https://github.com/eduardovich1909/server/actions/runs/51835388649), code head d7dbff95eb765edfe055a45772933b05cf3d604e, artifact 17866764186 SHA256 7674732b8efa21867b8c522277e47fb2f54d30e4560e6b2ec413b0f8b3a8f9a2: all 28 PNG exact byte matches to reviewed screenshots. Root checked representative states. No actual GTA focus/runtime acceptance. Garage route/delivery and public activation remain disabled.

### Messages A private read-only CEF slice (03:00)
The approved 410×864 common shell now has a private Messages A list and
dialogue using the same single presenter as Garage. Figma approved handoff:
`CApoyT6FdYcz6ui57i1HCP` 5:314, 5:317 (list), 5:384/427 (dialogue),
5:672 (contract). No actual time/network/battery/number fixtures.
The selected native host needs the actual issued-identity/focus contract;
the browser receives only canonical nickname, exact persisted text/direction
and UTC timestamp, a verified unread dot, bounded paging flags and an
8-second local view lifetime. The two bounded owner-scoped SQL reads match
unread proof to exact peer + latest message ID; unmatched proof remains
unknown (no blue dot claim). No row IDs, cursors, tickets or operation keys
cross this private boundary. Focus/identity change or close invalidates
the lifetime. History is displayed oldest-to-newest within each page.
Search, new recipient and composer/send are disabled: neither actual
whole-page presentation/explicit acceptance evidence nor a trusted native
composer/receipt bridge is wired. Browser rendering does not acknowledge
read markers; outgoing green means an existing persisted message, not
delivery/read. No native event/remote/boot registration, new migration,
feature activation or simulated message is added.
Synthetic browser matrix: existing 28 Garage/shell captures plus
20 Messages list/dialogue/loading/empty/unknown captures, 4 viewports;
check avatar bounds, exact dot count, disabled send and opaque actions.
Visual follow-up to read-only Messages A (5:466/501/536): distinct
empty/loading/unknown status blocks retain the approved 21px/14px centered
hierarchy and disabled search/compose slots; loading/unknown dim the slots.
Only unknown offers the centered read-only refresh action. Empty copy
does not invite an unsupported new recipient flow. Browser fixtures verify
scaled title/subline/refresh geometry, dimmed controls and exact refresh event.

### Contacts B private presenter/CEF (04:00)
Approved Figma handoff `CApoyT6FdYcz6ui57i1HCP` 11:314 / 11:903,
11:315/364/404/446/492/534 and 11:576/634/699/759/819/861. Same exclusive
private shell/focus lifetime as Garage and Messages. A current own book
snapshot (bounded 100) projects only exact canonical nicknames; browser
search never leaves the saved list and preserves original observed row
indices, even when filtered. No owner/phone IDs, revision, snapshot, CAS
ticket, numbers or directory reach CEF. The generic unavailable own-card
label is not a profile claim. Tapping a saved row opens the explicit
bottom removal confirmation. A trusted owning host may call
`offerContactFromThread(generation,seq,index)` on the actual current
observed thread page to transfer its exact capability into a confirmed
add sheet. This method is deliberately **not** routed through the CEF
action dispatcher; no actual native initiation is installed. The plus
button offers the approved explanatory unavailable screen and Done only.
No arbitrary client peer or first-contact lookup.

Apply is one-shot only after explicit confirmation and exact current
generation/sequence; underlying lifecycle guards the observed CAS through
SQL/COMMIT and selected identity. Pending prevents second requests;
cancel never applies. Known successful result is followed only by a
fresh read, never local optimistic list editing. Stale/unknown displays
the approved recovery bottom sheet with a dimmed explicitly historical
snapshot (bounded 8 seconds) and only read-only refresh or cancel.
Unable to read the current list is not empty or a historical receipt.
All native focus activation, actual add initiation, SIM/number/calls and
public remotes remain disabled. No migration.
Tests: `node --test test/phone-presenter.test.cjs test/phone-contact-lifecycle.test.cjs`
includes genuine PGlite issued peers/thread transfer/confirmed add,
cancelled remove, actual remove, unknown recovery with no replay.
Synthetic `tools/check-phone-visual.py` adds 56 Contacts captures (14
states × 4 viewports) while keeping 48 prior Garage/Messages captures;
search has no outgoing request and filtered index maps to exact original
row, sheet geometry, pending and recovery controls are checked. Local
Chrome is unavailable; coordinator runs the actual Chromium matrix.

### Messages A private composer and exact send recovery (05:00)
Approved handoff `CApoyT6FdYcz6ui57i1HCP` 5:573/605 (compose),
5:427/384 (pending/unknown), 5:637 (confirmed empty), 5:672 contract.
The existing native-host/lifecycle/presenter requires a current trusted
issued owner, focus generation and actual observed own related thread.
An existing selected latest conversation may accept explicitly entered
canonical NFC text (existing 2048 UTF-8 byte technical limit, LF allowed,
no trimming/rewriting). The actual server issues its private key and
sends exactly once; browser sends only text, never key/peer/identity.
A trusted owning host can call `composeFromThread(generation,seq,index)`
on a current observed thread (not an action dispatcher event); the
unverified compose screen cannot type/send or query a public recipient.
No new first-contact mechanism, native registration or activation.

Pending/unknown bubbles are neutral and lock composer/navigation (close
still revokes scope). Unknown retains only the original exact server
key/text for scoped **read-only** recovery; no resend, absent receipt
stays unknown. A positive exact persisted/settled receipt authorizes a
green outgoing bubble, not delivery/read or a claim of complete fresh
history. Explicit read-only refresh replaces the bounded prior history
+ receipt projection. Older-page send is disabled until fresh latest
read. Timed-out history clears while unresolved text remains locked to
the same live conversation. Definitive pre-write refusal requires a
fresh read before a new explicit send. Close/reconnect discards the
presenter intent and does not replay; cross-focus/restart recovery of
that private intent is **not implemented**, no claim of durable retry
UX. Existing DB receipt remains authoritative. No automatic ACK, fake
typing/network/number/SIM, attachments, voice or public lookup.
Tests: actual PGlite canonical long Cyrillic/LF, lost COMMIT positive
receipt recovery, exact no duplicate, unread unchanged, scope loss;
presenter fixture absent receipt stays unknown and rejects re-send/key
injection. Browser matrix adds 32 captures (8 states ×4) to the prior
108; long text scrolling/byte bound, pending/unknown lock, exact event
and positive persisted green checked by coordinator Chrome CI.

### Durable message intent and exact host reconciliation (06:00)
Explicit additive `prepareMessageIntents(c)` applies migration 109 after
76. It introduces immutable original owner/character/issued sender,
exact related recipient, source, NFC text and server UUID key plus
private random attempt token. The DB has one pending per issued sender
and a global 64-pending technical bound (serialized reservation lock,
no expiry/eviction). The same deterministic sorted character locks as
existing sends/markers protect actual sender/peer identity and relation.
The host-side closure returns only a fresh opaque attempt after positive
reservation COMMIT; it consumes that attempt before the first send.
Concurrent/fresh closures cannot reconstruct it. A lost reservation
response may leave a pending row but never gives an attempt; no replay.

After preparation, **every new** `sendMessage` write must match an exact
pending original reservation/token, even through the previous internal
entry point (historical exact replay only remains read-only). Actual
current related source is rechecked in the same send transaction. New
message, both thread pointers and settlement with exact persisted row
FK commit atomically. Immutable trigger rejects edits/deletes, false
settlement or release with any linked message. Only the original
trusted definitive refusal returned by the guarded send, with proven
absence under the same character locks, can release; exception, scope
loss, absent receipt or unknown COMMIT never releases. A permanently
unconfirmed reserved row can block new sends until an independently
approved reconciliation policy exists; no timeout guessing.

`createPhoneLifecycle({...,durableMessages:true})` (also explicit
private native-host config) opts in with prepared migration, retaining
the existing synchronous issue and one-shot send contract; reservation
occurs before write in the guarded send, not on draft. Fresh
`recoverPendingMessage(player,conversationHandle)` is host-only,
requires a current actual selected owned conversation with exact
observed contact/thread relation and selected generation, bounded
rate/pending and live SQL/COMMIT checks. It accepts no raw peer/key/text
and only returns that selected peer's latest original pending text
(unknown, never persisted claim), released/none, or exact matched
settled text/receipt marked historical. A previous settled receipt is
not evidence an arbitrary latest UI attempt committed. Recovery makes
no write; missing receipt remains unknown. The original presentation
lock remains unchanged; fresh native/CEF discovery wiring and operator
handling of permanently unresolved intents are not installed. Legacy
private callers not opting in fail closed for new sends once migration
109 is prepared. No production boot/preparation, public remotes,
SIM/number/first-contact, delivery/read/ACK, or UI design changes.

Tests: `node --test test/phone-message-intents.test.cjs` isolated PGlite
reservation loss, write loss/transaction rollback, fresh selected
lifecycle reconciliation, foreign target, exact receipt, no raw send,
one-shot attempt, immutable history and proven original refusal. Extend
existing `REGAL_DISPOSABLE_MESSAGES_PG_URL node --test test/phone-messages-postgres.test.cjs`
disposable PostgreSQL suite with concurrent reservation/process reconnect,
lost COMMIT and immutable original terms; no new CI workflow.

### Fresh owner pending peer discovery and exact recovery (07:00)
Explicit `prepareMessageDiscovery(c)` adds migration 112 (indexed own
sender/owner/character latest intent lookup) after 109; the existing
partial unique pending index handles at most one unresolved row. The
fresh selected owner requests discovery with no peer, number, key, text
or target argument. Actual issued sender is scoped by owner/character;
pending takes precedence, else the latest *historical* own durable
intent. Original exact stored thread/contact source must still be
related, otherwise no target/name/text is disclosed. An inaccessible
pending intent remains unknown/unavailable and blocks new sends; an
inaccessible historical row is not a pending claim. No lookup outside
own stored relation, no first contact or directory.

`createPhoneLifecycle({...,durableMessages:true,messageRecoveryDiscovery:true})`
(and explicit private native-host config) adds a mutually exclusive
`openMessageRecovery(player,phoneHandle)` mode. Its opaque row and
discovery handle are bound to the exact original immutable intent,
selected owner and generation, bounded 8s reads/30s observed scope,
shared rate and pending budget. Switch/close/revoke/expiry invalidates
them. `recoverMessageRow(player,discovery,row)` only re-reads this
original row even if a newer intent now exists, rechecks exact original
source and immutable receipt fields; pending returns only its original
unknown text, never a receipt. Positive exact linked receipt returns
historical text/receipt without peer/key, and only that permits
`resumeMessageRecovery` into actual freshly related conversation
history. No new mutation, resend, release, fake ACK/read/delivery or
optimistic result. A permanently unresolved pending row still needs
separately approved policy.

Existing private presenter automatically discovers pending on Messages
open only under this explicit accepted host capability, reuses existing
approved neutral unknown/check visual and exact current saved draft.
When another attempted send is blocked by a durable pending intent,
discovery replaces the unsubmitted draft with the real original pending
row, not a fake new attempt. Positive receipt resumes actual server
history. Historical settled intents do not interrupt ordinary opening;
the owning trusted host can explicitly request `showMessageRecovery(g,s)`
on current home/list, not routed from browser actions. No visible new
screen, CEF markup/style, image, public remote, native activation or
boot changes. Existing 140 Chrome states remain unchanged.

Tests: PGlite `test/phone-message-intents.test.cjs` covers fresh exact
row, newer intent vs older observed receipt, foreign/stale/mismatched
row, actual selected lifecycle discovery and resume, pending original
text through fresh presenter, positive historical lost-COMMIT receipt
via trusted host, no duplicate or automatic ACK. Existing disposable
PostgreSQL suite `REGAL_DISPOSABLE_MESSAGES_PG_URL node --test
test/phone-messages-postgres.test.cjs` extends real independent
connections with pending priority, exact historical row recovery after
a new reservation, and foreign/other-closure refusal. No production
preparation. Native focus/display/actual GTA acceptance still absent.

### Private Garage A route request (08:00)
Closed integration with the existing vehicles `createOwnedVehicleRoute`
and actual same-world installer `withOwnedNativeLocation`. Default gate
off: `createNativePhoneHost` needs explicitly accepted
`nativeWaypointAccepted:true`, an actual accepted `placeWaypoint`
provider, separate trusted `hasGaragePresented` and
`hasRouteConsent` callbacks, exact current selected identity and actual
focus lease. Vehicle native-location acceptance is a separate gate;
unavailable location never dispatches a waypoint. No fake native
callback or public/client ACK, no raw coordinates/entity/vehicle IDs
cross CEF. Existing owner DB row/model and current inspection mint
only opaque server `routeInspection` bound to exact actual presented
vehicle projection, snapshot, row, current generation and lease.
Presentation/consent must be trusted evidence of the actual selected
detail and explicit request, remain current through pending (not a
browser assertion); rechecked at every transport guard. Nothing is
automatically routed simply by inspecting/read success.

The owning trusted host can invoke
`requestCurrentGarageRoute(generation,seq)` on the private presenter
after confirming the actual current detail; deliberately absent from
the browser action dispatcher. Lifecycle
`requestGarageRoute(player,garage,snapshot,row,inspection)` validates
all opaque references, bounds time, consumes the actual row once,
resolves server-only exact owned model/id and live focus to the existing
transport. Only exact positive accepted planar waypoint confirmation
and current scope permit closing the exact logical phone handle and
emitting its local hide. No invented route quality, arrival, delivery,
notification, or real GTA focus-release claim. The actual owning
native focus/transport callback wiring and game acceptance remain
uninstalled. Explicit close/focus revoke invalidates the in-flight
guard; late/malformed/void result remains unknown, no automatic
waypoint clearing or replay.

Unknown locks route mutations on the same native player object even
after refresh, focus replacement or same-process host replacement.
A new native player/process has no durable waypoint authority or a
claim old unknown cleared; no cross-process reconciliation yet. Read
refresh only reads actual personal ownership/registry, never proves
whether the waypoint was set. The user may close or navigate read-only;
no route retry. Actual provider acceptance is a separate prerequisite.

Existing approved Garage A handoff `CApoyT6FdYcz6ui57i1HCP`
14:711 (pending), 14:659 (unknown), 14:370 (unavailable), contract
14:763. Two new CEF states preserve actual handset/category/card geometry,
truthful route-point confirmation copy, pending disabled and unknown
read-only refresh; an expired prior card becomes the approved neutral
placeholder, not invented ownership. No visible route initiation
button is enabled. Existing 140 Chrome fixtures retained plus eight
pending/unknown captures (148 total), four viewports and exact action/
bounds/disabled/expired-card checks; coordinator runs Chrome CI.
Actual PGlite + existing installer native doubles in
`test/phone-native-host.test.cjs` verify owner-row/ticket proof, positive
accepted closure only, raw IDs/forged tickets denied, uncertain result
lock, read-only refresh, focus/host replacement and late revoked ACK.
No migration, no vehicle-domain edits or live GTA/native activation.

### Private Messages A actual-page acceptance and recipient marker (09:00)
Explicit opt-in `messagePresentationAccepted:true` on the private
lifecycle/native host enables the owning presenter's **host-only**
`captureDialoguePresentation(generation,seq)`,
`acknowledgeDialogue(generation,seq,ticket)` and
`recoverDialogueAcknowledgement(generation,seq,ticket)`. Capture is
only the exact currently supplied actual history page (immutable
chronological display DTOs, nickname, paging flag, opaque lifecycle
ticket); **it is not proof of rendering, scrolling, visibility or
acceptance**. The separately trusted existing `hasPresented` callback
must prove that entire exact page was actually presented and explicitly
accepted for that owner/generation/lease. It must remain stable evidence
through the guarded operation, not a consumed browser boolean. Neither
capture nor ACK methods are routed through the browser action dispatcher.
No IDs/peer/key/ticket go in CEF DTOs, no automatic ACK on emit, unlock,
open, scrolling, pagination, compose, receipt projection or send.
Only an actual history read mints a presenter page; any state/sequence
change, expiry, close, conversation switch or focus loss invalidates it.

The lifecycle combines the exact presenter page/lifetime guard with
actual trusted presentation/selected identity/generation at every
awaited proof boundary and before/after marker SQL and COMMIT. The
existing recipient-side monotonic contiguous-prefix proof remains:
the newest page alone cannot accept omitted older incoming messages;
explicitly present/accept older page(s), read latest again and explicitly
accept that fresh page. No implicit cumulative or mark-all claim.
Definite gap/accepted/unchanged/refused attempt is not replayed; if
presentation has not yet been proven, a later explicit actual acceptance
may use that still-current page. Unknown COMMIT locks further ACK of
that exact page and permits only its read-only `recoverView` marker
check (positive seen-through proof only; absent remains unknown).
Host receives sanitized codes only, no raw marker or message IDs.
Navigating away discards old page recovery authority; the fresh own
thread list re-reads authoritative unread proof and only then updates
the approved blue dot. This is **recipient-side** evidence, not a
sender-visible delivery/read receipt.

Tests: `test/phone-lifecycle.test.cjs` actual PGlite 26-message newest
gap→older page→fresh latest→authoritative list dot and trusted native
host doubles for explicit exact capture/acceptance, proof revocation
during marker SQL rollback, lost COMMIT, exact read-only recovery and
no receipt-projection ACK. Existing tests retain false-default gate,
scope/expiry/foreign page and unread marker behavior. Extended
`REGAL_DISPOSABLE_MESSAGES_PG_URL node --test
test/phone-messages-postgres.test.cjs` real isolated two-connection
proof-revocation and unknown COMMIT fixture. Existing 148 approved
Chrome captures/CEF layouts unchanged. No migration, native presentation
provider/actual focus activation, public ACK event, new layout, SIM,
number, sender read/delivery or live GTA acceptance installed.

### Private native host → existing phone CEF wire binding (10:00)
`createNativePhoneHost.bindUiLifecycle(player,focusLease,onInvalidate)`
reserves a single exact selected native player/identity/focus lease and
one-use open capability, bounded to 64 active presentation bindings.
The native pool object, health, selected identity and externally owned
opaque focus lease are checked before/after all operations. A direct
host open cannot replace a reserved presentation. Revoked UI focus
leases cannot reopen even after same-process host recreation; native
transition/death/quit/focus invalidation/disposal immediately retires
only the exact binding (including pending initial open), closes its
actual lifecycle handle if present and revokes pending native route.
No fake focus acquisition, public event, key binding, CEF creation or
activation. Actual external owner must call exact lease invalidation
when loss happens between samples.

`createPhoneUiBinding({host,player,focusLease,endpoint,transport,
uiAccepted:true,now})` owns a single existing CEF endpoint/generation.
It creates the current approved presenter only after the trusted
transport attests the exact actual endpoint and readiness. Its outbound
wire is exactly `regal:phoneUI:bind(generation)`,
`regal:phoneUI:state(generation,JSON.stringify(state))` and exact old
endpoint retirement/hide. Strict sequence, bounded 160000-character
state, no server handles or private IDs serialized. The binding's
`command(actualEndpoint,generation,seq,action,...args)` requires the
**observed endpoint reference supplied by the owning trusted transport**,
never a client-provided field, plus exact latest generation/sequence,
specific CEF action/argument whitelist (bounded list indices and
canonical existing 2048 UTF-8 byte message limit), one pending command
and bounded 16 commands/sec per binding; over-budget accepted ingress
retires rather than leaves CEF silently pending. Close is always
available with exact scope, even when a command is pending. Host-only
trusted route, related target selection, durable recovery and actual
presentation/ACK methods are separate, never browser action names.
The owning host must call `pulse()` on its real lifecycle, not install
a guessed timer or fake native focus.

The explicit `createPhoneUiTransport({transportAccepted:true,
getEndpoint,isReady,retireEndpoint})` adapts the owning trusted local
browser/transport endpoint capability with the actual existing
`endpoint.call(event,...args)` wire. It verifies actual exact endpoint
and readiness before/after dispatch; a void native call attests only
dispatch, never actual rendering or accepted whole-page proof.
Retirement calls hide on the original exact endpoint reference even
after focus replacement, and invokes the owning transport's exact
retirement callback once (including failed/unbound browser). The
external owner must close only that endpoint and release only its
matching focus lease. Do not map an arbitrary remote or raw client
browser ID to an endpoint capability. A concrete server-to-client
transport/native focus provider and actual GTA acceptance remain
uninstalled; this is a tested, explicitly opt-in private dependency
contract, not a claim that server JavaScript can directly own RAGE
client browser objects. No UI layout/markup changes, no new migration.

`node --test test/phone-ui-binding.test.cjs` uses actual native host
and presenter with isolated PGlite owner/issued identity/vehicle/history,
accepted endpoint doubles using actual browser-call wire and native
event registry. Covers exact own Garage/Messages send path, strict
endpoint/sequence/action shapes, default opt-in/readiness, failed frame,
duplicate binding, bounded ingress, death during pending open, focus
revoked during SQL, stale close vs fresh endpoint, host disposal/reuse
and exact hide. All 148 previous Chrome fixtures remain unchanged.

### Uninstalled exact local phone browser owner (11:00)
`client_packages/regal/phone/native-client.js` is the private local
owner of the existing approved phone CEF. It is **not included in the
client entry/bundle**, registers no key/native/global CEF/public event,
creates no browser on import, and defaults closed. The owning shared
client can explicitly instantiate `createPhoneClientOwner(mp,
{clientUiAccepted:true,focusMenu,isMenuOpen,ownsFocus,
getSelectedGeneration,canUsePhone,onReady,forwardCommand,onRetire})`.
This uses the actual existing `client_src/index.js` named modal lock
contract (`focusMenu('phone',true/false)`, `isMenuOpen:()=>locked`,
`ownsFocus:()=>modals.size===1&&modals.has('phone')`), rather than
duplicating chat/HUD/control toggles. The trusted owning transport must
supply the actual current selected-generation reference and explicit
phone eligibility; this is local UI context, not server character
authority. Actual local player object, positive health, pause status,
exclusive modal lock, input/mouse and cursor are checked. No invented
vehicle restrictions or presumed SIM/number. One owner per native
client, one exact opaque local lease per browser; uses existing
`mp.browsers.new('http://package/regal/phone/index.html')`,
`inputEnabled`/`mouseInputEnabled`, and actual
`mp.gui.cursor.visible/show`. Named modal release preserves the shared
manager's deferred unlock; competing modal focus never has its cursor
hidden by this owner. Failed create/call/forward, lost focus/selection,
bad clock, native loading failure, disposal and 15s initial ready/bind
deadline retire only the exact old browser/lease. No automatic retry.

Actual owning native dispatcher must forward exact
`browserDomReady(browser)` / `browserLoadingFailed(browser)` event
objects and call `pulse()` on its existing lifecycle/render loop.
`onReady(lease,browser)` follows exact local DOM readiness; it is
**not** actual whole-page presentation or acknowledgement proof.
`deliver(lease,browser,event,...args)` accepts only the existing
trusted bind/state/hide wire, exact browser/lease, one generation and
contiguous sequence. Before advancing that sequence or calling the
browser, the owner parses the complete exact state shape with
`state-wire.js`, the **same parser** loaded by the CEF HTML. A malformed
matching-generation initial or subsequent state retires the original
lease/browser and releases its cursor/modal (rather than letting a
CEF-only rejection hide the interface while retaining focus). This
validation is not proof of browser presentation.
`command(lease,actualSourceBrowser,generation,
seq,name,...args)` accepts only existing bounded CEF actions from
the actual observed browser reference, one dispatch per state (close
still available), canonical bounded text, no route/ACK/related-peer
authority, no raw target/number. Existing RAGE global `mp.trigger`
action payload **does not supply trusted browser-origin evidence**;
do not register that event and reconstruct the source from its args.
The external accepted transport must establish real endpoint
provenance and server-side selected identity/focus separately. Lease/
browser references on client and server are distinct; transport must
correlate them privately. Existing 10:00 `createPhoneUiBinding` and
`createPhoneUiTransport` consume that trusted server endpoint proxy;
`onRetire` must revoke the matching actual server lease, not a new one.
No server-to-client network provider, actual native presentation
provider, shared entry/boot/flags or GTA acceptance installed.

Tests: `node --test test/phone-native-client.test.cjs` native API
and actual shared focus-contract doubles plus isolated PGlite loopback
through real native server host, private server binding, accepted
endpoint proxy, local client browser owner, exact approved CEF actions,
owned Garage, actual Messages persistence and endpoint close. This is
not live GTA/native transport proof. Also actual browser create/
loading/dispatch failure, pause/selection/competing focus, stale
browser/lease, malformed/gapped frame, revoked input and owner
disposal. Real CEF script event handlers execute against DOM doubles
for every supported state kind and malformed initial/subsequent
frames. Only the shared parser script was added to the HTML; no
visual markup/style/commands or harness changes, all 148 previous
capture fixtures retained. Future integration requires explicit
shared client entry/bundle registration and accepted transport/source/
focus authority before any activation.

### Explicit private test handset preview (Arrow Up)

The practical read-only entry does not require a fictional SIM/number or
automatically issue a phone identity. It is an **isolated preview of the
approved handset and the selected character's personal Garage**, not an
activated phone service. The existing approved lock/home/Garage screens
are unchanged; Messages, Contacts and all writes/route/delivery remain
disabled. Garage rows are authoritative ownership snapshots, with
registry state deliberately `unknown` (no native location proof). View
details and paginate up to 25 per server page. No raw owner, character,
vehicle or cursor is exposed. No domain mutation or identity/vehicle
row grant occurs; existing idempotent ownership schema/catalog setup
is lazy on the first actual authorized Garage read only.

- Server boot, only inside the authenticated test profile after
  `flow.selectedIdentity` exists, and behind the coordinator's gameplay
  flag: `require('./phone/preview-session').install(mp,{env:process.env,config,getStore,getIdentity:flow.selectedIdentity})`.
  Requires explicit `REGAL_PHONE_PREVIEW_ENABLED=1`, authenticated
  closed loopback `regal_test` profile, and excludes QA. No migration.
  Reuses existing ownership migration 46 (including its catalog seeds),
  one shared initialization promise per connection, resets on failure;
  checks current selected authority before and after initialization.
  If storage/preparation fails, Garage shows unavailable, not an
  invented empty list. True empty is returned only after the read.
- Client entry: `require('./regal/phone/preview-client.js')(mp,{focusMenu,isMenuOpen:()=>locked,ownsFocus:()=>modals.size===1&&modals.has('phone')})`.
  Bundle modules `phone/preview-client`, `phone/native-client`,
  `phone/state-wire`; the flat CommonJS bundle loader must map the
  phone's local `./native-client` / `./state-wire` requires to those
  exact bundled module IDs. The adapter installs Arrow Up, actual
  browser DOM/loading events and existing render lifecycle; no new UI.
  Missing required native APIs return null before registering events/keys.
- Global CEF actions are **untrusted** read navigation only. They are
  not passed to the native owner's provenance-bearing `command`,
  the trusted host, or any write method. Server global events
  `regal:phonePreview:open` and `regal:phonePreview:read` accept
  correlation/sequence/action only. Server owns exact authenticated
  frozen selected identity, opaque session token and page cursor;
  before/after awaited reads, verify selection, pool object and
  health, session lifetime, request age and scope. One outstanding
  read per player, four overall, 250ms server read interval, 60s
  session and 8s read timeout. Focus loss, auth/character/appearance
  open, death, close, malformed frame or timeout retire exact browser
  resources; no automatic retry, no presentation claim.

`node --test test/phone-preview.test.cjs` exercises installed adapter
events using RAGE doubles and isolated actual PGlite ownership: Arrow
Up -> selected authority -> approved lock/home -> real own Garage ->
detail -> close, no issuance/mutation, invalid profile, cross-owner
spoof, exact server pagination, selection replacement mid-read,
malformed/stale frames, timeouts and competing modal cursor ownership.
Actual GTA/native acceptance remains a separate step. Shared boot,
flag and generated bundle are coordinator-owned.

### Повторная проверка перед отправкой ответа preview

Нативные getters (включая `player.id` и `player.call`) могут синхронно
сменить выбранного персонажа или завершить его lifecycle. Поэтому scope
повторно проверяется после последнего нативного чтения; callable
захватывается единожды до финальной проверки и вызывается с исходным
player receiver без повторного получения свойства. При наблюдаемом отзыве
не выдаётся токен, страница Garage или результат readiness; старая сессия
не возобновляется. Это bounded синхронный guard, не атомарная гарантия:
нативный host обязан синхронно сообщать об инвалидизации lifecycle/scope.
Регрессия с настоящим PGlite и native doubles покрывает замену identity,
respawn/quit внутри getter и нормальный новый вход. Нативный GTA-приём
не выполнялся; флаги, протокол, UI и SQL-схема не изменены.

### Native GTA open-path correction / diagnostic follow-up (13:00)

After the real tester saw the server's phone help but no handset on two
↑ attempts, the documented native client player shape exposed a
reproducible mismatch in both local gates: server `.health` was assumed
on the client. RAGE documents
[client getHealth()](https://wiki.rage.mp/wiki/Entity%3A%3AgetHealth)
(raw integer entity health) and
[isDead()](https://wiki.rage.mp/wiki/Player%3A%3AisDead).
Both client paths now share a strict native helper, **no .health
fallback**; absent/noninteger/nonpositive health, death or unknown native
state fail closed. Server `.health`, authoritative exact selected
identity and pool membership remain independent. The server additionally
supports the documented numeric
[pool.exists(id)](https://wiki.rage.mp/wiki/Pool%3A%3Aexists)
overload while still requiring exact `at(id)===player` and current
selected identity, rather than treating a numeric ID as authority.

The existing documented keyup
[bind](https://wiki.rage.mp/wiki/Key%3A%3Abind) remains; the actual
physical ↑ release sampled via
[keys.isDown](https://wiki.rage.mp/wiki/Keys%3A%3AisDown)
covers missing native keyup callbacks and coalesces with the binding,
never toggling twice for that observed press. A press captured in a
competing modal cannot open the phone on release. No control disable,
forced cursor reset, game camera takeover, or alternate chat command.

One capability probe on client playerReady replies boolean true only
from the installed private profile (no identity, session, ownership
lookup or SQL); it only enables bounded diagnostics, never authorizes
opening. Explicit ↑ attempts in gameplay distinguish occupied cursor,
unconfirmed native character, current server denial (pool / health /
selection / unavailable), timeout and local browser load failure by a
fixed Russian status in the existing client chat output; no command is
required and no raw native errors, IDs or credentials are shown. Repeated
same reason suppressed for 8s, absent profile remains silent. No
diagnostic on ordinary modal navigation or successful use. Profile
reply does not create a browser, and malformed/stale open replies cannot
create one.

Actual isolated phone entry tests use a real PGlite ownership store and
client native entities with getHealth/isDead and **no** .health;
previous code failed to create the browser, corrected code completes
the approved lock→home→own Garage path. Also tests missing/dead/invalid
health, exact server numeric-only pool overload/recycled pool object,
probe bounds, keyup absence/de-duplication, occupied cursor, timeout and
profile-off silence. Actual native failure cause is not yet confirmed;
rebuild the coordinator-owned client package and retest ↑ in GTA after
a fresh authorized launch. No new layout, migration or domain mutation.

### Дата на иконке календаря

Существующая иконка в закрытом read-only телефоне отображает только месяц (сокращённое название) и день из свежего подтверждённого world snapshot той же нативной сессии. При отсутствии/истечении данных — прочерки. Приложение календаря остаётся отключено; системная дата не используется, новых действий, SQL или remote нет. Настройки яркости/звука/DND пока не подключены: подтверждённого scoped persisted contract и действующего источника звука/уведомлений нет.

### Погода: локальное приложение B

Макет: [Weather B](https://www.figma.com/design/9ORqWHniI80V6EH6imStxa?node-id=1-23), переход 1:56, текст состояния неизвестности из 1:39. Только уже установленный private preview уполномочивает кнопку через weatherEnabled; отдельный локальный режим weather использует тот же gen/seq/focus, не вызывает server remote и не изменяет общий приватный серверный presenter. Отсутствие любого native поля очищает соответствующий текст; истечение snapshot очищает все поля. Нет температуры, геолокации, прогноза, реал-world weather или уведомлений. Назад/Домой/закрытие использует существующее управление.

### Настройки — предложение закрытого локального контракта (не установлено)

В текущем коде отсутствуют таблица настроек телефона, scoped сохранение настроек персонажа, действующие звуки телефона и доставка уведомлений. Значок «Настройки» по-прежнему disabled. Не подключать звук или DND как декоративные переключатели: сначала нужны настоящие источники звука/уведомлений и правила их подавления (без изменения состояния прочтения, доставки или сообщений).

Первая полезная независимая настройка — только яркость **CEF-экрана телефона**, не глобальная яркость GTA/монитора. Предложенный технический контракт `client_packages/regal/phone/settings-contract.js`: целый процент 50–100, 100 — неизменённое отображение; нижняя граница защищает читаемость. `brightnessCss` возвращает исключительно безопасное значение CSS filter для будущего применения к `#screen` телефона, не к GTA/HUD. Предлагаемая область сохранения — локальный клиент конкретного server endpoint, общая для его персонажей, без account/character ID. Это **не** сохранение на аккаунте. Перед активацией необходимо проверить, устраивает ли владельца такая область и диапазон. RAGE документирует [storage.data](https://wiki.rage.mp/wiki/Storage.data) и [storage.flush](https://wiki.rage.mp/wiki/Storage.flush%28%29): локальная запись удаляется вместе с клиентскими ресурсами; явной долговечной квитанции flush нет.

Изолированная функция `createBrightnessPreference(storage,current)` не регистрирует события и не вызывается в boot/bundle. Только фиксированный ключ `regalPhoneAppearanceV1`, форма `{version:1,brightness:int}`; чтение по умолчанию ничего не записывает, неизвестный/невалидный формат не перезаписывается, scope проверяется до/после действий. Настройка запрашивает flush однократно при явном изменении; `requested` означает лишь успешный вызов и локальное readback, не доказательство записи на диск. При неоднозначном результате текущий экземпляр блокирует повтор; нет автоматических откатов/повторов. Новое подключение обязано заново прочитать локальное состояние — это не историческая квитанция. Другие ключи не читаются и не меняются. Никаких server remote, SQL, CEF-команд или флага в этом срезе.

Следующая проверка: в изолированном QA на обычном живом RAGE API подтвердить сохранение значения после закрытия/повторного открытия браузера и переподключения, затем по принятому макету привязать один контрол изменения яркости к текущему gen/seq/sole focus и применять CSS только к текущему телефону. Не объявлять сохранение до реальной проверки. `node --test test/phone-settings-contract.test.cjs` — тесты контракта с локальными подменами, не доказательство native persistence.

### Settings B — изолированный read-only CEF-компонент

[Макет B](https://www.figma.com/design/i2ThpiumlzbBSLZA0siJPt?node-id=1-37), pending 1:69, unknown 1:101. Геометрия существующего телефона сохранена; две исходные SVG-ручки имеют размер 18×18 и локальные копии. `settings-view.js` использует проверку диапазона из `settings-contract.js`; в браузере экспортируется только pure helper, без доступа к native storage. Компонент скрыт изначально; «Настройки» в главном меню всё ещё disabled, никакой app/preview/server event или переход не подключён. Для будущего принятого host: `createSettingsView({accepted:true,current,document,lease})` — один panel/lease, точный contiguous seq, состояния ready/pending с integer 50–100, unknown/unavailable без числа. Невалидный exact frame, утрата scope или закрытие отзывают компонент, устаревший lease не закрывает новый. Сейчас не изменяет CSS-фильтр, не записывает настройки, не вызывает remote, back и slider не интерактивны; ready показывает только предоставленное значение, не квитанцию диск-сохранения. Pending/unknown визуально различны; все прочие настройки — недоступны.

Браузерная матрица добавляет три явно синтетические изолированные fixture-кадра (ready/pending/unknown) без включения маршрута. Следующий реальный шаг остаётся прежним: отдельно проверить native storage на QA после переподключения и принять область хранения, только затем подключать доверенный host/lifecycle, проверенное применение filter исключительно на #screen и рабочие элементы управления.

### Закрытый native Settings binding (не устанавливается)

`settings-binding.js` связывает уже принятую локальную модель brightness с настоящим владельцем native browser только при двух явных согласиях: owner создаётся с `settingsAccepted:true` и trusted adapter вызывает `createSettingsBinding({accepted:true,owner,storage,lease,endpoint,generation,seq})`. В существующем boot/preview эти согласия не передаются, Settings остаются disabled; сырого входного CEF event, кнопки записи, server remote или флага нет. Действительный home screen, точный непрозрачный lease, ссылка на браузер, его готовность, выбранный персонаж, единственный модальный фокус, generation и sequence обязательны. Один частный channel на home; новое основное состояние, закрытие, смена фокуса/персонажа инвалидируют прежний channel. CEF принимает локальные кадры только с соответствующим generation/home seq/монотонным channel id и последовательным settings seq. Устаревший channel не закрывает замену.

Trusted future host может явно вызвать `change(lease,endpoint,settingsSeq,brightness)`: одно изменение 50–100, pending до обращения к storage, повтор/чужой/устаревший запрос отвергается. После flush и точного свежего readback возвращается `observed`, а не durable saved. Только такой текущий readback применяет CSS filter к `#screen` телефона, никогда к HUD/GTA. При исключении, пропаже подтверждения или смене scope результат unknown, без автоматического повтора и без применения неизвестного значения. До новой легитимной сессии повтор заблокирован; новая сессия читает текущее наблюдение, а не историческую квитанцию. Pending не применяет запрошенную яркость. Неизвестность снимает filter, закрытие телефона очищает его. Не утверждать сохранение между процессами до реальной QA-проверки. `mp.storage.flush()` не предоставляет durable ACK.

Тесты входят через настоящий `createPhoneClientOwner`, native browser doubles и фактические CEF-скрипты; это не native proof. Открытие Settings пользователем и запись через CEF намеренно не зарегистрированы: глобальный `mp.trigger` не доказывает источник browser. Следующий шаг — QA только с принятым доверенным owning dispatcher, проверка реального `mp.storage` и возврата после переподключения; до этого не включать.

### QA-only Settings input contract (не включён)

Следующий закрытый слой переиспользует обычный phone preview и единственный native owner. Две независимые явные инъекции обязательны: серверный installer `settingsQaAccepted:true` только для реально проверенного isolated QA allowlist, и клиентский installer `settingsQaAccepted:true` с принятым `nativeConfirm.arm(request,confirm)` и доступным local storage. Сервер только в таком QA профиле добавляет строку `qa-settings-v1` к **существующему** коррелированному opened-ответу (не новый remote); ordinary/direct profile true не достаточны. Ни boot, ни wrapper/flags эти аргументы сейчас не передают; неподключённый Settings остаётся disabled.

CEF отправляет только недоверенные nav/hint/close через существующий локальный action. Открытие требует актуального home, capability и точного native owner; hint требует тот же generation/home seq/channel id/settings seq, допустимое целое 50–100, нет другого ожидающего предложения. Один immutable ticket максимум 5 секунд, минимум 250 мс между попытками; hint не записывает storage и не применяется. Отдельный **доверенный будущий native adapter** обязан предъявить точное заявленное значение и вызвать переданный callback только от явного native подтверждения пользователя, вернуть функцию снятия наблюдения. Реального key handler здесь нет; синхронный callback до принятия arm, отсутствие release, исключение, повтор, истечение, фокус/закрытие/смена scope — fail closed. Confirmation не принимает browser payload или новое значение. Лишь затем прежний binding запрашивает flush и проверяет readback; observed не означает долговременную сохранность.

Все проверки — lightweight doubles реального preview entry, native owner и CEF scripts; настоящий выбор клавиши, точный native prompt/consent и сохранение при переподключении ещё не приняты. Не использовать этот contract с фиктивным adapter в boot. Дополнительные настройки не включены.

### Календарь — текущая игровая дата

`calendar-contract.js` загружается в CEF и вычисляет read-only проекцию. `calendarFromWorld(raw)` повторно использует точный существующий `parseWorld` DTO; из подтверждённой даты строит только текущий месяц пролептического григорианского календаря, 0=понедельник … 6=воскресенье, массив 28–42 ячеек с пустыми краями и индексом текущего дня. Арифметика без Date, системного времени, timezone, внешних источников, событий, праздников или напоминаний. Неизвестная дата, некорректный DTO и невозможная календарная дата (например, 31 февраля) → null; не нормализовать native дату в другой день. Общий `validWorldDate` проверяет невозможные даты; native world пропускает только недействительное поле date, сохраняя действительные время и погоду. Сама проекция не утверждает, что GTA использует григорианское правило во всех состояниях; нативная дата требует фактической QA.

[Утверждённый оригинальный макет](https://www.figma.com/design/8z4A9iNKwJPKoIuTyQ2Maz?node-id=35-2266) подключён аналогично Weather: отдельное local Home capability и exact gen/seq/sole-focus mode в действующем preview owner; не новый браузер, server remote или трактовка как серверных полномочий. Текущие кадры world используются только в рамках того же generation и уже существующего срока свежести; при отсутствующей дате или истечении snapshot очистить календарь, при смене месяца/года полностью пересчитать. Стрелки месяца декоративные, дни не интерактивны, текущий день выделен. В карточке только игровая дата, не mock-событие. Нет навигации по неподтверждённой календарной дате, событий или сохранения. `node --test test/phone-calendar-contract.test.cjs` — лёгкие чистые фикстуры; CEF fixture и четырёхразмерная Chrome-матрица проверяют текущий месяц, неизвестность, смену месяца и високосный день. GTA не проверена.

### QA readiness сообщений и контактов (закрытый read-only срез)

Только явно принятый installer option `identityReadinessQaAccepted:true` **в уже проверенном изолированном QA** (существующие build/resource/boot proof, allowlist, selected owner, private phone preview) разрешает дополнительный тип чтения `identityReadiness` в существующем `regal:phonePreview:read(token,seq,kind)`. Обычный тестовый профиль не получает это право даже при переданном option. Boot, flags, client, CEF и навигация не изменены; option не передаётся. Нет нового входного remote. Ответ отдельным private event `regal:phonePreview:identityReadiness(token,seq,status)` содержит только корреляцию текущего запроса и строгий enum `identityReady | unissued | unavailable`. Не используется как разрешение на действие или доказательство реального пользовательского предъявления. Не передаются внутренний UUID, account/character ID, номер, имя, контакты или сообщения.

Reuse `readIdentity`: один параметризованный SELECT по снимку точного выбранного owner/character. Только реально существующий собственный персонаж с NULL в выданной identity означает `unissued`; отсутствующая таблица/персонаж, ошибка или невалидный internal ID — `unavailable`. Нет prepare/migration/issuance, SQL записи или автоматического создания. Общий с Garage лимит 4 pending, не более одного на игрока, точный следующий sequence, 250 мс rate limit, текущий токен 60 секунд, запрос <8 секунд. Устаревший ответ подавляется при смене выбранного объекта/полей, новом токене, смерти, выходе, timeout или наблюдаемом откате часов на границах await. Readiness не меняет Garage cursor. `node --test test/phone-qa-readiness.test.cjs` проверяет настоящий server handler с SQL doubles, не живую БД или GTA.

Следующий этап требует реальных двух отдельно разрешённых QA аккаунтов/персонажей, принятой политики явной выдачи internal identity и принятого trusted first-contact обмена. Текущий exact related-target допускает исходящую связь только с уже существующим сохранённым контактом/диалогом; свежие пустые адресные книги не дают начать первый контакт. Не вставлять фиктивные контакты/сообщения, не считать UUID телефонным номером, не запускать выдачу или миграцию ради readiness. Позднее отдельное owner-scoped read-only чтение Messages/Contacts может быть принято после подтверждённой identity; текущий срез ничего не активирует.

### Закрытое QA-согласие на первое знакомство (только внутреннее доказательство)

`qa-contact-consent.js:createQaContactConsent(mp, options)` — не установлено в boot, не регистрирует события и не читает/пишет БД. Требует `qaAccepted:true`, проверку существующего `qa/selected-proof.preflight` (отдельный loopback QA, exact wrapper SHA/digest/boot, allowlist), явно утверждённый радиус (без значения по умолчанию; техническая граница общего `world-proximity.isWithin` до 100), доверенные синхронные наблюдатели `getSelectedIdentity(player)`, `getGeneration(player)`, `isIdentityReady(player,identity)`, `canShare(a,b,identityA,identityB)` и монотонный `now()`. Они должны отражать реальную текущую авторизацию, issued identity и политику, а не клиентские утверждения: `true` в подмене не является native proof. Не предполагает номер, покупку, SIM, устройство, стоимость, выбор цели или конкретную клавишу.

После явной воли первого игрока доверенный owning dispatcher может вызвать `offer(a,b)` с двумя фактически выбранными отдельными native player объектами. Требуются разные allowlisted аккаунты/персонажи, исходные native numeric ID и точные pool refs, stable selected scope/generation, живые пешие игроки в одном dimension и проверенной 3D-близости. Второй игрок отдельно вызывает через тот же доверенный dispatcher `confirm(b,ticket)` только для этого предложения. Внешних player ID, UUID или координат в выдаваемом ticket/proof нет: это пустые immutable server-side object references, не сериализуемые сетевые токены. `consume(a,b,proof)` проверяет ту же пару и съедает одноразовое доказательство; boolean true — только актуальное техническое согласие, **не разрешение на запись контакта или отправку сообщения**. Никакого действия с данными код не производит.

Одна пара на каждого игрока/owner, глобально до 4 пар в этом адаптере, 5 секунд от предложения без продления при подтверждении. Подмены scope/native ID, отдаление, истечение, наблюдаемый rollback часов, ошибки и потеря подтверждённой policy/readiness на проверяемых границах отзывают доказательство; повтор/переподтверждение не допускаются. `cancel(actor,exactCapability)` отзывает только собственное точное предложение/доказательство, `invalidate(actor)` — доверенный lifecycle callback для наблюдаемой смены состояния, включая во время callback. Повторный вход во время синхронного наблюдения запрещён. Перед завершением подтверждения и потребления выполняется ограниченная повторная проверка readiness **обоих** участников и pair policy с повторным контролем срока/геометрии/scope. Это последовательные наблюдения, не атомарный или непрерывный снимок. Owning adapter обязан **синхронно** вызывать `invalidateReadiness(actor)` при каждой утрате issued-readiness и `invalidatePolicy(a,b)` при каждой утрате политики данной пары (включая временную утрату и немедленное восстановление); при глобальной смене политики — для всех затронутых пар. Оба метода отзывают точную текущую активную пару и работают даже внутри observer callback; восстановление значения не оживляет старое доказательство, а запоздалые/не относящиеся к текущей паре уведомления не должны использоваться как источник истины. Trusted observers — синхронные наблюдения; не выдавать произвольно меняющиеся callbacks или недоверенный CEF/global remote за атомарное доказательство согласия.

`node --test test/phone-qa-contact-consent.test.cjs` — lightweight native/clock/policy doubles. Следующий этап требует принятого реального native выбора и независимого согласия двух отдельных QA акторов с явной разрешённой выдачей внутренних identity; только затем можно связать допустимое направленное сохранение с существующим CAS контактов в отдельном атомарном guard. Никакой автозаписи, автоматического сообщения, двусторонней адресной книги, активации или подмены business policy здесь нет.

### Закрытый QA issuance service-test contract (не установлен)

`qa-issuance.js:createQaIdentityIssuance(mp, options)` — только отдельный контракт для будущей явно разрешённой выдачи внутренней identity тестовому персонажу. Сейчас не вызывается из boot/preview/native host, не создаёт подключение, не мигрирует схему, не активирует телефон или SIM. Business policy (устройство, оператор, стоимость, номер, item) не подтверждена и здесь не реализована. Успешная техническая выдача не означает владение телефоном, покупку или вход в приложение.

Требуются `qaAccepted:true`, действующий `qa/selected-proof.preflight`, отдельный доверенный **физический** `db.tx` без автоматического retry (одна транзакция, rollback/COMMIT, callback один раз), синхронные actual selected identity/generation, монотонный clock и `canIssue(player,identity,consent)`. `issue(player,consent)` принимает только явное одноразовое непрозрачное согласие доверенного QA-оператора, привязанное им к этому выбранному игроку и действующей разрешённой политике. Нельзя передавать сюда browser event, boolean, случайный payload или согласие на обычную покупку. Реального operator consent adapter нет. До/после каждого awaited SQL, перед завершением transaction callback и после COMMIT повторяются точный native ID/pool ref, живой игрок, immutable owner/character scope, generation, исходный consent/policy и 8-секундный дедлайн. `invalidate(player)` обязан синхронно отзывать lease при каждой утрате scope/native lifecycle/consent — даже восстановленной между наблюдениями. Это bounded наблюдения, не утверждение атомарной нативной аттестации.

На той же физической транзакции перед доменным SQL и перед COMMIT проверяются actual PostgreSQL `regal_qa`, совпадение роли и session role с разрешённым QA URL, restricted role / отсутствие доступа к другим обычным БД, loopback, ожидаемый read-only mode. После proof — fixed local search path и уже существующая schema 64; если отсутствует/не доказана, не выполнять prepare или DDL. Единственная доменная запись — существующий `issueInTransaction` с server-generated UUIDv4 (Node 14-compatible random bytes). Никакой оплаты/предмета/номера, user ID или UUID в ответе. Дубликат callback запрещён, одна операция одновременно; конфликт не раскрывает identity другого персонажа.

При неоднозначном результате после входа в доменный SQL остаётся точное исходное owner/character/UUID в приватной памяти, `unknown` с opaque recovery reference. Новая выдача для этого scope блокируется (`recoveryRequired`); максимум 8 unresolved на адаптер без удаления/автоповтора. `recover(player,reference)` допустим только для свежего реально выбранного исходного owner/character в QA, на подтверждённой `SET TRANSACTION READ ONLY` физической транзакции. Только точно совпавшая persisted identity завершает результат `issued`; отсутствие строки, другой UUID, ошибка, устаревший scope или потеря COMMIT/readback остаются unknown. Не повторяет INSERT и не заменяет identity. Один адаптер на текущий pool/connection object; запрещено создавать новый ради обхода unknown lock. Recovery **не долговечная квитанция** и не переживает потерю процесса: после рестарта только scoped readiness может подтвердить наличие identity, не историческую выдачу. Не включать до принятия реального operator consent и отдельно проверенного QA workflow; перед такой активацией нужен долговечный pending-intent контракт, если требуется разрешать recovery через рестарт.

`node --test test/phone-qa-issuance.test.cjs` — закрытые SQL/native/transaction doubles (включая physical-proof rejection и потерю COMMIT); `phone-identity.test.cjs` содержит существующую isolated PGlite проверку доменной записи/rollback. Эти тесты не выдают identity в actual QA и не доказывают native GTA или фактическую PostgreSQL изоляцию оператора.

При повторном открытии уже явно допущенного QA-телефона текущая валидная локальная яркость читается до первого lock-кадра и применяется к экрану этого браузера, без необходимости снова открывать Settings. Поле `appearanceBrightness` допустимо лишь в первом локальном lock-кадре (целое 50–100) и при принятом Settings native owner; обычный bootstrap его не выдаёт. Неизвестное/недоступное значение не подставляется, новый браузер остаётся с исходной яркостью; закрытие отзывает старый фильтр. Прочитанное значение — текущее наблюдение локального storage, не подтверждение записи на диск или привязки к аккаунту. Новых remote, записи при открытии, флагов или активации нет. Нужны согласованные endpoint-local semantics, настоящий адаптер явного нативного подтверждения и проверка хранения после переподключения/перезапуска в изолированной GTA QA.

## 28.12 — закрытый просмотр уже существующих переписок через обычный телефон

`REGAL_PRIVATE_PHONE_MESSAGES_ENABLED` в manifest остаётся `false`. Только отдельный профиль `127.0.0.1:22205`, `announce:false`, отдельная `regal_test`, существующие `REGAL_AUTH_ENABLED=1`, `REGAL_PHONE_PREVIEW_ENABLED=1`, явное `REGAL_PRIVATE_PHONE_MESSAGES_NATIVE_ACCEPTED=1`, точные `REGAL_PRIVATE_PHONE_MESSAGES_TEST_OWNER` (`account:<id>`) и `REGAL_PRIVATE_PHONE_MESSAGES_TEST_CHARACTER` (канонический id). Другие включённые игровые режимы отклоняются; обычный 22005 и исторический QA 22105 не получают доступ. Старый handshake `opened` не меняется вне закрытого режима. Единственная дополнительная метка `private-messages-read-v1` включает существующую кнопку «Сообщения».

Используется действительный read-only домен `listConversations` / `listHistory`; нет миграции, активации идентичности, номера, SIM, контактов, отправки, отметки прочтения или произвольного поиска. SQL scope — уже подтверждённая выбранная личность. `messages`, `olderThreads`, `thread` (только порядковый индекс предыдущей страницы), `olderMessages`, `dialogueRefresh` используют ту же ограниченную сессию/очередь чтения и последовательность. Сервер хранит только текущие внутренние peer/cursor на время страницы, не отправляет их CEF. Ограничения 25 строк, 8 секунд на результат, 60 секунд на сеанс такие же, как у текущего preview; `unread:null` означает неизвестно, а не прочитано. При отсутствующей схеме/unissued, устаревшем списке или ошибке доступ закрывается, не создаётся пустая фиктивная книга. Никаких новых remote names или права на мутацию. Кнопки отправки/создания недоступны; не изменён утверждённый дизайн.

Проверено автотестами на отдельной PGlite с реальными SQL-строками и действующим boot/сгенерированным клиентом/CEF (границы native и DOM заменены фикстурами). До активации обязательны проверка штатной подготовки двух изолированных персонажей с ранее выданными внутренними идентичностями и перепиской, максимального текста/реальных размеров пакетов RAGE:MP, повторного входа, возврата фокуса и срока страницы в реальном GTA. Для обычной выдачи и отправки остаётся отдельный согласованный контракт. Это не готовая публичная система SMS.

## 28.12 — закрытый просмотр сохранённых контактов

`REGAL_PRIVATE_PHONE_CONTACTS_ENABLED` в manifest `false`; тот же изолированный ordinary preview на 22205, `REGAL_PRIVATE_PHONE_CONTACTS_NATIVE_ACCEPTED=1`, точные `REGAL_PRIVATE_PHONE_CONTACTS_TEST_OWNER` и `REGAL_PRIVATE_PHONE_CONTACTS_TEST_CHARACTER`. При обоих флагах Messages/Contacts каждый должен иметь собственное явное допущение и совпадающие owner/character. Противоречие, неполное допущение либо другие активные игровые режимы закрывают оба адаптера, обычный телефон остаётся прежним. Для одного приложения сохранена метка `private-messages-read-v1` или новая `private-contacts-read-v1`; для обоих — `private-contacts-messages-read-v1`. Исторический QA v1 и основной 22005 не затронуты.

`contacts` в существующей read-сессии использует `listContacts` только для закреплённого собственного scope. `readOnly:true` разрешён только в точном состоянии `contacts`, передаются только имена, без ID, ревизий, других полей, выдачи/мутации/DDL. Пустой ранее выданный список — действительно пуст, unissued/ошибка — недоступно. CEF скрывает плюс, заменяет удаляющие кнопки на неинтерактивные строки, локально ищет по имени; старый доверенный интерфейс с изменениями не меняется. При истечении — ошибка чтения с явным обновлением, не ошибка изменения. Не расширены права raw CEF events. Автотесты PGlite/boot/сгенерированный клиент/CEF с DOM/native doubles; нативная проверка не выполнена, до неё флаги остаются закрытыми.
