# Личный транспорт: серверное владение

Внутренний модуль `ownership.js`. [RAGE:MP: список модели транспорта](https://wiki.rage.mp/wiki/Vehicles) подтверждает технические имена начальных моделей Blista, Futo, Sultan. Это малый каталог для интеграции хранения, не витрина автосалона: цены, скорость, топливо и багажник этим файлом не задаются.

- Миграция 46 вызывается явно только в серверной транзакционной подсистеме. Она создаёт отдельные таблицы и индекс, не меняет персонажей и не запускается из `packages/rp/index.js`. Клиентских событий и игровых флагов нет.
- `recordInTransaction` принимает уже открытую транзакцию и идентификатор операции от доверенной серверной системы. Это позволяет потом сохранить подтверждённое списание средств и транспорт атомарно. Регистрация транспорта не выполняет списание сама и не является сделкой.
- Владение проверяется по аккаунту **и** выбранному персонажу. Ключ получения уникален во всём реестре. Точный повтор возвращает ту же машину; изменённая операция не открывает чужие сведения. В списке не более 25 машин за запрос; данные оплаты и ключ операции никогда не выдаются из публичного представления.
- Два соединения PostgreSQL и повторное подключение проверяются отдельно от PGlite. База должна быть новой временной `regal_test` на loopback, старый игровой стенд не подходит. Подключение включается только переменной `REGAL_DISPOSABLE_VEHICLE_PG_URL`.

Не подключены: покупка, выдача в игре, спавн, парковка, аренда, ключи, семейный и коммерческий доступ. Следующий срез: выбрать и принять настоящую площадку в GTA; после проверки подключить доступные действия к интерфейсу. Перед CEF — редактируемый Figma-макет.

## Внутренний жизненный цикл

`lifecycle.js` создаётся один раз на игровой процесс. Работает поверх реестра без изменения таблиц, без подключения к запуску RAGE:MP и без CEF. `spawn` и `returnVehicle` получают доверенный серверный снимок выбранного персонажа и непрозрачный идентификатор сессии, не набор параметров от клиента; `isCurrent` сверяет сессию до и после чтения PostgreSQL.

- Пока запрос создания или возврата не закончен, второй не вызывает нативную операцию. Для повторного запроса активной машины нет второго спавна.
- Нативный адаптер возвращает дескриптор успешного создания или строго `null`, если точно ничего не создано. Исключение и неопределённый ответ блокируют повторную выдачу этой машины в текущем процессе. Нельзя очищать блокировку, пока нативная сущность потенциально существует.
- Возврат освобождает запись только после подтверждения адаптером, что именно эта сущность удалена/отсутствует. При сбое сохраняется прежний дескриптор; адаптер при повторе обязан проверить идентичность сущности и не использовать переиспользованный игровой ID.
- Сессия переподключившегося владельца может вернуть ту же машину после новой проверки владения. Нет горячей пересборки реестра при живых сущностях, поддержки нескольких процессов для одного мира, сохранения координат или автоматической парковки при выходе. После полного перезапуска игрового мира временное состояние начинается с пустого реестра; владение остаётся в PostgreSQL, машины не появляются автоматически.
- Перед публикацией нативного подключения нужны доверенная точка выдачи, измерение и проверка права возврата (включая отсутствие пассажиров и позицию); эти правила не делегируются CEF. Тесты сервиса используют управляемый адаптер, а PostgreSQL проверяет авторизацию по реальным строкам. Отрисовки или проверки внутри GTA здесь нет.

## Нативный адаптер RAGE:MP

`native.js` связывает жизненный цикл с [созданием автомобиля](https://wiki.rage.mp/wiki/Vehicle::Vehicle), [поиском сущностей в радиусе измерения](https://wiki.rage.mp/wiki/Pool::forEachInRange), [проверкой пассажиров](https://wiki.rage.mp/wiki/Vehicle::getOccupants) и [удалением сущности](https://wiki.rage.mp/wiki/Entity::destroy). Точка игрока читается штатным серверным способом; площадка (киоск, парковочное место, курс и измерение) задаётся доверенной серверной конфигурацией. Нет координат из CEF или команд игрока.

- Владелец пешком в радиусе 4 м от киоска, жив и в том же измерении. Перед выдачей площадка свободна: нет автомобилей в радиусе 5 м и игроков в 3 м. Возврат требует пустую машину в пределах 3 м от парковочного места.
- Адаптер хранит закрытый дескриптор; перед возвратом проверяет исходный объект и его наличие в пуле. Если движок не подтвердил удаление или вернул противоречивое состояние, повторная выдача не разрешается. Новый объект с прежним числовым ID не удаляется.
- Автотест использует подмену API. В самом адаптере нет маркера и конкретных координат; события и флаг подключены отдельно. В GTA нужно отдельно проверить, что RAGE возвращает тот же объект в пуле, область поиска соответствует измерению, а удаление имеет ожидаемую семантику; игровые машины сейчас не выдаются.

## Закрытое подключение к сессии

В обычной сборке `REGAL_GARAGE_ENABLED` выключен. Для изолированной копии предусмотрены отдельная локальная БД `regal_test`, обычная авторизация, привязка сервера к loopback, `announce: false` и явная серверная настройка `REGAL_GARAGE_BAY` (JSON: две трёхмерные точки `kiosk` и `slot`, число `dimension`, курс `heading`). Без всех условий игровой сервер загружается как раньше и не добавляет события гаража. Конкретную площадку ещё нужно проверить в GTA; чисел по умолчанию нет.

Цепочка при разрешённом тесте: `regal:garage:spawn` / `regal:garage:return` принимают только корреляционный ключ и строковый ID; личность и координаты определяются на сервере. Ответ `regal:garage:result` содержит только корреляционный ключ и код результата. До БД проверяются актуальный персонаж, формат, дистанция и частота запросов. Миграция 46 выполняется только при первом допустимом запросе закрытого режима. Отключение, смена персонажа и уход с площадки отменяют ожидающее действие до нативной операции. Покупки и выдача записей владения через эти события недоступны. Игра и рабочая БД в автоматических проверках не участвуют.

## Список и CEF

Серверное `regal:garage:list` требует тот же выбранный аккаунт, персонажа, позицию и лимит частоты. Строки, уже отфильтрованные PostgreSQL по владельцу, дополняются состоянием реестра без раскрытия дескрипторов. `regal:garage:snapshot` возвращает корреляционный ключ и до 25 машин с курсором. `requestOpen` подтверждает право открыть CEF, не читая БД. Сама операция выдачи или возврата не подтверждается в интерфейсе до нового снимка. G доступна у точки закрытого режима, Esc закрывает; стандартный диспетчер модального ввода не пропускает игровые клавиши, фокус возвращается при закрытии и сбое. [Макет и сравнение](../../../docs/design/comparisons/garage/README.md).

Флаг всё ещё false; нет утверждённых координат, покупки или начисления машин в игре. Проверки Chromium не являются проверкой в GTA.

### Внутренняя покупка за наличные

Миграция 48 добавляет пустой серверный каталог предложений и исторические квитанции. `preparePurchase(c)` явно вызывает миграции владения и наличных; при старте игры этот слой не вызывается. `listOffers(c)` возвращает только настроенные цены, целыми строками. Розничных игровых цен в миграции нет. Доверенный серверный сценарий вызывает `purchase(c,{owner,characterId,orderKey,model,expectedPrice})` с собственным уникальным ключом `purchase:...`; цена на входе лишь сверяется с текущим предложением. Выбор персонажа и владелец подтверждаются под блокировкой. Списание, создание машины и запись квитанции коммитятся вместе. Квитанция сохраняет исходную цену, баланс после списания и идентификатор машины; точный повтор возвращает эту квитанцию даже после изменения цены. Неполные или конфликтующие ключи не создают новую покупку. Коллизия после списания откатывает транзакцию целиком. Модуль не открывает игровые события, не выдаёт деньги и не спавнит машины. Следующая задача: реальный способ заработка и цены, затем серверная сессия покупки и Figma/CEF.

### Дополнительная проверка покупки в автосалоне

Новый серверный вход `purchaseAt(c,input,point,current)` не подключён к RAGE:MP и не открывает магазин. Точка приходит из доверенной конфигурации, `current()` разрешает только актуального авторизованного персонажа и возвращает native player или null. Перед транзакцией и после ожиданий БД проверяется живой игрок пешком, то же измерение и 4 м; потеря доступа во время списания или записи квитанции прерывает транзакцию с rollback. Старый доверенный контракт `purchase` сохраняется для внутреннего домена и тестов. Проверка не доказывает непрерывную физическую позицию после коммита: это авторизация на контрольных точках транзакции. Не добавлять цены, публичное событие, игровой флаг или CEF до каталога и безопасного сеанса предложения. `test/dealer-purchase-guard.test.cjs` проверяет контракт с двойниками; сценарий rollback в `test/vehicle-purchase.test.cjs` требует реальной тестовой БД/PGlite.

Проверка отката при потере нативного игрока после записи квитанции добавлена в изолированные PGlite и PostgreSQL сценарии. Независимое соединение убеждается, что нет списания, машины или квитанции; повтор разрешённого запроса выполняет покупку один раз. Интерфейс и точки автосалона не включены.


### Внутренняя сессия предложения дилера

`dealer-session.js` пока не подключён к boot, remote events, CEF или флагу.
Контракт для следующего закрытого адаптера: `createDealerSession({locations,getStore,getContext,now})` принимает доверенную явную конфигурацию 1–7 `{id,point:{x,y,z,dimension:0},models:[...]}`. IDs уникальны, точки конечны и разнесены >8 м, список 1–25 уникальных model key на дилера. Не назначать модели к брендам или значения цен, которых оператор не подтвердил.

- `open(nativePlayer,dealerId)` проверяет выбранного owner/character, живого пешего игрока ≤4 м от точки и тот же dimension, ограничение 1 секунда, точную identity перед/после ожиданий. Читает настоящий cash и `listOffers(db, models)`: только настроенные цены из SQL, без предложений по умолчанию. Отдаёт `sessionId`, `expiresAt` (30 с), `balance`, `offers:[{quoteId,model,label,price}]`.
- `buy(nativePlayer,sessionId,quoteId)` не принимает суммы, координаты, owner или model от клиента. Один выбранный токен, process-local блокировка активной операции на character, прежний `purchaseAt` с frozen terms и `purchase:dealer:<quoteId>`. Списание, владение и receipt остаются в одном ledger/SQL commit. Потеря сессии, позиции, identity или срока на контрольных точках откатывает транзакцию. `close` инвалидирует точную сессию; при disconnect будущий адаптер обязан вызвать его, а при открытии проверить топологию вместе с существующими E/гаражом/работами.
- `settle(nativePlayer,quoteId)` подтверждает только историческую квитанцию по точному токену, owner и character; не вызывает `preparePurchase` и не требует точки продажи. Может использоваться после переподключения с сохранённым токеном. При неизвестном результате повтор `buy` того же токена читает receipt вместо второй мутации; отсутствие receipt — `unknown`, не утверждение об отсутствии покупки. Новый offer не создаётся автоматически после неизвестного результата; нужно явно закрыть/сверить прежнее намерение. Будущий CEF/adapter должен сохранять correlation/quoteId до settlement и не переотправлять мутацию.
- Только наличные, каталог не задаёт рейтинг, цвет, багажник, скорость, топливо, банковскую карту или тест-драйв. Никаких нативных машин или новых миграций. `node --test test/dealer-offer-session.test.cjs` использует PGlite и подмену native point; тест `vehicle-purchase-postgres.test.cjs` в CI проверяет отдельное соединение с реальным PostgreSQL, неизвестную квитанцию и один debit/ownership. Нативная GTA-приёмка впереди.


## Закрытый серверный адаптер автосалона

`dealer-adapter.js` — отдельный тестируемый RAGE:MP контракт, подключён в index.js только при валидном закрытом профиле. `options(env,config)` требует `REGAL_DEALER_ENABLED=1`, auth, private local regal_test, отсутствие QA и явный `REGAL_DEALER_LOCATIONS` JSON (см. normalizeLocations). Переиспользует `dealer-profile.js` и существующие options: trial, garage, офис/склад/транспорт курьера, школа A/B, explicit shared fleet и standalone/mixed construction. Отказ при невалидных парсерах, несовместимых/частичных flags и отсутствующих зависимостях. Точки дилера должны быть дальше 8 м от spawn, trial, office/pickup/dropoff (включая batch), foreman/material/site и всех киосков; 10 м от slot и school checkpoint. Расстояние 3D в том же dimension. Это проверка конфигурации для новых дилерских точек, не приёмка геометрии реальной дороги между checkpoint/NPC. Boot дополнительно проверяет фактические установленные соседние адаптеры. В gameplay-flags false; без явного закрытого профиля событий/точек нет.

При явном `install(mp,{env,config,getStore,getContext,now})` невалидный профиль возвращает null без регистрации или чтения БД. Возвращаемый `announce` посылает только публичные `{id,point}` выбранному персонажу. `open(requestId,dealerId)`, `buy(requestId,sessionId,quoteId)`, `settle(requestId,quoteId)` → `regal:dealer:result(requestId,JSON)`; префикс всех запросов `regal:dealer:`. Точные bounded args, одна pending на character, интервал 1 с; invalid/rate/busy отбрасываются, не подтверждают успех. `close(openRequestId)` — не мутация; обязателен уникальный requestId на поколение окна, действует даже до ответа открытия и не отменяет новое поколение. Новый open — только после явного close (либо смены identity). Закрытие и quit отзывают guard покупки, поздний результат не доставляется; подтверждённая покупка после потери ответа восстанавливается exact settle с прежним quoteId, а не новым запросом buy. `settle` не требует точки и не меняет БД. Client обязан сохранять токен неизвестной покупки до сверки и не повторять мутацию автоматически. `node --test test/dealer-adapter.test.cjs` использует PGlite и native doubles; отдельно `node --test --test-name-pattern=dealer test/delivery-profile.test.cjs` проверяет standalone/mixed, границы и изоляцию dimension, отсутствие регистрации/чтения до валидного профиля. Ни то ни другое не проверяет GTA.


## Закрытый клиентский bridge автосалона

`client_packages/regal/dealer-client.js` — отдельный модуль в bundle, используемый только native browser owner. `installDealer(mp,{isMenuOpen,ownsFocus,now})` не создаёт CEF и не привязывает клавиши. `interaction()` возвращает только ID доступной серверной точки при контролях свободных, `interact(expectedId)` открывает с exact requestId, `sample()` даёт проверенные `opening/offers/buying/settling/unknown/purchased/error/idle` без внутренних quote/session токенов. Native showroom владеет focus, подтверждает готовность собственного CEF перед `choose(model)`, вызывает `close` при уходе; `dismiss` только для ошибки, отдельный `acknowledge()` для квитанции. От CEF не пересылаются цена, позиция или идентификатор владельца. Точный `buy` только из frozen offer, цена/модель квитанции проверяются, один remote send. 30 с локальный максимум от отправки, 8 с timeout, общий 1150 мс между requests. Закрытие, смерть, потеря фокуса/близости отменяют generation, но не удаляют unknown intent. Passive settlement до трёх чтений, ручной `retrySettlement()` только после исчерпания; новые предложения блокируются, пока результат неизвестен. До 8 unresolved в памяти по selected character, auth reset скрывает всё другому персонажу; полный рестарт клиента теряет этот токен; восстановление серверной pending квитанции описано ниже. Вызов `sample` делает только ограниченные проверки и read recovery, ничего не запускает пока нет selected и подтверждённого intent. Никакой оптимистичной оплаты.

`node --test test/dealer-client.test.cjs test/dealer-adapter.test.cjs`: native doubles и сквозной actual server adapter/PGlite с потерянным `p.call` после commit, один debit/ownership, correlated exact settle. Это не GTA, CEF или подтверждение рыночных цен.


## Долговременное восстановление квитанции (сервер)

Миграция 56 (`056_dealer_receipt_ack.sql`) additive: nullable `dealer_acknowledged_at` и partial index старейшей неподтверждённой dealer purchase. Исторический receipt, debit, владение и цена не меняются, прежние dealer записи остаются unacknowledged. `preparePurchase` применяет 48/56 идемпотентно под прежним advisory lock, только закрытый тестовый вызов. Exact `settle` сохраняет старую SELECT-only семантику независимо от ack.

`regal:dealer:recover(requestId)` → `{code:'pendingReceipt',quoteId,receipt}` старейшей подтверждённой покупки, либо `{code:'none'}` только для существующего выбранного owner/character без такой записи. Без токена/позиции, SQL SELECT-only, schema/read failure → unknown. На новой DB до lazy prepare не утверждает none. `open` после prepare отказывает `recoveryRequired`, если есть pending. Новый exact dealer order под lock character проверяет pending после exact replay и до debit: даже два пула/сессии с заранее выданными offers не покупают дважды до ack. Generic trusted purchase с другими keys без изменений.

`regal:dealer:ack(requestId,quoteId)` → `{code:'acknowledged'}` только точная квитанция текущего owner/character; явное подтверждение после отображения, не при получении/таймауте/автоматически. Транзакция под тем же row lock и selected guard изменяет только timestamp видимости; повтор уже подтверждённого токена reader-only внутри lock. Потеря ответа ack → read recover или exact idempotent ack по намерению, не buy. Ошибка/отсутствие токена не означает отказ покупки. Native bridge реализует этот контракт (см. следующий раздел), подключён через закрытый boot. Реальная GTA и данные отдельно, флаг false.

Проверки `node --test test/dealer-offer-session.test.cjs test/dealer-adapter.test.cjs test/vehicle-purchase.test.cjs` на PGlite: upgrade 48→56 в disposable fixture, owner scoping, потеря токена, ack rollback и replay, конкурирующие offers. `test/vehicle-purchase-postgres.test.cjs` в CI проверяет разные pools, один дебет при двух доступных офферах, потерю ack после commit и unchanged receipt.


## Временный транспорт (учебный и служебный)

`createTemporaryFleet(mp,{catalog,getContext,now,limit})` — приватный, общий для процесса RAGE:MP реестр временных машин, не личное владение и не покупка. Каталог 1–32 server-only записей `{id,model,bay,maxSeconds}` с проверенным киоском/площадкой/heading/dimension и моделью, 30–86400 с; лимит 1–256 (64 по умолчанию). `allocate(player,key)` принимает только доверенный ключ; вызывающий адаптер **обязан** проверить права/ранг/назначение. Реестр проверяет текущий выбранный персонаж, здоровье/положение пешком у киоска, свободную площадку, ограничение и единственное назначение на персонажа/игрока; использует нативные `mp.vehicles.new` и `joaat`, не записывает машину в личный реестр.

`owns(player,vehicle,key)` проверяет строго тот же объект и ID в native pool, модель, измерение, срок, живой текущий контекст. Не использовать клиентские ID. `returnVehicle(player,key)` — у исходного киоска пешком с пустой машиной в исходной площадке. `revoke(player,vehicle,key)` работает с точным назначением; `revoke(player)` только для общих событий завершения сессии. Отзыв сразу прекращает авторизацию, удаление только пустого подтверждённого объекта. clearFor(player) истинно только для текущего выбранного персонажа без записи в fleet по player/character, включая quarantine; используется закрытым служебным возвратом, если после reconnect сущность уже достоверно очищена. `sweep()` отзывает умерших/сменивших контекст или измерение/просроченных, повторяет безопасную очистку; занятый отозванный транспорт ждёт выхода. Неоднозначная операция создания без надёжного handle занимает ограниченный слот до перезапуска процесса, не создавая второй автомобиль. Переработанный ID не удаляется. Не использовать повторное создание реестра при живых сущностях.

Закрытая автошкола использует реестр только при отдельном тестовом флаге false. `entryAllowed(player,vehicle,seat)` возвращает null для чужой personal машины, иначе разрешение только текущему владельцу в водительском кресле. Native entry и sweep удаляют чужого пассажира с того же подтверждённого объекта, без действий над другим транспортом; revoke оставляет прежнего водителя отозванной машины до безопасного выхода. Никаких записей денег или личного владения. Будущий общий координатор для службы должен повторно применять реальные права/ранг и события окончания смены, подтверждать координаты и API в GTA. Тест: `node --test test/temporary-vehicles.test.cjs` (native double, сквозной экзамен PGlite).


## Общий закрытый профиль работы и автошколы

`REGAL_SHARED_ACTIVITIES_ENABLED=1` только вместе с полностью проверенными `REGAL_DRIVING_SCHOOL_ENABLED=1`, профессиональными офисом/складом/транспортом, private regal_test, авторизацией/инвентарём. Trial/QA запрещены; отдельные `options` по умолчанию продолжают отказывать совместной конфигурации. Четыре серверные записи fleet (две учебные и две рабочие): уникальные id и непересекающиеся слоты (разнесены более 10 м в одном dimension), без координат по умолчанию. При неверной общей конфигурации школа и служебная выдача не включаются вместе, обычная пешая доставка может остаться доступной, никакой самостоятельной выдачи прав.

`shared-activities.js` создаёт один временный native fleet и один обработчик чужой посадки, общую очередь `createCoordinator` на текущего игрока/персонажа (включая второй entity того же персонажа). Серверный lease `exam` удерживается от запроса до сданного/отменённого/прерванного экзамена; до выдачи учебной машины под lease проверяется отсутствие сохранённой активной рабочей смены (включая восстановленную). `work` удерживается на время мутации диспетчера (walk, scooter, van, restore, end) и до завершения защищённой операции, служебный native адаптер проверяет точный lease. Выход/смерть/отмена инвалидируют экзамен и отзывают точное ТС; устаревший запрос не освобождает новый lease. Уже выданные посылки/заработок сохраняются. Любой другой будущий игровой работодатель должен подключаться к этому координатору, а не создавать параллельный fleet. Lease process-local для единственного нативного игрового процесса; SQL смены/лицензии остаются durable.

Проверка: на отдельной БД начать экзамен A, попытаться создать рабочую смену другой сессией того же персонажа, пройти реальные серверные checkpoint наблюдения нативной модели, получить A, вернуть/освободить учебное ТС, начать скутерную смену, отказ B пока смена активна, закрыть смену, снова запросить B и отменить. Тестируется PGlite/native doubles, PostgreSQL CI; в GTA отдельно принять площадки, управление и время. Общий флаг false, рабочий стенд не перезапускался.


## Native recovery и подтверждение квитанции (закрыто)

При явном входе в салон `open` сначала подготавливает schema, затем при `recoveryRequired` клиент закрывает exact generation и запрашивает `recover(requestId)` без токена. Не делает cold SELECT каждую секунду. Если новый buy получил `recoveryRequired`, он не совершён: восстанавливается предыдущая независимая квитанция. Потерянный exact buy остаётся отдельным settlement intent, отсутствие строки не считается отказом. Никакой автоматической повторной покупки.

`sample()` даёт `purchased`, `acknowledging`, `recovering`, `recoveryUnknown`; известная квитанция оставлена на экране при неопределённом ack. DTO валидируется целиком, внутренний token не попадает в снимок. `acknowledge()` без аргументов только после явного доверенного UI действия, живой выбранный игрок и owned focus, общий cooldown; `dismiss()` очищает только обычную ошибку, close/death/reset не отправляют ack. При неизвестном результате ack — до 3 correlated read-only recover, затем `retryRecovery()`. Ответ с той же pending квитанцией позволяет явно подтвердить снова, authoritative none очищает её, иная pending показывает собственную квитанцию; нет авто-ack или нового offer. Корреляция и auth reset защищают от старых ответов, повторный вход снова проверяет серверный gate.

`node --test test/dealer-client.test.cjs test/dealer-adapter.test.cjs`: 14 native-double проверок + серверные/PGlite сценарии, включая новый клиент с пустой памятью после committed buy и утерянного native response, потерю ack после commit, только один debit/ownership, следующий offer только после explicit open. Не GTA. На этом этапе CEF/bundle ещё не были подключены; теперь см. раздел ниже. Флаг false; фактические параметры/площадки и приёмка отдельно.


## Закрытый CEF (24.12)

Редактируемый [Figma и состояния](../../../docs/design/concepts/showroom/README.md); новый transparent `client_packages/regal/dealer` подключён через native owner. Browser DOM не открывает магазин сам. Native owner после exact browserDomReady вызывает `regal:dealerUI:bind(32hexGeneration)`; CEF отвечает `ready(generation)`, принимает только `state(generation,JSON)` и `rejected(generation,requestId)` того же поколения, без rebind на другое. Команды `command(generation,requestId,'choose',model)` или `command(generation,requestId,'acknowledge'|'retrySettlement'|'retryRecovery')`, `close(generation)`. Native должен проверить exact current browser/ready/focus/selected/arity/request sequence/allowed state; generation лишь корреляция, не авторизация; `rejected` только если точно не отправляли команду (метод вернул false), не при таймауте/unknown. Смена/закрытие уничтожает browser, native settlement/recover сохраняется, возвращение к квитанции только явным действием. CEF не знает session/quote tokens, owner identity или координат; баланс только из native snapshot; локальное подтверждение terms, одного model, цена только из frozen native snapshot, expiry не продлевается, pending до authoritative transition или exact not-sent reject. Без гадания о результате. При закрытии/таймауте нет ack. Не использует изображение концепта, не показывает цвет, характеристики, карты, банковскую оплату или тест-драйв. Реальная нативная сцена и камера отдельно после проверенного профиля. `node --test test/dealer-view.test.cjs`, `python tools/check-dealer-visual.py` на четырёх разрешениях; не GTA.

## Закрытый boot и общий E

`dealer-client.js` и `dealer-ui-client.js` включены в generated bundle, shared E обслуживает дилера только после прочих взаимодействий и свежей HUD-подсказки (≤500 ms), точка и focus ещё раз проверяются непосредственно до открытия. Server boot регистрирует adapter только при explicit env 1 и валидном private test profile в сочетании с фактически установленными соседними адаптерами; spawn объявляет публичные points после selectedContext. Release manifest false. Не запускать на рабочем профиле, не менять launcher или данные, не считать автоматический тест приёмкой в GTA. `test/dealer-boot.test.cjs` actual boot + generated bundle + настоящий CEF presenter + PGlite, один debit и подтверждение квитанции, invalid/partial profile без storage; mixed boot `test/delivery-profile.test.cjs`, `test/rage-client-startup.test.cjs`, `test/courier-hud.test.cjs` и Chromium 4 разрешения через существующую HUD-карточку. Scene/local preview/camera, реальные координаты и цены отдельно.

## Закрытый профиль нативной сцены

`REGAL_DEALER_SCENES` — опциональный JSON-массив, **не** новая включённая функция. Если отсутствует, прежнее cash-only окно без preview. Если указан, требуется ровно одна запись на каждый configured dealer ID; пустой/неполный/невалидный профиль не регистрирует dealer adapter. Схема записи: `{id,preview:{x,y,z,dimension,heading},camera:{x,y,z,dimension,fov},target:{x,y,z,dimension}}`. Только реальные проверенные оператором координаты (не тестовые fixture points). dimension 0, конечные числа ±100000, heading [0,360), FOV 25–65. Local preview 8–18м от interaction, XY≥7.5м, ΔZ≤3м; camera 4–14м от preview, XY≥3.5м, ΔZ≤6м, 5–28м от interaction; target≤2.5м от preview и ≥3м от camera. Preview/camera дальше 8м от других reserved interactions/dealer point/scene positions и 10м от vehicle slots/exam checks. Это предельная конфигурационная геометрия, не реальная проверка отсутствия стен/людей/машин, коллизий, кадрирования, размера конкретной модели или земли.

Сервер использует тот же pure validator, что native bridge. `scene` входит только в ответ текущего selected nonempty offer; не объявляется другими событиями. `previewContext()` возвращает scene и model whitelist реального текущего предложения только при focus/near/TTL, не при pending или receipt. CEF получает прежний DTO, не координаты или токены. `test/dealer-scene-profile.test.cjs`, `test/dealer-client.test.cjs`, `test/dealer-adapter.test.cjs`, `test/dealer-boot.test.cjs` проверяют parse, bounds, mixed reservations, current offer и CEF leak; не GTA. Превью ещё не реализовано, камера не активируется. Дальше явное local-only native создание ([Vehicle::create](https://wiki.rage.mp/wiki/Vehicle%3A%3Acreate)), model streaming и отдельный owned camera ([Camera::Camera](https://wiki.rage.mp/wiki/Camera%3A%3ACamera)); не использовать server vehicles и не менять позицию игрока.

## Изолированный local preview/camera controller

`dealer-preview.js` не регистрируется в игровом entry/bundle; native owner в будущем передаёт `getContext()` exact browser generation, dealerId, подтверждённые point/scene/model keys (не CEF data). Explicit `select(model)` только при текущем context, 5s bounded streaming, проверка model type/hash/dimensions; conservative bounding sphere ≤3.5m, clearance от local player/камера/target и минимальный FOV, не фактическая world collision. Используется documented [Vehicle::create](https://wiki.rage.mp/wiki/Vehicle%3A%3Acreate) с isNetwork=false; числовой handle проверяется [script ownership](https://wiki.rage.mp/wiki/GameEntity%3A%3AdoesBelongToThisScript) и model, freeze/no collision/locked; никакого owned/server transport. Один camera создаётся только при gameplay rendering и exact handle. `zoom(0..100)` изменяет [FOV](https://wiki.rage.mp/wiki/Camera%3A%3AsetFov) в безопасном диапазоне 25–65 с проверкой сферы; `rotate(0..359)` изменяет только [heading локальной модели](https://wiki.rage.mp/wiki/GameEntity%3A%3AsetHeading), фиксированная camera position. Значения не передаются серверу.

`tick` проверяет context/health/dimension/near/ownership/camera, отменяет stale loads, никакого auto retry; `stop` очищает только own camera/vehicle, release model, cleanup до трёх попыток с 200мс interval. При чужом/неопределённом handle или неудачной очистке блокирует новый preview вместо удаления чужой машины. `status()` после tick сообщает idle/loading/active/cleanup/blocked только native; CEF пока не получает этот статус. `node --test test/dealer-preview.test.cjs` — native doubles, не GTA. Требуются integration с current-generation CEF selection и реальная приёмка совместимости native APIs, геометрии, кадров и cleanup; флаг false.

## Текущая закрытая игровая приёмка (PR106)

Preview controller уже включён в bundle/entry/browser owner, CEF selection и
native-active zoom/rotate соединены. Предшествующие разделы описывают
исторические срезы. Флаг false, реальные GTA-данные не приняты. [Матрица
приёмки и конфигурационный preflight](../../../docs/DEALER_ACCEPTANCE.md).

## Топливо личной машины — внутренний серверный контракт

`fuel.js`, явная миграция 57 после ownership (46). Только trusted server; не подключён к boot, клиенту, native lifecycle, CEF или событиям. Не создаёт записи при покупке/спавне/чтении. Никаких ставок, ёмкостей моделей, цен или заправок по умолчанию. Служебные и временные машины не входят в контракт.

- Claim: `{owner,characterId,vehicleId}` с canonical string IDs, из подтверждённой серверной сессии. `readFuel(c,claim)` возвращает `{capacityMl,remainingMl}` или null (unknown/unowned); ноль только из существующей записи.
- `initialize(c,{...claim,capacityMl,initialMl})` заводит бак один раз из явной проверенной оператором конфигурации. Integer mL, 1..2147483647 capacity (техническая граница int32, не объём реального бака), 0..capacity initial. Повтор исходных условий возвращает текущий остаток (`replayed`), изменённые условия — `conflict`. Повтор не заправляет и не меняет ёмкость.
- `consume(c,{...claim,operationKey,requestedMl})`: сервер выдаёт глобально уникальный `fuel:...` key, вычисляет положительное целое количество mL. Списание saturating: `min(requested,remaining)`, down to zero, никогда отрицательное. Даже при пустом баке есть нулевая receipt на валидный новый запрос. `applied/replayed` с исторической `{requestedMl,consumedMl,remainingMl,capacityMl}`; exact same key/vehicle/character/request returns same receipt; mismatch конфликт без деталей; неверный владелец/персонаж/машина — denied, отсутствующий собственный бак — uninitialized. Для текущего состояния после replay использовать readFuel.
- Один READ COMMITTED tx: character owner FOR UPDATE → owned vehicle FOR UPDATE → fuel FOR UPDATE; globally unique receipt до изменения state. `consumeInTransaction(t,input)` для trusted caller, который обязан откатить весь tx при сбое последующего шага. SQL bounds + FK, исторические receipts не удалять. Не добавлять cross-character transfer без отдельной проверки invariants. Никакого изменения денег.
- Следующие этапы: реальный native identity/driver/lifecycle + bounded server-observed movement и approved rates, stop engine/deny movement at zero после фактической приёмки, затем trusted refuel transaction с cash ledger и подтверждённым тарифом/точкой. Ни одна механика топлива пока не активируется. Повтор/перезапуск/глобальная гонка проверяются на disposable PostgreSQL в CI; локально PGlite. Не считать tests GTA-приёмкой.

## Наблюдение движения личного автомобиля (внутреннее, read-only)

Гараж передаёт стабильный `flow.selectedIdentity` существующему lifecycle. Его private `observeDriver(player)` обращается только к bounded active entries, ранее подтверждённым SQL при выдаче конкретного личного автомобиля. Не использует временный kiosk request token; identity проверяется до/после. Натива: exact opaque handle, тот же entity через pool.at/exists, signed/unsigned model hash, owner/character/owned ID, player.vehicle и seat=0, getOccupant(0), HP>0, same dimension, конечные координаты и ≤5 м между ped и ТС. При любой неизвестности — null. Никаких native IDs/позиции/handle в CEF или remote, нет БД-запросов на наблюдение. При возврате/создании handle generation меняется; будущая передача машины должна сначала погасить текущую lifecycle запись.

`movement.js` — приватный `createMovementObserver({readDriver,now,minIntervalMs,maxGapMs,maxDistanceM,maxSpeedMps})`. Explicit calibration policy required, monotonic default hrtime, min interval ≥100 ms / max gap ≤5 s, bounds ≤1000 m / 300 m/s — пределы интерфейса наблюдателя, не игровые тарифы или значения для всех моделей. WeakMap per player; baseline привязана к exact selected identity, generation, vehicle ID, dimension. Только корректный интервал отдаёт `{identity,generation,vehicleId,dimension,elapsedMs,distanceM}`, где distance — длина 3D хорды между наблюдениями, не настоящий одометр. На пропуске, скачке, регрессе часов, потере driver или смене контекста нет интервала; непрерывность начинает новый baseline. Reset нужно вызывать на native enter/exit/death/quit/known teleport/identity changes даже между выборками. Пульсация и эти события **пока не установлены**; до интеграции и native-калибровки не рассчитывать реальный расход из хорды. Не утверждает достоверность сетевой телеметрии против всех манипуляций, не меняет engine/движение/здоровье, не устанавливает бак или цены. Проверено actual garage lifecycle + PGlite + native doubles, не GTA.

## Платная заправка личной машины — внутренний серверный контракт

`prepareRefuel(c)` явно применяет 57, cash 47 и additive 58. `refuel(c,{owner,characterId,vehicleId,operationKey,stationId,quantityMl,pricePerLitre,expectedCost})` — only trusted server quote, нет публичного события, station defaults, автоматического создания бака или оплаты картой. Station ID 1–48 безопасных символов; `refuel:...` глобальный ключ также в cash ledger. Количество — positive integer mL, цена за литр и ожидаемая сумма — canonical positive whole-dollar string до MAX 9007199254740991, BigInt exact calculation qty × price / 1000. Пока правило округления не утверждено, дробная сумма отклоняется (не округлять незаметно и не выдавать бесплатное топливо); fixture values are not gameplay prices.

Transaction: character owner FOR UPDATE → owned vehicle → fuel → cash ledger `vehicle:refuel`. Exact quantity or no sale; недостаточная ёмкость, unknown tank, ошибочная цена, нехватка денег, чужое владение — no mutation. Debit + history receipt linked by FK to cash journal + update remaining in one transaction. Replayed exact key/char/vehicle/station/qty/price/cost returns historical receipt (incl balance from matching ledger); changed terms conflict. Preexisting ledger without receipt cannot grant fuel. Любой сбой после debit throws to rollback; SQL bounds/FKs + exact cost relation. PGlite faults/validation and independent-connection real-PG opt-in race tests, no native or UI. Перед игровой интеграцией нужны реальные explicit station/price configuration, проверка native eligibility/режима двигателя и закрытая интеграция слоя ниже, затем Figma. Capacity/rates/locations still pending, flags unchanged.

## Станция платной заправки — внутреннее предложение (не подключено)

`refuel-quotes.js` — приватный слой предложения и оплаты над `fuel.readFuel` и существующим `garage.observeDriver`. `normalizeStations` требует явный массив 1–64 записей `{id,point:{x,y,z,dimension},radius,pricePerLitre}`. Числа задаёт оператор; координат, радиуса, цен, ёмкостей или расхода по умолчанию нет. Радиус конечен, >0 и ≤100 м (техническая граница), станции одного измерения не пересекаются даже на границе. Тариф — каноническая положительная строка целых долларов/литр в пределах существующего cash ledger; цена точной порции разделяет арифметику `fuel.refuelCost` с доменом 58, без округления дробных долларов.

- `createRefuelQuotes({stations,readDriver,db,now})`: подготовленное серверное соединение с fuel domain (без DDL из слоя предложения), синхронное доверенное `garage.observeDriver`, monotonic clock. `available(player)` возвращает ID ближайшей допустимой станции или null; не читает БД. `issue(player,stationId,quantityMl)` сверяет фактического выбранного владельца/персонажа, generation личной машины, текущий vehicle ID, 3D позицию и dimension до/после SELECT; не принимает цену, identity, координаты или vehicle ID. Неизвестный бак не создаётся; точная порция не превосходит наблюдаемый свободный объём. Серверный TTL 30 с от начала read, одна ожидающая операция на игрока/персонажа, максимум четыре одновременно. Успешный снимок содержит только quoteId, stationId, количество и точную сумму/тариф, monotonic server deadline (не время UTC).
- `claim(player,quoteId)` отдаёт **только доверенному серверному коду** одноразовый frozen набор terms (`refuel:station:<quoteId>`) и `current()` для повторной проверки той же сессии, native generation, машины, станции и срока. Повторный claim, чужой player/token, закрытие, замена предложения или утрата проверенного положения отклоняются. Будущий native adapter обязан вызвать `close(player)` при выходе, смене персонажа, водительского места или телепорте и на иных известных разрывах, даже между контрольными точками. Проверки в моменты наблюдений не доказывают непрерывное присутствие.
- `issue`/ `claim` не списывают наличные, не обещают зарезервированный объём/баланс. `pay(player,quoteId)` единственный предусмотренный путь оплаты предложения: внутренний одноразовый claim, блокировка по игроку/персонажу, `fuel.refuelAt(db,terms,current)` поверх существующего refuel 58 и cash ledger. Guard строго true до/после каждого SQL (включая ожидание locks и вложенный cash), и перед возвратом transaction callback. При потере identity, поколения, машины/станции, закрытии или TTL — исключение внутри транзакции, rollback и denied. Под блокировками заново проверяются ёмкость и деньги; orphan ledger не даёт топлива. Повтор уже использованного quote не пишет в БД; отдельное явное новое предложение нужно для нового намерения.
- `fuel.readRefuelReceipt(c,{owner,characterId,vehicleId,operationKey})` — SELECT-only точная историческая квитанция либо null: matching owned vehicle, selected owner/character, exact operation key, связанный debit с правильным source/delta. Возвращает исторические остаток/баланс, не текущий снимок. При неизвестном исходе или смене identity во время COMMIT `pay` возвращает unknown (успешный COMMIT нельзя отменить). Будущий adapter сохраняет exact quote token и vehicle ID, восстанавливает только с доверенным актуальным selected identity до/после read, без повторной оплаты; отсутствие receipt не доказывает отсутствие незавершённой оплаты. Guard не гарантирует непрерывное физическое положение после последней контрольной точки или во время COMMIT.
- Реальная остановка машины, режим двигателя, lifecycle cancellation events и GTA-приёмка требуют отдельных подтверждённых условий. Нет нового флага, миграции, boot, remotes, CEF, service vehicles либо реальных координат/цен. Тесты: `test/vehicle-refuel-quote.test.cjs`, PGlite `test/vehicle-refuel.test.cjs` (rollback после SQL, capacity/cash, read-only recovery, duplicate and uncertain commit reply); existing true PostgreSQL suite `test/vehicle-refuel-postgres.test.cjs` (independent character lock, revoke generation during wait, historical recovery and prior races) через `REGAL_DISPOSABLE_REFUEL_PG_URL` на новой loopback regal_test.

## АЗС: метаданные пяти видов топлива и точный предел жидкой порции (внутренний контракт)

По уточнению владельца: Regular, Plus, Premium, Diesel, Electro. `fuel-profile.js` содержит только неизменяемый enum и валидатор явного operator catalog: `createFuelCatalog({stations,models})`. Никаких действительных назначений модели, координат, логотипов, цен или станции по умолчанию.

- 1–64 станции: `{id,name,displayNumber,logoKey,fuels:[{type,available,pricePerLitre}]}`. Уникальные station IDs и явные последовательные номера 1…N без пропусков/дубликатов (порядок входного массива не определяет номер); logoKey — безопасный локальный ключ, не URL/путь и не доказательство наличия ассета. Все пять типов должны быть указаны ровно по одному, выдаются в порядке enum. `available` — явно заданная оператором физическая доступность, **не подтверждение работающей покупки**. Для неизвестного тарифа, недоступного вида и Electro допускается только `pricePerLitre:null`; для доступного жидкого — null или каноническая проверенная положительная целая строка $/L. Electro не получает литры, мл, кВт·ч, тариф или имитацию зарядки.
- 0–512 модельных записей `{model,name,manufacturerLogoKey,recommendedFuel}`, только явные подтверждённые связи с техническим именем модели; никакого распределения моделей по видам на основании догадок. `catalog.read(stationId,model)` возвращает frozen metadata станции и точную запись модели либо `vehicle:null` при неизвестной; неизвестная станция — null. Это pure read contract: будущий серверный адаптер обязан получить stationId из актуальной проверенной позиции/измерения и модель из owner-scoped `readOwned` для точной машины, а не принять их из CEF; сверить selected identity/generation вокруг read. Логотип должен быть отдельно подтверждённым локальным ассетом. Действительный автомобиль, баланс и остаток топлива не подменяются метаданными.
- `fuel.refuelBounds(headroomMl,pricePerLitre,balance)`: чистая функция над доверенными снимками бака/денег. Входы — целые мл в пределах INT32, канонический положительный $/L, канонический баланс 0…MAX cash. BigInt, минимальный целочисленный шаг `1000 / gcd(1000, pricePerLitre)` мл; максимум — наибольшее кратное шага не больше headroom и доступной суммы, `{headroomMl,stepMl,maxQuantityMl,maxCost,full}`. Например, исключительно тестовый тариф 21 $/L, 4500 мл и достаточная сумма дают максимум 4000 мл, $84, full=false; 4000 мл и $84 дают full=true. Ноль означает невозможность платной порции (full=false), не бесплатную заправку. Дробный доллар не округляется. Это расчёт отображения, не резерв денег или вместимости.
- Пять типов пока не связаны с существующим `refuel-quotes`/58 или persisted fuel state; прежнее единичное жидкое settlement не меняется и не подтверждает продажу конкретного типа. При изменении условий или expiry нужны новый серверный снимок и явное предложение; неизвестный результат оплаты — исключительно read-only exact receipt recovery. Следующий срез — после утверждения реальных model/type, station/asset, unit/price и compatibility rules: серверная привязка метаданных к текущему owned vehicle, read-only authoritative bounds snapshot, затем отдельная модель typed storage/payment с подтверждённой семантикой Electro; Figma-first UI только с настоящими данными. Нет boot, remotes, CEF, флагов, миграций или игрового действия.

Проверка: `node --test test/vehicle-fuel-profile.test.cjs` (pure fixtures, включая максимальные границы, fractional cash, все типы, unknown/malformed, defensive copy). Existing fuel/refuel/movement regressions remain separate.

### Закрытый read-only снимок текущей АЗС

`fuel-snapshot.js` — `createFuelSnapshot({catalog,locations,readDriver,db,now})`. Явный catalog из предыдущего контракта и независимые геометрические locations `[{id,point:{x,y,z,dimension},radius}]` покрывают друг друга ровно, без выдуманной цены для станции с неизвестным тарифом. `station-context.js` разделяет проверку geometry, station/driver identity и generation с legacy `refuel-quotes`; его прежний тариф/settlement не изменены. Все настройки копируются, пересекающиеся области одного dimension недопустимы.

- `read(player)` принимает только доверенный native player; `readDriver` — существующий `garage.observeDriver`, а не пакет клиента. Фактическая позиция/измерение выбирают станцию, exact selected identity, vehicle ID и native generation сверяются до/после каждой awaited SQL. `readOwned` подтверждает владельца и текущую модель; `readFuel` и `readCash` читают реально сохранённое состояние. На потерю driver/generation/selected session, смену станции или deadline (8s monotonic) — denied без DTO; 1 pending/player/character, глобально ≤4. `close(player)` отменяет выдачу даже если native context вернулся до окончания запроса; будущие native enter/exit/quit/death/teleport hooks обязаны вызывать его. Без доверенного контекста нет запроса.
- `{code:'ready',station:{name,displayNumber,logoKey},vehicle:{name,manufacturerLogoKey,recommendedFuel},tank,balance,fuels,purchaseEnabled:false}`. Не передаются owner/char/vehicle ID, raw model key, station ID, native handle, позиция или quote token. Vehicle name при отсутствующей операторской модели — только реальный SQL label; recommendation/logo null. Cash zero — каноническое '0', неизвестный/ошибочный cash — unavailable, не ноль. Неинициализированный бак, неизвестная модель и Electro дают tank:null (для Electro и неизвестной модели жидкий бак не читается вообще). Ошибка SQL — generic unavailable, без внутренних деталей.
- Пять упорядоченных rows: `{type,available,pricePerLitre,recommended,bounds}`; recommended null при неизвестной модели; `refuelBounds` только для явно рекомендуемого **жидкого** доступного вида с известным тарифом и actual tank/cash. У остальных bounds:null, включая Electro; нет литров либо кВт·ч для электрозаправки. Даже этот bounds — лишь арифметический предел, не доказательство fuel compatibility, не резерв/quote и не permission для покупки. Снимки fuel/cash читаются последовательно, не гарантируют общий момент SQL snapshot; новый расчёт обязателен при изменении данных или явном выборе. Нельзя автоматически передавать эти типы в прежний одноценовой settlement. Неизвестная оплата по-прежнему только exact receipt read.
- Никаких DDL, write, public events, boot, timers, CEF или активации. Следом после подтверждения владельцем реальных station/vehicle/type/assets and compatibility + Electro units — отдельный typed storage/quote/payment и согласованные Figma-макеты (manufacturer semicircle, пять видов, goods), не фиктивный интерфейс. GTA-приёмка ещё нужна.

Тесты: `test/vehicle-fuel-snapshot.test.cjs` controlled SQL/driver/clock, `test/vehicle-refuel.test.cjs` actual PGlite ownership/tank/cash no-write scenario, прежние fuel/quote/movement tests. Реальные тарифы/координаты/данные не использованы.

### Закрытая политика совместимости и typed estimate (без права оплаты)

`typed-fuel-quotes.js`: отдельный неизменяемый `createTypedFuelPolicy({catalog,policy})`, без изменения существующего одноценового `refuel` / 58. Operator policy **только явно подтверждённые данные**:

- `policy:{version,models:[{model,storage,eligibleTypes}],stations:[{stationId,offers:[{type,pricePerLitre}]}]}`. Версия обязательна; при смене условий должна меняться. Модель и станция должны существовать в validated catalog. Explicit allow-list может быть неполным/пустым: неизвестные записи, неразрешённые виды — denied. Storage `legacy-liquid-ml` означает только применение имеющегося одноразмерного liquid snapshot для **арифметической оценки**, не доказательство состава ранее залитого топлива, допустимости смешивания или полноценного typed store. Electro metadata допускает только `electro-unconfigured` с пустым allow-list; не переводит, не создаёт и не читает бак, нельзя вводить мл для Electro. Никакой единицы электрозаряда, тарифа или conversion не задано.
- Station offers только явные доступные жидкие виды и точная каноническая цена, совпадающая с известной ценой каталога. Дубликаты, unknown station/model/price, несогласованное storage и Electro offer отклоняются. `policy.read(stationId,model,type)` возвращает рекомендованность отдельно от `eligible` (intersection model allow-list + station offer + conservative storage). Recommended может быть true, eligible false и наоборот. Eligible — разрешённость **оценки** в политике, не permission оплаты и не доказательство совместимости с фактическим составом существующего бака.
- `createTypedFuelQuotes({catalog,locations,policy,readDriver,db,now})`: explicit one-to-one station geometry/current garage.observeDriver, pre-existing prepared DB. `issue(player,type,quantityMl)` не принимает station ID/owner/model/price/cash/coords. Выбирает фактическую станцию, читает exact owned model, проверяет allow-list, фактический liquid tank/cash, `refuelBounds` и exact cost (положительная каноническая порция без округления). Guard точной identity/generation/vehicle/station до/после awaited SQL и перед выдачей; TTL 30s monotonic, one pending/player/character, max 4. `{code:'quoted',quoteId,type,quantityMl,policyVersion,recommended,eligible,pricePerLitre,expectedCost,bounds,expiresAt,purchaseEnabled:false}`. Ни operation key, ни identity/native handle, ни payment capability. Quote ID не является credential или receipt.
- `validate(player,quoteId)` — повторный owner-scoped SELECT-only read с тем же binding и TTL; при изменении model/tank/cash/terms, expiry или revoke требуется явный новый estimate, срок не продлевается. `close` отменяет даже ожидающий read; native events интегрируются позднее. Нет pay/claim или способа передать этот quote в legacy settlement; неизвестный результат старой оплаты по-прежнему exact scoped receipt read. Все значения — последовательные наблюдения, не атомарный snapshot/резерв. Не смешивать estimate с фактом заправки.

Для typed settlement следующему срезу нужны фактическая подтверждённая policy + durable fuel content/storage identity, явная семантика старых нетипизированных баков, typed historical receipt и atomic cash/fuel commit с guard; Electro отдельное решение после подтверждённых единиц. Не мигрировать старые машины автоматически и не выставлять цену/состав/совместимость из макета. UI A и handoff состояний приняты отдельно, но никакого CEF/boot/remotes/flags в этом срезе. Реальные GTA logos/models/locations/prices и нативная приёмка ещё не подтверждены.

Тесты: `test/vehicle-typed-fuel.test.cjs` (policy validation, recommended ≠ eligible, exact bounds, revoke, stale and unknown), `test/vehicle-refuel.test.cjs` PGlite scoped no-write scenario. Новая миграция не нужна.

### Закрытая durable привязка жидкого содержимого (миграция 78)

`typed-fuel-contents.js`, `prepareTypedContents(c)` явно после 57. Миграция 78 **не присваивает тип ни одному старому баку**, не меняет capacity/initial/remaining и не создаёт второй авторитетный объём. Добавляет nullable binding к той же `regal_vehicle_fuel`, immutable version manifest + composite FK к model/type policy membership и exact owned model. Старые записи — `kind:'unknown'` даже при нулевом остатке; неизвестная/чужая машина или неинициализированный бак — null. Electro не входит в таблицу/enum жидкого содержимого и не получает единиц или автоматической конверсии.

- `createLiquidPolicy({version,models:[{model,storage:'liquid-ml',types:[...]}]})` — явный immutable набор допустимых жидких типов на техническую модель (Regular/Plus/Premium/Diesel). Версия фиксирует канонический отсортированный полный manifest; дубликаты, invalid model/version/storage, Electro/unknown types отклоняются. Реальное соответствие и ёмкости должен отдельно подтвердить оператор; FK policy membership требует фактические catalog models. Не выводить состав старого бака из recommended/eligible estimate. Это новая storage policy, не замена прежней station quote policy; согласовать их явно перед typed продажей.
- `bindTypedContents(c,policy,{owner,characterId,vehicleId,operationKey,policyVersion,type,mode,capacityMl,initialMl})` — доверенный серверный provisioning, без клиента, без native/system auto-fill и без оплаты. Character owner → owned model → fuel row locks, actual model allow-list, `fueltype:…` globally unique binding key; version manifest регистрация в той же транзакции. `mode:'new'` только при отсутствии fuel state, explicit initial quantity/capacity от доверенного оператора, в единственной строке существующего fuel domain. `mode:'empty'` только при существующем точном capacity и **нулевом** остатке, требует initialMl=0 и сохраняет прежние historical initial_ml/remaining_ml; nonempty unknown не переопределяется. Не создавать бесплатную заправку или массово типизировать старые машины этим API. Exact replay возвращает текущий остаток, не восстанавливает первоначальный; изменённые key/type/version/terms, чужое владение, конфликт версии/глобального ключа не дают присвоения или объёма. Policy registration и volume rollback вместе при сбое.
- `readTypedContents(c,claim)` SELECT-only owner/character/vehicle, `{kind:'typed',type,policyVersion,capacityMl,remainingMl}` либо `kind:'unknown'` без придуманного типа. PostgreSQL guard на том же fuel row запрещает удаление строки, смену/очистку typed binding, изменение capacity/initial и **любое увеличение** typed remaining; при legacy refuel попытка такого increase падает и прежняя транзакция откатывает debit/receipt, без изменения legacy cash code. Legacy unknown fuel/consumption остаются как прежде; уменьшение типизированного объёма сохраняет binding. Это консервативный запрет до отдельной реализации typed atomic payment; не разрешать смешивание или смену вида даже на пустом typed tank без утверждённого transition policy. Нет public entry, live миграции, boot, CEF, флага или executable quote redemption.
- Следом — отдельно утверждённая semantics storage assignment/content, station allow-list и current typed quote scope (не estimate 19:00). Typed receipt должен отражать точный тип+storage/version, проверять actual typed contents под locks, guard и атомарный cash commit, исторический replay и unknown recovery. Сейчас SQL guard намеренно не позволяет никакому рефиллу добавлять typed fuel. Electro отдельный будущий домен только после подтверждения единиц/условий. Не активировать без реальных параметров/GTA-приёмки.

Тесты: `test/vehicle-typed-contents.test.cjs` disposable PGlite, explicit migration/replay, unknown/empty, version/key/ownership conflicts, failure rollback, попытка legacy debit на typed tank без мутации. Existing opt-in `test/vehicle-fuel-postgres.test.cjs` через `REGAL_DISPOSABLE_FUEL_PG_URL` расширен независимыми соединениями (concurrent migration, same-key replay, global key race, SQL guard and reconnect). Fresh loopback disposable regal_test only.

### Закрытый атомарный typed refuel (миграция 81)

`prepareTypedRefuel(c)` явно после 78/58/47. Добавляет `regal_typed_refuels` с exact typed receipt + matching cash ledger debit и last-receipt pointer **в существующей** строке fuel. Обновлённый SQL guard разрешает increase только если новый pointer ссылается на ранее невоспользованную receipt, exact vehicle/owned character/model/type/storage bind key/policy version/capacity/old & new quantity совпадают и cash ledger имеет exact source `vehicle:typed-refuel`, debit=-cost. В той же UPDATE trigger атомарно применяет receipt; повтор pointer/уже applied, изменение pointer без увеличения, unknown type, deletion/reassignment, legacy refill на typed — по-прежнему запрещены. Receipt immutable, cannot delete/reset applied; только nested tank trigger может перевести false→true. Нет generic bypass/flag/session setting для увеличения. При любой ошибке transaction rollback включая cash, receipt, tank и pointer.

- `typedRefuelAt(c,terms,current)` — низкоуровневый **trusted server quote only**, owner/character/vehicle scoped, explicit model/type/policy version, exact station/quantity/price/cost, unique `typedrefuel:…` operation key; не принимать terms из CEF. Character→owned→fuel locks, actual typed storage must match (unknown legacy/nonmatching/mixed/Electro denied); exact headroom/cash check; optional exact observed prefill remaining & balance compare под locks, используется private factory. Recheck current strictly true перед/после каждого SQL, включая cash and trigger update, до callback и после COMMIT; revoked inside transaction throws rollback, lost session after COMMIT unknown. Prior exact applied receipt historical replay, changed terms/global key conflict, orphan ledger never dispenses. `readTypedRefuelReceipt(c,scope,key)` scoped SELECT-only receipt or null; unknown not proof failure, never retry mutation to recover.
- `createTypedPaymentQuotes` в `typed-fuel-quotes.js` — отдельная private factory; прежняя `createTypedFuelQuotes` estimate mode остаётся nonredeemable и legacy policy storage label не допускается к pay. Новый явно заданный `typed-liquid-ml` compatibility model mode, version должна точно совпадать с durable bound storage policy, exact eligible station/type/current price and actual same liquid contents. Никаких guessed defaults. При изменении actual tank/cash/model/terms или TTL — stale/denied, новое предложение только явно. One-shot `pay(player,quoteId)` исключает вторую мутацию, server-generated key `typedrefuel:station:<quoteId>`, exact current driver/station/session guard вокруг всех awaits. Платёжные terms не поступают от клиента. Receipt recovery по указанному ключу с доверенной текущей identity и exact owned vehicle. `purchaseEnabled:true` относится лишь к соответствующей **private** valid quote, не объявляет gameplay feature/remote/UI. Нельзя обновлять price policy под той же semantic version; отдельная approved policy migration/transition нужна для смены версии у bound tanks.
- Electro не имеет мл/литров или выдуманных зарядных единиц. Unknown legacy contents не получают тип автоматически. Нет mixing / reassignment даже при empty typed; отдельные подтверждённые правила нужны. Реальная продажа, native eligibility (остановка, двигатель, location), approved operator profile/model/asset/prices, CEF и gameplay boot/flags остаются неподключёнными.

Проверки: `test/vehicle-typed-settlement.test.cjs` PGlite exact receipt/replay, scoped recovery, unknown/mixed/insufficient/capacity, revocation rollback, one-shot pay, SQL guard and receipt immutability; existing `test/vehicle-fuel-postgres.test.cjs` opt-in `REGAL_DISPOSABLE_FUEL_PG_URL` concurrent prepare/duplicate payment/reconnect on fresh loopback regal_test.

### Закрытый typed station session и read-only восстановление

`createTypedStationSession({catalog,locations,policy,readDriver,getIdentity,canRefuel,db,now})` в `typed-station-session.js` объединяет существующие `station-context`, `createTypedFuelSnapshot` и `createTypedPaymentQuotes` миграций 78/81. Это **не boot/native integration**: вызывающая система обязана передать реальный `garage.observeDriver`, стабильную selected identity, явный trusted verifier `canRefuel(player,observation)` (strict true только если подтверждены требования native eligibility, например остановка/двигатель; правила не придумываются этим модулем). Нет permissive default, координат/ассетов/тарифов/игрового времени из макета.

- `open(player)` создаёт opaque sessionId и именно typed snapshot: реальный scoped owned model, typed-or-unknown tank, cash. 5 rows разделяют declared availability, recommended, policy eligible и `canQuote` (только positive exact bounds для actual same typed liquid + policy version + offered price). Eligible ≠ recommended ≠ current storage compatibility. Unknown legacy contents остаются `kind:'unknown'`, bounds/canQuote false; unknown model/Electro — no liquid tank/bounds. Никаких Electro litre/kWh/тарифов из непроверенной конфигурации. `purchaseEnabled:false` в snapshot; оплата возможна только после отдельной точной серверной quote. Legacy read snapshot и estimate factory остаются прежними.
- `refresh(player,sessionId)`, `quote(player,sessionId,type,quantityMl)`, `pay(player,sessionId,quoteId)` — explicit trusted server actions; no price, owner, vehicle/model, coords, station ID from client. Session bound к точной selected identity, generation, actual owned vehicle and station; 30s monotonic deadline, не продлевается; каждый inner read/quote/SQL guard проверяет ту же session + native eligibility. Одновременно 1 pending/player/character, max4. Новый quote аннулирует прежний; только exact quote token, одноразовая pay, stale/denied/unknown не повторяет debit. `close` only exact generation; `invalidate(player)` должен вызываться native lifecycle hooks при quit/death/driver transition/known teleport/selection/focus loss даже между checks. Никакого implicit reopening. Unknown при текущей session блокирует новое намерение до exact receipt recovery или явного close; после reconnect/close UI обязан сохранить исходный token и сначала явно сверить исход, не считать отсутствие receipt отказом и не retry pay.
- `recover(player,quoteId)` read-only по глобальному серверному ключу `typedrefuel:station:<quoteId>` + текущей доверенной owner/character identity; receipt связывается с её **точной сохранённой** машиной через scoped SQL join, не требуется клиентский/native vehicle ID или присутствие у станции после reconnect. Guard exact selected identity до/после SQL, deadline 8s; при смене выбранного персонажа late result denied. Receipt содержит только тип, цену/количество/исторические tank и balance, без internal station/model IDs; unknown при missing/wrong owner/DB error, не обещание отсутствия commit. При lost authorization сразу после COMMIT выдаётся unknown, затем exact recovery, не повторное списание.
- Тесты `test/vehicle-typed-station.test.cjs`: disposable PGlite actual typed vs legacy tank, recommended ≠ eligible ≠ canQuote, native gate, exact session/quote, duplicate, stale generation + expiry, guarded rollback and lost COMMIT/reconnect recovery. Existing typed storage/refuel/snapshot tests unchanged in scope. Никакой новой миграции: 84 не используется. Нет actual station/asset/model policy, native validation, boot/remotes/CEF/flags/acceptance. Electro separate storage + charging unit/price policy requires actual approved data, not implemented.

Existing real PostgreSQL fixture `test/vehicle-fuel-postgres.test.cjs` (`REGAL_DISPOSABLE_FUEL_PG_URL`) additionally checks exact station token recovery on reconnect and wrong-owner denial; no new suite or CI change.

### Закрытый native host АЗС (не установлен в boot)

RAGE:MP Wiki подтверждает server-side getter [Vehicle.engine](https://wiki.rage.mp/wiki/Vehicle::engine) (boolean) и [Vehicle.velocity](https://wiki.rage.mp/wiki/Vehicle::velocity) (Vector3); velocity уже используется в автошколе. Это подтверждает API, **не** результаты измерений на действующей GTA сборке или защиту от подделки сетевой физики. Никаких client claims, client engine status, engineHealth вместо engine state, скорости из CEF или выдуманного tolerance.

- `native.js` / `lifecycle.js` / `session.js` добавляют отдельный private `garage.observeRefuelDriver(player)` поверх того же exact owned handle/owner/character/driver seat/pool entity/model/dimension/living player и selected identity. Проверяет `entity.engine === false` и все три finite numeric velocity components **ровно 0** дважды между полными native identity observations, позиция/измерение должны совпасть. Любой отсутствующий/неожиданный getter, значение, исключение, потеря driver или recycled entity — null. Не возвращает entity, engine или velocity, не читает БД и не меняет GTA. Это строгая техническая граница sample, не доказанная непрерывная остановка; калибровка и authoritative getter acceptance на фактической сборке обязательны. Обычный `observeDriver`/motion observer сохраняет прежний контракт.
- Native refuel driver readback checks engine-off and exact zero velocity after the final driver sample, then repeats the driver/owner/pool/model/dimension/position consistency checks and stop readback. A late engine start, movement or conflicting native observation denies refuelling even at unchanged coordinates. These bounded synchronous observations do not lock the GTA native world or prove continuous immobility.
- `createNativeStationHost(mp,{garage,getIdentity,nativeReadAccepted:true,catalog,locations,policy,db,now})` в `native-station-host.js` — отдельная закрытая установка только по явному подтверждению native reads, действительный garage private API и стабильный selectedIdentity обязательны. Нет default true или fallback. Передаёт реальный refuel observer в typed station session, повторно сверяет тот же identity/generation/vehicle/dimension/позицию в canRefuel. Возвращает только закрытые server actions open/refresh/quote/pay/recover/close/invalidate/dispose; не регистрирует custom remote, CEF, NPC, markers, ticker или boot. Recovery read-only использует текущую выбранную identity даже вне driver; retired/disabled context denied.
- Реальные документированные native lifecycle handlers: [playerStartEnterVehicle](https://wiki.rage.mp/wiki/PlayerStartEnterVehicle), [playerStartExitVehicle](https://wiki.rage.mp/wiki/PlayerStartExitVehicle), [playerEnterVehicle](https://wiki.rage.mp/wiki/PlayerEnterVehicle), [playerExitVehicle](https://wiki.rage.mp/wiki/PlayerExitVehicle), playerDeath/playerSpawn/playerQuit (существующие server events). Start transition отзывает текущую session и блокирует открытие до завершённого перехода/spawn; canceled transition без complete остаётся fail closed. Death/quit отзывает и блокирует; spawn возвращает только возможность новой явной проверки, не старую сессию. Selected change/known teleport/focus loss должны вызвать `invalidate(player)` из настоящей owning flow, в том числе между read checkpoints; никаких вымышленных events. Одновременно один host/event tree, `dispose()` деактивирует pending checks и удаляет только собственные function instances через [Events.remove](https://wiki.rage.mp/wiki/Events::remove), чужие garage/job handlers сохраняются. При сбое removal callbacks остаются inert.
- Тест actual garage lifecycle + disposable PGlite/native doubles: missing or contradictory engine/velocity, passenger/recycled handle, strict transition/death/expiry/selected guards, rollback при start-exit во время cash SQL, новый явный разрешённый pay, recovery и exact handler cleanup. `test/vehicle-movement.test.cjs` + vehicle-native/lifecycle/session/typed station regressions. No GTA run/live changes. Перед реальным включением нужны подтверждённые operator catalog/location/type/assets/prices, native proof actual stop + engine off + event semantics (включая отменённый переход, reconnect, teleport и network gaps), explicit lifecycle wiring, и утверждённая CEF integration; Electro отдельная energy storage/unit, не реализована.

### Конформность явного операторского профиля АЗС (candidate, не активация)

`fuel-operator-profile.js`: `validateOperatorFuelProfile(raw,approved)` чистая конфигурационная проверка, повторно использует `createFuelCatalog`, `normalizeStationLocations`, `createTypedFuelPolicy(...,'typed-liquid-ml')` и `createLiquidPolicy`. Никакого чтения live БД, asset files, player/native, browser или установки host. Без отдельного trusted approved allow-list возвращает generic `{code:'invalid',reason}`, **никакого профиля по умолчанию**. Поле «approved»/true в самом candidate не является разрешением.

- `raw:{catalog,locations,policy,liquidPolicy}` с прежними форматами. Весь station catalog, geometry, typed sale policy и liquid storage policy согласуются; закрытая typed sale и durable liquid policy **одной явной версии**. Exact one-to-one station IDs и geometry (finite xyz/dimension, радиус, nonoverlap), exact distinct display numbers 1…N, пять видов metadata. В typed sale policy ровно один row для каждой candidate station/model (offers или eligibleTypes могут быть пустыми); предложения только available exact known liquid price, не из неизвестного или непредложенного типа.
- Отдельный `approved:{version,stations:[{station,location}],models:[{vehicle,storage,types}],assets:[{key,kind,sha256}],registeredModels:[...]}` передаёт доверенный операторский слой после подтверждения. `station` — точная metadata row (id/name/displayNumber/logoKey/все 5 availability/tariff rows), `location` — точная location row, обе буквально должны совпасть с candidate после нормализации порядка. `vehicle` — точная metadata row (model/name/manufacturerLogoKey/recommendedFuel); `registeredModels` — отдельно полученный доверенный список фактически зарегистрированных model keys из существующего server ownership catalogue, не guessed market list. Проверка не выполняет этот read сама.
- Approved model storage `liquid-ml`: `types` точный подтверждённый полный durable allow-list, recommended присутствует в storage compatibility; typed sale `eligibleTypes` явное **подмножество** allow-list, поэтому recommended ≠ обязательно доступен к покупке. Electro explicit `electro-unconfigured` с пустыми списками, без liquid storage row, без цены/мл/кВт·ч. Никаких auto conversions, mixing, unsupported model fallback; одна неизвестная/неутверждённая связь — reject.
- Каждый используемый station logo / manufacturer badge должен быть в отдельном approved asset allow-list с opaque safe key, ролью `station-logo` / `manufacturer-logo`, canonical lowercase SHA-256 digest. Точная привязка к station/model — из independently approved rows, не из имени изображения/макета. Общий badge может использоваться несколькими моделями только при явной одинаковой привязке. Это **проверка referential conformance и формата digest**, не проверка существования/файлов, прав на ассет или действительного байтового хеша; перед активацией оператор должен подтвердить происхождение/право использования, сверить реальные bytes с digest и local asset mapping, а также действительные GTA coordinates/vehicle mappings/tariffs. Не использовать старые реконструированные logos как автоматически approved.
- Успех `{code:'candidate',nativeReady:false,activationAllowed:false,config}`, глубоко immutable copied config (catalog/locations/policy/liquidPolicy/использованные assets, `nativeReadAccepted:false`); пригоден для последующей **отдельной** private configuration, не устанавливает host и не создаёт платежи. Никаких db/readDriver/getIdentity, CEF, flags, boot, миграции или автоинициализации. Нужны actual trusted approvals, source provenance/asset hash verification, GTA native getter/event calibration и явная активация; реального operator profile пока нет. Electro требует отдельно подтверждённых unit/energy storage/price semantics.

Тест `test/vehicle-fuel-operator-profile.test.cjs` (только synthetic fixtures): missing authority, exact display/name/logo/model/price/geometry match, approved digest role/registry, same-version durable/sale subset, unknown price/no offer, Electro deny, immutable copies, no native activation. Existing station payment, storage, quote, native tests remain separate. Migration 90 не используется.

### LS Customs A2 — закрытая политика и nonredeemable read/quote (без установки)

Approved [A2 handoff](https://www.figma.com/design/rFddkoAwIqg4NzLrUAIfNS?node-id=4-2), selection 4:3/contract 4:342. `customs.js` — отдельный private foundation, не меняет гараж, АЗС, покупку, наличные или native runtime. Категории: Характеристики, Кузов, Внешний вид, Свет и звук. Пять технических разделов: двигатель, турбо, КПП, подвеска, тормоза; двигатель всегда отображает Сток + 1/2/3, но отсутствующие в policy варианты disabled, а не совместимые по умолчанию. Other categories expose only explicitly approved slots; unknown model/installed part is not stock.

- `customsDigest(raw)` returns SHA-256 of validated canonical JSON (fixed object field ordering; operator-provided array order retained), not authentication/permission. `createCustomsCatalog(raw,approved)`: exact raw `{version,locations,models:[{model,slots:[{key,category,label,nativeSlot,kind,options:[{key,label,nativeValue,price}]}]}]}`. Explicit station/bay geometry through existing station-context (no overlaps, same dimension, no built-in coordinates); exact model and slot membership, unique semantic/native slot and unique option key/native value; explicit index or toggle type, **no inferred native mapping** even for stock. Index range is a structural bound only, not a verified RAGE native ID range. Price canonical exact nonnegative whole dollars or null (unknown); no rounding, defaults or arbitrary client terms. Separate trusted `approved:{version,digest,registeredModels}` must be operator-approved from independently checked actual model registry/native compatibility/price/location evidence; exact digest+version match, all candidate models in registered list, immutable copied data. Same price manifest across this explicit location list; future site-specific price policy requires separate approved manifest. Digest conformance alone is not native acceptance, and actual operator approval is not stored by this module. No real GTA mapping, rates, IDs or location supplied; numbers in tests are synthetic fixtures.
- `createCustomsSession({catalog,approved,nativeReadAccepted:true,garage,getIdentity,canTune,readInstalled,db,now})` requires genuine garage.observeDriver, current stable selected identity, explicit trusted native eligibility and accepted actual installed-state observation (synchronous `readInstalled(player,{identity,generation,vehicleId},ownedModel,approvedSlots)` -> `{revision,values:[{slot,nativeValue}]}`). Revision must change at every actual installed-state transition, including ABA. This callback contract is **not** an implemented RAGE native getter or proof. Missing/unknown/unsupported values remain null, no stock assumption. Caller must independently verify actual native API, model/slot mapping and lifecycle; loss of selected identity/driver/site/teleport/focus needs explicit invalidate even between checkpoints.
- Actual prepared ownership and cash SELECTs are reused, exact current driver/identity/generation/site and observation revision checked around every await; no client model, owner, coords, native value, installed part, balance or price accepted. Sequential observation is not atomic reservation. 30 s monotonic session TTL (not renewed), each read max 8 s, one pending per player/character, global 4. `open(player)`, `refresh(player,sessionId)` return only current model/label, cash, categories, exact available/installed/options and estimates, no native handles or IDs. `quote(player,sessionId,slot,option)` and `validate(player,sessionId,quoteId)` bind to exact current owned model, part, catalog version, installed revision/current option and cash, replacement/refresh/expiry/change invalidates old estimate. Unknown installed, unknown price, unsupported/already-installed/insufficient denied. Exact opaque quote is **nonredeemable**, preview/install flags always false; no native setter, pay/claim/receipt, DB writes, public remotes, CEF, activation or new migration. Closed read factory only.
- Tests: `node --test test/vehicle-customs.test.cjs` disposable PGlite actual own/foreign character+vehicle/cash, policy tamper/unknown slots/types/prices, exact quote/replacement/refresh/cash/stale revision, rejected concurrent and lost context during SQL, no debit or install. Migration 99 unused. Next genuine operator/native mod compatibility and revision verification, durable installed state with safe native preview restore and atomic install/payment semantics; no fictional preview, receipt or success before those proofs.

### LS Customs — durable historical observation / CAS (migration 102, private)

`prepareCustomsObservations(c)` explicitly prepares after ownership 46 only. No boot/auto-initialization/mutation of existing vehicles, no installed-state entitlement or currency fields. Old cars without an accepted observation remain unknown (`revision:'0'` only for an actually owned car with no history; never stock). New append-only `regal_customs_observation_catalogs` pins operator version to exact approved digest; `regal_customs_observations` binds each historical observation to exact owned vehicle/character/model FK, same version/digest predecessor chain, monotonic bigint CAS revision, globally unique opaque capture key and per-vehicle unique trusted observed-native revision. Immutable SQL triggers deny update/delete of catalog+history. No version migration/reinterpretation, no reset/delete, no type/model inference. Payload stores only mapped semantic slot/option pairs, no native handle, client claims, prices or cash. The composite RESTRICT FK deliberately preserves original owner/character/model history and blocks direct transfer/delete/model reassignment of a vehicle with observations. Current vehicle ownership domain has no sale/transfer; before future transfer/scrap or activation, define a vetted retention/migration policy rather than bypassing this constraint or deleting history. The approved manifest itself must remain independently retained; stored digest pins its exact identity, not proof of provenance. This is a trusted server observation journal, **not** evidence that paid installation occurred and not a desired/authoritative installed-state store; no direct DB writer or native setter exposed.

- `createCustomsObservationStore({catalog,approved,nativeReadAccepted:true,garage,getIdentity,canTune,observeInstalled,verifyPermanent,db,now})` reuses existing explicit approved Customs catalog and real own-driver station scope. Mandatory synchronous native observation contract `observeInstalled(player,scope,approvedSlots)` -> exact `{kind:'confirmed',revision,values:[{slot,nativeValue}]}`, where scope contains current selected identity, garage generation, actual vehicle ID/model, catalog version/digest; all configured slots required, every native value must map to an explicitly compatible option. Partial, unknown, unsupported, candidate/temporary preview are not stored. Separate trusted `verifyPermanent(player,scope,source,mapped)` must verify the exact complete proof against actual permanent installed state, not a preview or client flag. Both providers and native acceptance are explicit operator dependencies; neither is implemented or faked in this slice. Observed revision must not be reused across any permanent transition, ABA, spawn/restart; until a trustworthy source is implemented, capture stays disabled/uninstalled. The journal cannot prove this native assertion by itself.
- `capture(player,expectedRevision,observationKey)` only from trusted server flow, key from `newObservationKey()` retained privately before attempt. No owner/model/parts/price/native values accepted from caller; exact character then owned vehicle row locks, SQL owner/current garage context before/after every await, accepted proof sampled under lock and immediately before/after append. Monotonic 8s deadline, max4 pending overall, one per player/character; lifecycle invalidate must come from actual owning flow. CAS mismatch stale, same native revision and identical parts unchanged (no write), reused revision with changed/reappearing values conflict, new native revision increments even if semantic parts returned to earlier state. Explicit different catalog version/digest requires future independently approved transition. Retained key cannot be reused to capture new state. Revocation/proof change before transaction return rolls back; loss after COMMIT or uncertain DB failure unknown, never automatically retry capture.
- `readLatest(player)` verifies actual selected owned driver and scoped historical latest row. `recover(player,observationKey)` exact historical SELECT-only by trusted selected owner/character and original key (within actual owned vehicle via join), works after same-character reconnect/host restart without driver or station. Unknown key, incompatible actor or DB ambiguity not proof of absence. Recheck selected identity/deadline before returning. Both projections explicitly `kind:'observed',current:false,installEnabled:false,previewEnabled:false`; historical parts/catalog version/revision do **not** populate current Customs estimate or grant installation/preview authority. Raw native revision/key/IDs not exposed in projection. Secure retained capture key routing remains the trusted host's responsibility; no persistent client keys or public remote.
- Tests `node --test test/vehicle-customs-observed.test.cjs` disposable PGlite: explicit prepare/idempotency, own/foreign scope, unknown/preview/partial proof, exact version/digest/CAS and ABA, immutable history, changed proof under SQL, rollback and lost COMMIT exact receipt recovery, concurrency/invalidate. Extended existing real PostgreSQL `test/vehicle-ownership-postgres.test.cjs` via `REGAL_DISPOSABLE_VEHICLE_PG_URL` (fresh loopback disposable regal_test only), concurrent prepares/CAS on independent connections and reconnect recovery; no new CI env. Real operator mapping, accepted permanent native source/revision, vetted preview isolation/restore and atomic install/receipt/cash settlement still required. No actual native setters, DB activation, public routes, payment, CEF or game acceptance.

### Audit retention и отдельная private native location (без маршрута)

Аудит фактической реализации 26.12 06:00: `ownership.recordInTransaction` / `recordAcquisition` и paid purchase 48 создают **новую строку** владения; production-код не меняет `regal_owned_vehicles.character_id/model_key` и не удаляет запись. `garage.returnVehicle` уничтожает только точно опознанную native entity, не SQL-владение. Уже существующие purchase/fuel/typed refuel FK RESTRICT также удерживают историю и native registry предполагает точного owner/character/model с момента spawn. Поэтому migration 102 composite RESTRICT оставлен без ослаблений/новых миграций: нет поддерживаемой продажи/передачи/разборки, которую можно безопасно реализовать или «починить» этими изменениями. До будущей продажи/смены владельца/модели/удаления определить доверенный versioned ownership lifecycle с неизменяемой связью owner-at-observation/receipt/cash, retention всей исторической цепочки, снятием старого native registry generation и согласованием всех purchase/fuel FKs; не менять исторический owner, не сбрасывать историю и не переносить текущие наблюдения на нового владельца по одному vehicle ID. Это условие будущего проекта, не implement/миграция данных.

`garage.readOwnedNativeLocation(player,identity,id)` — отдельный закрытый read, не замена существующего `readOwnedRegistryState` (тот остаётся только registry projection). Требуется explicit `nativeLocationAccepted:true` и действующий paired private adapter в `install`; существующий boot этого не передаёт, default false. Нет public event/route/GPS или активации, не читает/инициализирует БД при отсутствии готового garage, неподтверждённом acceptance, foreign/unknown/stored/busy/uncertain entity. Не использует координаты от CEF или игрока, не требует быть в машине/у kiosk: возможен точный parked-car sample в той же dimension.
- `native.readOwnedLocation` берёт только свой opaque handle из действующей registry, сверяет exact owner/character/vehicle, `pool.at(id)===entity && pool.exists(entity)===true`, actual registered model hash (signed/unsigned equivalent), same-world dimension и alive selected player. Два последовательных согласованных finite xyz samples, pool/entity/model/dimension проверены до/после каждого; moving/inconsistent sample, отсутствующий getter, recycled ID, wrong dimension/model → null. Это reuse существующих native pool/position/dimension/model getters, не доказательство GTA network authority и не непрерывное наблюдение.
- `lifecycle.observeOwnedLocation` private internal snapshot связывает exact active entry/opaque generation/owned model/selected identity. Session повторно подтверждает actual SQL ownership и model из `readOwned` и ту же selected identity, ready DB, player dimension/health до/после каждого await; native generation/model/dimension sample до SQL и свежий после. Координаты могут измениться между samples только в той же generation, результат — latest stable sample. 8s monotonic read bound, один pending на player/character, всего 4; lost context/retired player/expired/backwards clock/SQL error → null. Pending не запускает новый read или native action. Projection только immutable `{position:{x,y,z},dimension}`; не выдаёт raw handle, native ID, owner, историческую координату или факт разрешённого маршрута. Future trusted route caller must independently verify actual native getter/peer/world semantics and re-observe current exact context before any action, including transition/teleport ABA between discrete checks.
- Тесты `test/vehicle-movement.test.cjs` actual garage installer/lifecycle/native pool doubles + disposable PGlite owner/model, gate/no initialization, remote owned same-world, missing/stored/recycled/contradictory/foreign/retired, SQL ownership/model change (fixture only), generation replacement/selection/dimension loss over SQL, pending/TTL, current coordinates. Existing lifecycle/native/session/movement/refuel regressions preserved. No migration 108, boot/flags/public remotes, native route, sale or GTA acceptance.

### Private Garage waypoint preparation / exact positive local proof (не подключено)

Actual repository jobs client already invokes native `mp.game.ui.setNewWaypoint(x,y)`, but [RAGE:MP documents the setter's undefined return](https://wiki.rage.mp/wiki/Ui%3A%3AsetNewWaypoint); that alone cannot confirm a waypoint. The documented **client-side** [active getter](https://wiki.rage.mp/wiki/Ui%3A%3AisWaypointActive), [waypoint enum getter](https://wiki.rage.mp/wiki/Ui%3A%3AgetWaypointBlipEnumId), [first blip getter](https://wiki.rage.mp/wiki/Ui%3A%3AgetFirstBlipInfoId), and [coordinate getter](https://wiki.rage.mp/wiki/Ui%3A%3AgetBlipInfoIdCoord) permit a conservative candidate local sample. Documentation/API presence is not actual GTA acceptance, proof of enum-to-blip behavior on this build, or trusted cross-process transport.

- `garage.withOwnedNativeLocation(player,identity,id,model,apply)` is a separate **private server-only closure**, sharing the actual accepted owner/location read above (explicit nativeLocationAccepted, existing prepared ownership SQL, same selected character/model and active pool generation before/after SQL, 8s deadline/one pending per actor/max4). Exact latest stable native point only to the owning trusted callback as immutable position/dimension. Its synchronous `guard()` verifies same generation/model/dimension and exact xyz, selected identity/current context/monotonic deadline around callback awaits; false latches for that attempt and callback guard becomes inert after completion. Known position changes, lost context, missing native proof → null. It does not itself authorize or set any waypoint, does not expose entity/generation handles; ordinary `readOwnedNativeLocation` unchanged.
- `createOwnedVehicleRoute({garage,getIdentity,resolveObservedRow,canUseRoute,nativeWaypointAccepted:true,placeWaypoint,now})` in `owned-route.js` requires a real trusted current opaque observed Garage row + identity and focus/consent lease in `resolveObservedRow(player,identity,row)` -> exact server-only vehicleId/model/lease. Owning host must actually bind to current presented row, not reconstruct it from CEF/client ID or coordinates; that phone/native transport is **not wired** here. Only `request(player,row)`, no raw ID/point, no public remote. Same selected owner/character/lease/row/vehicle/model guard before and during actual location proof, one pending actor/max4, 8s monotonic deadline, explicit invalidation. Row capability spent once; a new explicit request requires fresh trusted observed row, no replay or automatic retry. Only one exact immutable target + opaque attempt passes to accepted trusted `placeWaypoint(player,attempt,point,guard)`; callback must honor guard before local setter and verify exact actual waypoint. Positive `{kind:'confirmed',attempt,x,y,dimension}` must match same opaque attempt, point and world and garage/route guards after callback. Result `{code:'routed'}` means only accepted exact active **planar waypoint** at sampled point, not route calculation/path quality/arrival or ownership authority. Revoked/changed point/unknown/mismatched/void/throw after dispatch → unknown, never success or auto retry; before dispatch unavailable/denied. No automatic waypoint clearing on unknown (would risk clearing a legitimate newer player waypoint), no phone close logic. Explicit current fresh presentation/lease and native provider acceptance required for any future wiring; unverified client ACK is not trusted proof.
- `client_packages/regal/garage/waypoint.js` uninstalled client-local helper `createWaypointConfirmer({ui,nativeWaypointAccepted:true,getDimension})` consumes the trusted target/attempt/guard only, requires all documented getter APIs and setter. Calls actual client setter once, checks strict active-waypoint flag + enum/positive blip ID + exact x/y coordinates and same live dimension/context twice; no hardcoded sprite or guessed float tolerance, no polling/retry. Missing/inconsistent getter or movement/context loss returns null. No native remotes, client registration, bundle, boot or game activation; client-only cosmetic proof is not a permission to mutate server money/entities. Actual independent paired transport/provider must be verified and accepted before wiring.
- Tests `test/vehicle-route.test.cjs` (native setter/real documented getters mocked, exact attempt/point, unknown/lost lease, one shot, no raw ID/coords); `test/vehicle-movement.test.cjs` exercises actual garage installer/lifecycle/native pool doubles + PGlite ownership, actual waypoint confirmer, moved point/row/model/generation/focus and late ack guard, no public events. No migration 111, no actual native GTA, no route UI or phone changes, no sale/transfer or retention change.

### Durable original typed-station payment intent / reconnect (migration 114, closed)

`prepareTypedRefuelIntents(c)` explicitly after 81; no boot/current production preparation. New `regal_typed_refuel_intents` persist the exact server-generated station key, selected owner/character, vehicle/model, actual immutable liquid binding/type/policy version, station, canonical quantity/price/cost and exact prefill capacity/remaining/balance. One pending per character, global pending budget 64, no timeout/eviction/automatic release or retry. Character→owned vehicle→tank locks and separate bounded reservation advisory lock; recheck current native/selected scope at every SQL and final commit boundary. Reserve verifies actual bound tank and cash, positive exact quantity and cost; no debit or new fuel until existing typed transaction. SQL immutable intent guard allows only pending→settled (exact applied typed receipt, exact linked cash ledger including original balance/quantity/type/binding), or pending→released (no linked money/receipt); no rewrite/delete. Additional receipt insert guard requires exact original pending reservation and linked debit. **Once migration 114 is explicitly prepared all NEW typed settlements require exact original private attempt token**, even older trusted typed caller; exact historical replay and receipt reads stay read-only, legacy unknown/non-typed refuel unchanged. No additional ledger, fuel volume, native coordinates/rates/profile, Electro or goods.

- `createTypedRefuelIntents(db)`: trusted `reserve(terms,current)` retains a fresh opaque one-use attempt in the process, raw token never returned; `pay(attempt,current)` consumes it before the existing `typedRefuelAt` call. Settlement state+typed receipt+tank+cash are atomic in that same transaction with exact prefill revalidation. Missing/wrong token, conflicting prior reservation or unknown quote cannot start new typed mutation. Only a definitive stale/insufficient/capacity/ineligible/invalid/conflict return from the **actual original call**, live original guard and exact absent linked money/receipt may release; client/host-supplied refusal, lost authorization, error, absent receipt or lost reservation/payment COMMIT never release or retry. Pending may remain permanently until a separately approved trusted resolution policy; no guessed rollback or cleanup.
- `createTypedStationSession({...existingConfig,durableIntents:true})` (explicit, not default) uses this reservation during actual one-shot quote payment; before new open/quote it checks pending scope, returns recoveryRequired (outstanding intent blocks across independent sessions/processes and vehicle changes). New payment remains bound to existing native driver/generation/station and exact SQL quote. `discoverRecovery(player)` only fresh trusted selected identity, no station/current vehicle or caller key/price. Prioritizes exact original pending, else latest own intent as historical candidate; returns opaque process-local recovery row and original minimal quote terms, not raw token/key, owner/model/station/vehicle IDs. `recoverDiscovered(player,row)` must use same observed player and selected identity reference within read deadline, rechecks exact immutable original key+owner/character/vehicle/terms, returns settled only for positive exact linked historical receipt; released only definitive stored original release, unknown remains unknown. Read-only, no reserve/pay/release. Existing exact-key recovery for retained old quotes remains. Historical paid receipt doesn't assert current tank/balance, nor does discovery itself imply any new purchase. Future trusted UI host must discover after reconnect before presenting a fresh payment; no automatic retry or persistent client key. No CEF/boot/remotes/activation or actual rates/GTA in this slice.
- Tests `test/vehicle-typed-station.test.cjs` actual private station + PGlite lost reservation COMMIT/unknown pending blocks new, lost payment COMMIT/fresh selected reconnect no driver exact discovery, rollback after debit, original definitive stale release, wrong actor/opaque row/expiry, immutable intent and unreserved receipt SQL rejection. Existing `test/vehicle-fuel-postgres.test.cjs` opt-in `REGAL_DISPOSABLE_FUEL_PG_URL` additionally concurrent migration/reservation on independent connections, blocked direct new typed write, historical replay and reconnect exact discovery; isolated fresh loopback regal_test only, no new CI env/workflow. Operator actual native/price policy, durable reconnect UI routing and permanent unresolved policy remain separate.

- Reconnect presenter: explicit trusted `durableRecovery:true` on private Refuel bridge requires durable station discovery and `recoverOriginal(player, opaqueRow)`. Exact already-observed row is read with a fresh ≤8s selected-owner guard, same player + selected identity reference, immutable original key/vehicle/terms; no latest-row replacement or amount-based matching even after initial read TTL. Existing `recoverDiscovered` deadline unchanged. This is a trusted capability held only by the host, never browser IPC. Unknown blocks quote/pay/refresh; known historical receipt or definitive stored release allows explicit fresh read only. Approved A layout retained; reconnect omits current station, vehicle, bounds and tank. All transport/activation/config/native acceptance remain closed. Existing real PG fuel opt-in also checks exact renewed receipt and foreign scope rejection.

### Electro — separate energy foundation (migration 120, closed)
- `electro.js` is an explicitly prepared, server-private initialization and nonredeemable estimate domain. Operator supplies version, registered model, exact energy unit and tariff unit identifiers, integer scale/capacity, explicit station location/dimension/radius and per-model whole-dollar price per tariff unit; independent approved digest must match canonical versioned manifest. No real unit, model assignment, station, tariff, capacity, conversion, native provider, consumption or charging implementation is provided. Synthetic fixture names are not operator settings.
- Migration 120 seeds an immutable per-vehicle storage-kind discriminator from existing liquid rows without altering volumes or inferring contents. Every liquid INSERT/moved ID and energy INSERT claims the same unique storage kind; conflicting storage denied even across transactions. Existing legacy/typed initialization returns conflict on this specific SQL constraint; no mixing, automatic conversion, deletion or overwrite. Energy storage is immutable historical initialization, version/digest and model/character FK, and exact approved unit/scale/capacity; no current charge tracking yet. Future ownership transfer/deletion requires explicit retention policy, not weakening history.
- `createElectroHost` requires explicit nativeReadAccepted, trusted actual garage driver observer, selected identity, eligibility callback and accepted exact permanent energy proof + independent verifier. Only selected owner/character/model/generation and actual station allowed, bounded 8s and max4 operations, owner then vehicle SQL locks, guard across awaits and proof resampled before insert/final transaction return and after COMMIT. Historical initialization returns current:false; exact replay only when same proof and approved version/digest, unknown response recoverable through exact fresh initialization read; incompatible existing liquid or altered evidence fails closed. No client model/location/price/native claim. Estimate requires same stored initial energy and fresh matching native proof/revision; changed evidence is stale, no false current authority, no write or payment.
- Exact integer billing: quantity × price / configured integer scale, divisible only, gcd step and max ≤ headroom and actual scoped cash, no rounding or liquid ml. Test-only example 4500 energy subunits headroom, scale 1000, $21 tariff → 4000 subunits/$84, not 4500. No quote token/redeemability or UI activation. Existing AЗС still reports Electro unavailable until accepted energy policy and native semantics and subsequent actual charge storage/settlement are implemented.
- Disposable PGlite `test/vehicle-electro.test.cjs`; existing real PostgreSQL `test/vehicle-fuel-postgres.test.cjs` / `REGAL_DISPOSABLE_FUEL_PG_URL` extended for concurrent migration/init, racing liquid/energy exclusion and exact estimate (no new CI env). No GTA/native acceptance, boot, public routes, flags or actual operator config.

### Electro usage observations (migration 123, closed opt-in)
- `prepareElectroUsage` adds an append-only historical transition chain anchored to migration 120 immutable initialization, not a second mutable charge store. Exact previous revision/amount, integer remaining and consumed delta, no negative/increased energy, unique native revision and initial-revision ABA prevention. SQL trigger serializes on the initial storage row and rejects gaps/replaced previous amounts; immutable edits/deletes. Existing storage-kind exclusivity and owner/model/version/digest/unit/scale/capacity bindings remain.
- Explicit `usageObservations:true` also requires a separate accepted synchronous `verifyConsumption(player, scope, transition)` provider in existing private Electro host. `observeUsage(player, expectedRevision)` is trusted host-only CAS against exact latest revision (initial 0), with accepted observed actual energy proof plus exact independently verified consumption transition. Current selected owner/driver/generation/station, bounded operation, ordered ownership SQL locks, fresh proof repeated around writes, before return and after COMMIT; revoked or ambiguous result unknown, no automatic retry. No client-supplied energy amount, model, price or native revision. Negative or increased charge is denied, identical current evidence unchanged, reused native revisions denied. Historical read `readUsage(player)` has no write; requires exact current accepted native evidence matching latest persisted projection; lost COMMIT can be checked without appending again (if a later observation supersedes it, read reports only actual latest, not inferred original receipt).
- Nonredeemable estimate with explicit usage mode uses only the matching latest durable remaining amount and actual current proof/cash; stale or unverified evidence unavailable. Old host without opt-in fails closed once usage history exists, including native ABA to initial value. Initial row remains immutable; no payment, charging, automatic telemetry, driving-cycle consumption, real GTA native provider or actual operator policy. Current implementation samples only in the existing verified station context; no claims of autonomous consumption telemetry. Future actual charging requires separately verified native semantics, exact charge intent/receipt and atomic ledger integration; no broadening append trigger.
- PGlite entry-point tests in `test/vehicle-electro.test.cjs`, existing real-PG opt-in `REGAL_DISPOSABLE_FUEL_PG_URL` in `test/vehicle-fuel-postgres.test.cjs` extended concurrent migration/CAS and gap rejection; no new environment or workflow. Retention restrictions unchanged.

### Личные автомобили: телефон и завершение временной диагностики

Исторически PR139 предоставил read-only команду `/mycars` и следующую страницу
без нативного спавна, цены или выдачи транспорта. Приёмка PR148 и PR152 в GTA
подтвердила собственный пустой список в ↑ → Гараж и возврат игрового управления
через Esc. Поэтому временная команда и её отдельный переключатель
`REGAL_OWNED_CARS_READ_ENABLED` удалены; старый параметр запуска игнорируется.
Включение телефона не изменено; если оператор отключил телефон, отдельного
чат-обхода нет. В отдельном QA действуют собственные разрешённые признаки.

Эквивалентное чтение остаётся в `phone/preview-session.js` и
`phone/garage-read.js`: фактические записи существующего ownership SQL,
точная выбранная личность и текущая сессия, не более 25 строк за страницу,
следующий cursor только на сервере, без передачи внутренних ID, без
выдачи/возврата/спавна/платежей. Реальный пустой список отличается от
ошибки или неизвестного состояния. Никаких новых миграций и прав.
Физический гараж требует отдельной подтверждённой площадки; его флаг не
затронут. Проверки `test/phone-preview.test.cjs`,
`test/phone-garage.test.cjs`, `test/vehicle-ownership.test.cjs` и
`test/visible-preview-boot.test.cjs` сохраняют покрытие выбранного
персонажа, чужих машин, страниц, деталей, пустого состояния и потери
контекста. После удаления команды нужна повторная нативная проверка;
не считать результат предыдущего PR фактом установки нового кода.

**Закрытый waypoint: наблюдаемая остановка.** Обычный `readOwnedNativeLocation` сохраняет прежний read-only контракт. `withOwnedNativeLocation` теперь требует отдельный `readOwnedStoppedLocation` от того же paired native adapter: повторяет существующий `stopped()` (engine строго false и все три компонента velocity строго ноль) до и после каждой native выборки. Отсутствие getter, движущийся/заведённый автомобиль даже с совпадающими координатами, потеря identity/model/dimension/native reference/generation или несовпадение позиции при route callback исключают подтверждение. Остановка проверяется до/после SQL, на границе waypoint и при возврате результата; потеря proof не восстанавливается в том же callback. Никакого route по обычному location-only адаптеру. После попытки, потерявшей proof, сохраняется unknown без повторного native вызова. Это консервативное наблюдение остановки, **не** статус парковки или доставки. Флаг/boot не изменены. Lightweight fixture тестирует настоящие lifecycle/native/session/route модули с подменой SQL/native pool; GTA и фактические getter не проверены.

### Закрытая проверка области гаража

Запросы гаража фиксируют исходный native numeric ID, точный объект игрока из pool.at/exists и стабильную выбранную identity, а не только одинаковые owner/character поля. После SQL и перед ответом/действием область проверяется повторно, наблюдаемая потеря области отзывает claim. Native/RAGE callables сохраняются до последней проверки; свободное место проверяется повторным ограниченным обходом, удаление требует текущей scope, того же автомобиля и пустой парковочной позиции. Это ограниченные проверки между native callbacks, не атомарная гарантия RAGE. Проверены автотестами с PGlite и native doubles; настоящая GTA-приёмка и флаг гаража по-прежнему не включены.

### Private server indexed mod evidence (not native acceptance)

`customs-native-read.js` adds only `createCustomsNativeReadProbe({mp,catalog,approved,nativeGetterAccepted:true,garage,getIdentity,db,now})` → `{read(player),invalidate(player)}`. The explicit acceptance is an operator gate for the actual server getter on the target RAGE build, not a default and not proof that this code has been exercised in GTA. [RAGE's server-side `Vehicle.getMod` example](https://wiki.rage.mp/wiki/Vehicle::getMod) documents the indexed getter; [the model `getNumMods` query](https://wiki.rage.mp/wiki/Vehicle::getNumMods) is documented on the client. The server API list does not establish a server-side toggle getter, compatibility enumeration or permanent modification revision: see [Vehicle functions](https://wiki.rage.mp/wiki/Vehicles). Do not use a client-supplied count or mod value as server authority, or guess compatibility from a stock integer.

- Requires exact explicitly approved version/digest/model policy and station geometry from `createCustomsCatalog`, the real private garage observer with selected identity and opaque active generation, native player/entity pool identity, living sole driver seat, actual same-world station position, and stopped engine/zero velocity. Read-only owner/model is independently verified by the existing `readOwned` PostgreSQL query. Exact generation, model hash (signed/unsigned equivalence against `mp.joaat`), native object/id, station, position and selected owner are checked before/after SQL and each indexed native read; stale, moving, recycled, invalidated or foreign scope denies evidence. Eight seconds monotonic, one pending per player/character and four globally. Only the actual owning lifecycle may use `invalidate` on seat, death/spawn, quit, session, teleport, station or focus loss; no new native event registrations or public endpoint.
- Calls documented `entity.getMod(nativeSlot)` only for the already approved model's indexed slots within the deliberately narrower ordinary [RAGE mod-type list](https://wiki.rage.mp/wiki/Vehicle_Mods) (0–16, 23–46, 48). Structural catalog slot bounds alone never authorize a native call. Toggles, unknown 47, and special/ambiguous extension types remain unread even if configured as index. Two equal bounded samples yield private `{code:'sampled',sample:{kind:'indexed-sample',model,catalogVersion,catalogDigest,values:[{slot,nativeValue,option}],unread}}`; unmatched valid integer is mapped to `option:null`, never default stock. Missing/malformed/throwing getter or inconsistent values gives no sample; no fallback to client or toggles. `unread` lists unsupported-by-this-probe slot types. The probe does not enumerate native compatibility, read or write money, expose raw entity handles, produce a quote, or assert a successful native installation.
- Distinct shape with **no revision**, no `kind:'confirmed'` and no permanent proof. Equal discrete samples cannot rule out invisible ABA, preview or external transitions. Do not feed this directly to `createCustomsSession`/`createCustomsObservationStore`; their stricter accepted revision/complete-permanent-provider contracts remain unchanged. Actual GTA acceptance still needs separately measured station, operator model-slot-option and price evidence, verified target build/API semantics (including toggles), authoritative revision/lifecycle and preview restoration. Native installation, atomic debit/recovery and access to CEF remain deliberately closed.
- `node --test test/vehicle-customs-native-read.test.cjs` uses real disposable PGlite ownership and the actual paired garage/native lifecycle with simulated native objects. These test numbers/coordinates are synthetic, not a real operator manifest. No flags, boot, production schema, setters or UI changes.

### LS Customs: закрытый расчёт и восстановление незавершённой установки

Отдельный доменный модуль `customs-settlement.js` и миграция 124
не подсоединены к boot, клиентским событиям или CEF. Таблица
`regal_customs_install_intents` не мигрируется при обычном старте.
Текущий сервер и флаги не меняются.

1. Принятый нативный хост проверяет выбранного владельца/водителя,
   конкретную машину и станцию, точную утверждённую версию каталога,
   текущую полную **постоянную**, не preview-наблюдаемую конфигурацию.
   Серверный непрозрачный ключ и ожидаемые условия создаются до операции.
   `begin` сохраняет отдельный pending intent, сериализует по владельцу
   и машине, проверяет цену из каталога и наличие денег в момент запроса.
   Списания или изменения машины нет. Повторный ключ либо другая попытка
   при pending возвращает восстановление, а не новый нативный вызов.
2. **Обязательная будущая интеграция:** с момента pending хост должен
   удерживать именно эту машину в недоступном для обычной езды состоянии
   до конечного результата, блокировать повторную установку/поездку,
   а при реконнекте/перезапуске обнаруживать pending через `readPending`.
   Перед восстановлением проверяется сохранённое состояние и актуальная
   машина; нельзя повторять setMod вслепую. Пока такой lifecycle и
   постоянное доказательство не приняты в GTA, нельзя включать расчёт
   или публичную механику. Нативный вызов не входит в SQL-транзакцию.
3. `settle` принимает лишь точное следующее сохранённое наблюдение
   того же автомобиля, каталога и владельца, где изменена **ровно одна**
   согласованная деталь и новая native revision отличается от исходной.
   Хост обязан отзывать текущую операцию через invalidate при смерти, смене персонажа,
   выходе или потере нативного владения. Ограничение ожидания 8 секунд
   не отменяет durable pending. Хост синхронно подтверждает постоянную конфигурацию перед/после
   критических запросов и перед COMMIT. Списание из существующего
   денежного журнала и терминальная квитанция paid атомарны; SQL
   запрещает квитанцию без точной проводки владельца, суммы и баланса.
   Если после нативного изменения денег не хватает, остаётся pending
   (не paid). Хост обязан безопасно компенсировать изменение и доказать
   возврат исходного состояния. `cancel` допускает только такое
   проверенное восстановление и не списывает/не возвращает деньги.
4. Unknown ответ или разрыв связи не означают rollback либо повторную
   покупку: `recover` и `readPending` читают точный результат только
   выбранного владельца, даже после выхода из мастерской. История
   терминальных квитанций неизменяема. Повторное settle exact key
   возвращает квитанцию без повторной оплаты.

Текущая проверка на реальном изолированном сервере RAGE:MP подтвердила
один сырой round-trip getMod/setMod для временного Sultan, slot0:
255 → 0 → 255; машина и отдельный сервер штатно удалены.
Это **не** визуальная совместимость в GTA, не смысл значения 255
(не утверждать «сток») и не подтверждение долговременной установки.
Доменная изолированная PGlite проверка использует синтетический принятый
host, не подменяет настоящую GTA и PostgreSQL. Следующая проверка:
реальный клиент, отображение детали, восстановление после перезахода,
подтверждённая привязка машины/станции/совместимости и карантин pending.

### Закрытая защита гаража на время незавершённого тюнинга

`customs-quarantine.js` предоставляет только приватный `createCustomsLifecycleGate(db)`
для будущего доверенного хоста. Опциональный `withVehicleAccess` в `createLifecycle`
оборачивает выдачу и возврат машины тем же порядком блокировок PostgreSQL,
что и расчёт Customs: выбранный персонаж, принадлежащая ему машина,
проверка pending. После ожидания повторно проверяется игровая сессия.
Незавершённая запись блокирует операции с конкретным транспортом даже после
перезапуска registry; ошибка БД или неподтверждённое владение не даёт разрешения.
После подтверждённой терминальной квитанции гараж снова доступен. Ошибка
подтверждения SQL после вызова не означает, что машина исчезла: существующий
native generation остаётся в registry, автоматического повтора нет.

Приватный gate не подключён к boot и не заменяет проверку владения/постоянной
конфигурации при выдаче. Он **не блокирует уже начатую езду** и не заменяет
нативный карантин существующей машины. До включения Customs также нужны
доказанное ограничение управления живой машиной, восстановление после
рестарта, проверка совместимости и фактическое состояние после нового spawn.
`test/vehicle-customs-quarantine.test.cjs` использует disposable PGlite и
native doubles; не считается реальным тестом GTA или PostgreSQL-сервера.

Дополнительный изолированный PostgreSQL-прогон 27.12 подтвердил новую
блокировку с двумя реальными соединениями: при занятой строке персонажа
истекает lock_timeout, нативный callback (подмена) не вызывается; после
снятия блокировки и закрытия pending возврат доступен. Ровно одна проводка,
повторная авторизация и восстановление квитанции подтверждены, отдельная
БД штатно завершена. Это проверка БД и доменной границы, не тест GTA.

### Закрытое восстановление оплаченной комплектации

`customs-restore.js` — приватная read-only проекция `createCustomsRestorePlan`.
Владелец и выбранная сессия проверяются до и после транзакции с теми же
блокировками персонажа/машины. Pending приостанавливает выдачу плана; без
оплаченных квитанций результат `none` (это не утверждение о стоке).
Для каждой позиции берётся только последняя paid-квитанция в утверждённом
каталоге, с точной проводкой и двумя непротиворечивыми полными снимками,
отличающимися ровно на купленную позицию. Cancelled и дополнительные
наблюдения сами ничего не предоставляют. План содержит семантические
`slot/option/revision`, а не raw native values; `current:false`,
`applyEnabled:false`. Невалидная история, новый каталог без принятой
миграции, таймаут БД или смена сессии закрывают доступ. План не запускает
спавн и не предоставляет права на native setter; будущий хост должен
повторять проверку под lifecycle lock, доказать совместимость модели,
проверить фактическое состояние после нового spawn прежде чем выдать авто.

Важно: официальная документация RAGE:MP для JS `Entity::freezePosition`
и `Entity::isPositionFrozen` описывает **client-side** API, не серверную
гарантию неподвижности. Не использовать клиентский ack как доказательство
безопасности оплачиваемой установки. Пока нет фактически проверенного
серверного карантина живой машины/штатного восстановления, тюнинг отключён.
Ссылки: https://wiki.rage.mp/wiki/Entity%3A%3AfreezePosition и
https://wiki.rage.mp/wiki/Entity%3A%3AisPositionFrozen.


### Автосалон: отзыв предложения по нативному жизненному циклу (закрытая ветка)

Серверный `dealer-adapter` отзывает точное поколение меню на фактических событиях `playerDeath`, `playerSpawn`, начала/завершения входа и выхода из транспорта и `playerQuit`. Не полагается только на совпадающие координаты/здоровье после SQL: произошедшая смерть или смена места в машине не позволяет старому предложению ожить. До завершённого native перехода или spawn новое открытие/покупка/подтверждение квитанции не допускаются даже при старых getters. Наблюдаемый отзыв во время списания или ACK откатывает транзакцию; отдельные свежие чтения квитанций и повторное явное открытие сохранены. Уже совершённый COMMIT не отменяется и не повторяется: его результат восстанавливается по существующему долговечному ключу. Не заявляется обнаружение ненаблюдаемого ABA или физическая приёмка GTA. Четыре RED/GREEN теста действительного серверного адаптера на отдельной PGlite воспроизвели ошибочное списание $100, подтверждение квитанции и открытие при отозванном контексте; после исправления подтверждены атомарный rollback и новый явный выбор. Продолжить действительный нативный тест только на проверенном профиле автосалона. Флаги, boot, координаты, цены и публичная сборка не изменены.

### АЗС: изолированное подключение штатного boot и общего E (не включено)

`refuel-private-boot.js` подключает настоящий RAGE-транспорт после установки настоящего Garage lifecycle только при `REGAL_PRIVATE_REFUEL_ENABLED=1`, `REGAL_PRIVATE_REFUEL_NATIVE_ACCEPTED=1`, `REGAL_PRIVATE_REFUEL_UI_ACCEPTED=1`, auth/garage, закрытом `127.0.0.1:22205`, `announce=false`, отдельной БД `regal_test`. По умолчанию флаг **false** и профиль не создан. Нужен операторский `REGAL_PRIVATE_REFUEL_PROFILE_JSON` (`{raw,approved}`), точный SHA-256 исходных UTF-8 байтов в `REGAL_PRIVATE_REFUEL_PROFILE_SHA256` и независимая проверка существующего approved-каталога. Пин защищает от случайного изменения согласованного профиля, не заменяет доверенный источник или нативную приёмку. Координаты dimension 0, отделены от настоящих точек гаража и спавна; прочие серверные модальные системы (инвентарь, телефон, работы, автошкола, автосалон, Fleeca, QA и др.) в этом **первом отдельном пилоте** должны быть выключены. Это не готовый общий диспетчер серверных модалей. Общее клиентское владение UI остаётся единственным: пассивные слушатели станции не открывают окно до подтверждённого объявления сервером. Только один общий E, существующий HUD показывает «АЗС» при подтверждённой остановке с выключенным двигателем; старые взаимодействия имеют прежний приоритет. Нормальный режим без объявления не показывает подсказку и не отправляет refuel-события.

Серверный приватный lease привязан к фактическому зарегистрированному автомобилю, водителю, выбранному персонажу и станции; проверка и потеря scope наблюдаются при каждом использовании и тике 250 мс. Раздельные native lifecycle и закрытие отзывают точную сессию. При первом действительном обращении на отдельной БД идемпотентно готовятся миграции typed fuel/intent (114), без инициализации при старте или запросах без допуска. Владелец и точная сохранённая модель проверяются существующим гаражом и доменным SQL. Прямой E не передаёт цены/точки/объём до действительного меню и quote. Никакие начальные объёмы/типы/тестовые автомобили не создаются автоматически. Для реального первого пилота требуется реальный измеренный профиль станции, согласованная политика/ассеты, отдельный тестовый персонаж с фактически подготовленным тестовым транспортом и баком; затем нативная проверка в GTA входа, HUD/E, двигателя, интерфейса, оплаты/восстановления, выхода, сохранения. В этой ветке не установлен ни один из этих реальных профилей.

RED/GREEN тесты используют настоящий `packages/rp/index.js`, действительный `garage`/native registry с подменой RAGE объектов, сгенерированный `client_packages/index.js`, реальный `refuel/app.js` и disposable PGlite. При подтверждённом тестовом баке 0.5 л и фиктивной цене $21/л реальная JS/SQL цепочка оплачивает 1 л один раз, сохраняет 1.5 л, отвергает повтор; закрытие выпускает HUD/курсор, наблюдённый запуск двигателя отзывает старый lease. В тесте явно фиктивные координаты, модель нативного транспорта и ассеты; не свидетельство реального GTA, реального тарифа или установки. Публичный флаг false, рабочий сервер не развёртывается. Electro остаётся недоступным для оплаты до отдельной принятой системы энергии.

### Автосалон: последний серверный барьер перед COMMIT (закрытая ветка)

Покупка и подтверждение квитанции используют `database.js` с синхронным `beforeCommit`-guard: проверка исходного контекста выполняется после завершения callback транзакции непосредственно перед вызовом сохранённого COMMIT. Наблюдаемые смерть/спавн при покупке или смена выбранного owner при ACK на этой границе дают ROLLBACK; деньги, запись владения, журнал оплаты и сама квитанция остаются согласованными. ACK не скрывает уже сохранённую неподтверждённую квитанцию. Новое явное открытие или точное восстановление квитанции после восстановления контекста штатно работают. Это не отмена уже отправленного/подтверждённого COMMIT и не мониторинг ненаблюдаемого ABA после проверки. Два RED/GREEN теста используют настоящий `dealer-adapter`, настоящий `database.js` и одноразовую PGlite через локальный pg-driver double; флаги, boot, клиентский вход, реальные координаты и цены неизменны. Игровая отдельная приёмка предшествует активации.

### Закрытый нативный шаг восстановления после спавна

`customs-native-restore.js` — приватный `createCustomsNativeRestore`, без
boot, переключения флагов и удалённых событий. Использует только официальные
серверные `getMod(type)` и `setMod(type,index)` для консервативного набора
индексных позиций. `nativeRestorationAccepted:true` означает, что доверенный
хост заранее принял **точный каталог, модель и значения** в приватном
сценарии; существующий серверный round-trip Sultan slot0 сам по себе такого
принятия не предоставляет. Нет числового значения или физической
совместимости по умолчанию. При наличии оплаченного toggle либо неясного
индекса весь набор закрывается до первого setter, включая остальные позиции.

`apply({owner,characterId,id,session})` принимает лишь серверный claim. Хост
должен создать новый, недоступный для игроков автомобиль и удерживать его
в отдельном заранее зарезервированном измерении (не 0), с выключенным мотором,
без движения и пассажиров. `resolveQuarantined(claim)` возвращает один точный
серверный объект `{generation,entity,owner,characterId,vehicleId,model,state}`
со `state:'quarantined'`; он не должен быть обычной активной записью гаража.
`isCurrent(claim)` обязан подтверждать действующую сессию владельца.
Приватный адаптер сверяет этот объект, generation, native pool ID/object,
хэш модели, положение, отсутствие игроков в измерении и пассажиров дважды
при каждом критическом чтении. Он не создаёт, не двигает, не разблокирует и
не объявляет автомобиль активным; ни один публичный модуль не вызывает его.

План оплаченных квитанций рассчитывается заново через `withLockedPlan` под
тем же character/vehicle PostgreSQL lock, до первого native вызова; detached
read-only план или данные клиента не принимаются. Все позиции проверяются
до первой записи. Пропущенный срок 8 секунд или потеря сессии прекращают
допуск, без повторного запуска. Сверяются утверждённые readback значения и сохранённые
покупки, а после каждого вызова — полный набор оплаченных индексных позиций.
Неизвестный результат, потеря точного объекта, изменение generation,
ошибка setter или COMMIT не разрешают автомобиль. При попытке записи именно
этот объект и generation выводятся из повторного применения до конца
процесса; переиздание экземпляра адаптера запрет не снимает. Никаких
повторных списаний, автоматического повтора или компенсационного setter.
`sampled` с `releaseEnabled:false` — только совпавшее серверное наблюдение,
**не** доказательство постоянства, визуальной корректности или безопасности
выдачи. После перезапуска необходима новая точная проекция оплаченных
квитанций. Будущему lifecycle всё ещё необходимо отдельно подтвердить
удержание изолированного измерения, проверенное создание/уничтожение,
модельную совместимость, отображение в GTA, повторный вход и безопасную
активацию. Нельзя считать клиентский freeze серверной гарантией.

Официальные API: [setMod](https://wiki.rage.mp/wiki/Vehicle%3A%3AsetMod),
[getMod](https://wiki.rage.mp/wiki/Vehicle%3A%3AgetMod),
[Vehicle Mods](https://wiki.rage.mp/wiki/Vehicle_Mods),
[getOccupants](https://wiki.rage.mp/wiki/Vehicle%3A%3AgetOccupants),
[Pool::toArray](https://wiki.rage.mp/wiki/Pool%3A%3AtoArray),
[Pool::length](https://wiki.rage.mp/wiki/Pool%3A%3Alength),
[Entity::dimension](https://wiki.rage.mp/wiki/Entity%3A%3Adimension).
`test/vehicle-customs-native-restore.test.cjs` использует реальную доменную
запись paid в disposable PGlite и подмену RAGE native pool/vehicle. Это не
проверка в GTA и не фактическая приёмка карантина. Все флаги остаются прежними.

### Закрытая подготовка транспорта в карантине LS Customs

Опциональный серверный путь существующего `vehicles/session.js::install`
принимает **только доверенный** `customsStage` от будущего приватного host:
`privateNativeTest:true`, `runtimeConfig:{bind:'127.0.0.1',announce:false,port:22205}`,
`databaseUrl` выделенной `regal_test`, `nativeIsolationAccepted:true`,
`nativeRestorationAccepted:true`, заранее измеренные оператором точка
`point:{x,y,z}`, heading [-180,180], выделенный ненулевой dimension (отличный
от гаража), утвержденные `catalog,approved`. Точка/параметры отсутствуют
по умолчанию. Host обязан независимо подтвердить, что реальный store
относится к изолированной тестовой БД, миграции подготовлены и dimension
зарезервирован, исключает переход туда другими системами. Ни основной порт,
ни общий игровой мир, ни обычный QA профиль не допускаются. В `index.js`
этот режим **не подключён**, manifest не менялся, штатная обычная
парковка без установки этой опции не меняется.

Методы приватного объекта гаража `stageOwnedForCustoms(player,identity,id)`
и `discardOwnedCustomsStage(player,identity,id)` не remotes, не CEF, не
принимают координаты/модель от клиента. В режиме подготовки обычные
spawn/return закрыты, registry та же, отдельный публичный fleet не
создаётся. Привязан текущий выбранный владелец, kiosk, подтвержденная
модель из каталога, один staging во всём runtime. Повторный запуск
гаража на том же native event bus запрещён для этого режима.

Native adapter в одной транзакции проверяет durable ownership/отсутствие
pending intent; только затем создаёт **новый** объект непосредственно в
выделенном dimension через документированное
[Vehicle::Vehicle](https://wiki.rage.mp/wiki/Vehicle%3A%3AVehicle)
с `locked:true,engine:false`. Проверяет целостные ограниченные
native pool snapshots до/после, отсутствие чужого транспорта и
игроков в этом dimension, exact object/ID/model, позицию,
locked/off/zero velocity/no occupants, отсутствие streaming для
каждого текущего игрока
([Vehicle::isStreamedFor](https://wiki.rage.mp/wiki/Vehicle%3A%3AisStreamedFor),
ожидается строго boolean false; документированный пример использует
его как predicate). Эти проверки — ограниченный readback, **не доказательство**
атомарной изоляции в конкретном RAGE runtime; это ещё нужно подтвердить
живым локальным тестом. Если native API отсутствует, создаёт в другом
dimension, возвращает ранее существовавший объект, изменяет состояние
или невозможно доказать отсутствие streaming, не устанавливать тюнинг,
не выдавать машину, не повторять allocation: карантин/неопределенность
удерживает registry slot. При известном именно созданном пустом объекте
допустима точная защитная попытка уничтожения; она не доказывает,
что ранее не было видимости.

Только после положительного acknowledgement первой транзакции запускается
существующий `customs-native-restore` **во второй** транзакции под теми же
ownership locks; нет вложенного SQL lock, новой оплаты, выдачи транспорта
или публичной проекции. `sampled` означает исключительно подтверждение
native getter в приватном scope, `releaseEnabled:false`; `none` означает
отсутствие платного плана, а не доступность автомобиля. Неопределенная
запись/видимость не повторяется, отображаемый registry status unavailable.
Точная ручная серверная операция discard в актуальном owner scope разрешена
лишь после свежей проверки изоляции/пустоты/ownership/no pending и
подтвержденного отсутствия того же entity после destruction. Потеря
scope, появление игрока/streaming, потеря ACK, foreign/recycled ID
не авторизуют выдачу. Неизвестный stage может требовать контролируемого
восстановления оператора на отдельном стенде. Публичный release намеренно
не реализован; **не активировать** до отдельного нативного принятия
фактической изоляции, внешнего вида деталей, жизненного цикла и
проверенного контракта безопасного transfer/release.

Репродукция: `node --test test/vehicle-customs-stage.test.cjs` через реальный
garage install/registry/native adapter/settlement+restore с PGlite и
подменами RAGE pool, не GTA. Стимулы: единственный платный индекс,
отсутствие повторной оплаты, отказ чужого/занятого dimension/pending,
ошибка visibility и неопределенный ACK, неверный профиль/повторная
регистрация, потеря streaming при native setter. Native game proof
пока отсутствует.


### Закрытый ordinary bootstrap LS Customs (не опубликован и не активирован)

`customs-stage-private-boot.js` подключён к настоящему ordinary
`packages/rp/index.js` и использует ровно один существующий garage session,
lifecycle и native handles. Новый manifest flag
`REGAL_PRIVATE_CUSTOMS_STAGE_ENABLED=false`. Для отдельного будущего
профиля оператор должен явно передать значение 1, auth/garage,
`REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_ISOLATION_ACCEPTED=1` и
`REGAL_PRIVATE_CUSTOMS_STAGE_NATIVE_RESTORATION_ACCEPTED=1`. Принимаются
только `127.0.0.1:22205`, `announce=false`, отдельная заранее
подготовленная PostgreSQL `regal_test`, обычная авторизация; QA DB,
monitor и любые другие активные `REGAL_*_ENABLED` отклоняются (кроме
`REGAL_AUTH_ENABLED`, `REGAL_GARAGE_ENABLED`, самой опции stage и
выбора внешности до выбора персонажа). Не использовать профиль основного
сервера и не передавать его БД. Совмещённые Fleeca/АЗС и обычная выдача
гаража не запускаются из stage-запроса, даже если его конфигурация неверна.

`REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_JSON` — точный UTF-8 JSON
(до 131072 байт), SHA-256 исходных байтов —
`REGAL_PRIVATE_CUSTOMS_STAGE_PROFILE_SHA256`. Корневые ключи строго
`{bay, stage, catalog, approved, target}`:

- `bay`: `{kiosk:{x,y,z},slot:{x,y,z},dimension:0,heading}`, строго
  совпадает с нормализованным отдельно заданным `REGAL_GARAGE_BAY`;
  точка выдачи и kiosk разнесены, оба вне спавнов;
- `stage`: `{dimension,point:{x,y,z},heading}`, измеренный оператором
  закрытый point в отдельном nonzero dimension (не обычный мир);
- `catalog,approved`: существующий проверяемый Customs catalog/digest,
  модели из approved, физические места dimension 0 разнесены с гаражом и
  спавнами; никаких guessed значений;
- `target`: `{owner,characterId,vehicleId,model}`, один **существующий
  выделенный тестовый** `account:<id>`, действительный персонаж,
  конкретный собственный durable vehicle id и модель approved catalog.
  Не использовать настоящие аккаунты игроков. Не публиковать профиль
  или реальные идентификаторы.

На boot не инициализируется БД и не создаётся NPC/машина.
При первом допущенном private stage проверяются существующие миграции
46,47,102,124 на уже подготовленной отдельной БД; adapter не выполняет DDL
или создание paid/order/vehicle fixture. Обычные `regal:garage:*`
remotes, подсказка и доступ к меню не регистрируются в данном профиле.
Приватный допуск повторно проверяет selected identity reference и
замороженные owner/character/vehicle/model; смерть, spawn, начало/конец
seat transition отзывают точный pending claim, даже если состояние успело
вернуться к прежнему до окончания SQL. Не допускается повтор ambiguous
создания, списание, публичная выдача, снятие карантина, установка
неоплаченных деталей или автоматический retry.

Проверенный server-local объект из `install(mp,...)` содержит
`stageOwnedForCustoms(player,identity,id)` и
`discardOwnedCustomsStage(player,identity,id)`; вход хранит объект
локально, не публикует его в `mp.events`, chat, CEF, HTTP или глобальном
объекте. Существующий ordinary monitor предназначен для 22005 и не имеет
игрового stage-действия; прежние QA diagnostics — отдельный профиль
22105/regal_qa и не совместимы с этим обычным закрытым запуском. Поэтому
пока отсутствует подтверждённый совместимый авторизованный управляющий
канал из Windows/QA: реальную игру нельзя автоматически выдать за
выполненную проверку. Будущий доверенный server-local контроллер должен
явно принять эту capability в изолированном тесте; публичный remote,
обход защиты или автоматическое снятие карантина недопустимы.

`node --test test/vehicle-customs-stage-boot.test.cjs` — настоящий
bootstrap и garage lifecycle с native doubles и отдельной PGlite:
отказ неверного профиля, pinned actor/vehicle, отсутствие доступа через
публичные события, отказ незаготовленной схемы, восстановление оплаченного
индекса без второй оплаты, lifecycle ABA и запрет публичного выпуска.
`sampled` только серверное наблюдение readback, `releaseEnabled:false`;
нативная изоляция, actual visibility/модель деталей, внешний управляющий
канал и реальные скриншоты GTA ещё требуют отдельной проверки.
