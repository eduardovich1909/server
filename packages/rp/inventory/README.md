# Личный инвентарь · первая версия

Команда `/inv` открывает 100 персональных слотов (5 столбцов, 20 строк). Ключ персонажа и владелец известны только серверу. Возврат пустого списка означает отсутствие вещей; ошибка не маскируется пустым инвентарём. Новым персонажам предметы не начисляются. Каталог миграции содержит типы вещей, а не реальные предметы. Экипировка, одежда, быстрые слоты, рюкзак, окружение, обмен между персонажами, выдача и списание в эту версию не входят.

**Интеграция.** Устанавливать серверный модуль только при включённой аутентификации, подключённой тестовой БД и флаге `REGAL_INVENTORY_ENABLED=1`. Вызов: `require('./inventory').install(mp, {getStore, getContext})`. Функция `getContext(player)` возвращает `null` либо `{owner,characterId}` с двумя строками, полученными из **активной аутентифицированной сессии и подтверждённого сервером выбора персонажа**. Не использовать клиентские значения и не вычислять owner из публичного никнейма. `getStore` возвращает существующий Store персонажей с применённой первой миграцией. Миграция 40 применяется лениво под общей блокировкой миграций, без создания вещей. В `client_packages/index.js` установить `require('regal/inventory-client.js')(mp)` до обработчиков других модалок. Данные не привязаны к текущему временному ID игрока.

**События.** Команда /inv → server validates context → `regal:inventory:open` → CEF ready → `regal:inventory:read(requestId)` → `regal:inventory:state({requestId,status,items?})`. В базовом режиме нет записывающих событий. Ни один режим не принимает ключ персонажа от клиента. Сервер повторно сверяет владельца и выбранного персонажа перед ответом. Ответ с устаревшим requestId игнорируется. ESC и кнопка закрытия освобождают курсор.

**Проверки.** `node --test test/inventory.test.cjs test/inventory-cef.test.cjs`. Для отдельной новой **пустой** PostgreSQL БД `regal_test` на loopback: `REGAL_DISPOSABLE_INVENTORY_PG_URL` и `node --test test/inventory-postgres.test.cjs`. Никогда не запускать условный тест на действующей базе сервера. Для приёмки в GTA: зайти, авторизоваться, выбрать персонажа, вызвать /inv, прокрутить до слота 100, закрыть по ESC и кнопке; проверить повторный вход и не перекрывать экран выбора персонажа.


## Перемещение внутри личного хранилища

При передаче явного `allowMove: true` (включать только вместе с просмотром, например через `REGAL_INVENTORY_MOVE_ENABLED=1`) становятся доступны Drag & Drop и равнозначная форма «из слота / в слот», управляемая с клавиатуры. При выключенной опции сохраняется просмотр, обработчик записи не регистрируется. Можно переложить только целую стопку в **свободный** слот того же персонажа; занятый слот не вытесняет вещь. Предметы и количество клиент не задаёт. После тайм-аута предлагается перечитать состояние без автоматического повтора записи.

Событие `regal:inventory:move(requestId, expectedVersion, fromSlot, toSlot)` требует активного личного просмотра. Применённая под блокировкой миграция 41 добавляет счётчик версии на персонажа, триггер изменений слотов и ограниченный журнал 128 последних успешно принятых операций. Ревизия, владение и занятость обеих ячеек проверяются в транзакции. Повтор с тем же ключом и параметрами не двигает предмет второй раз; устаревший запрос не применяется даже после очистки старой записи журнала. После операции приходит текущий снимок, а не оптимистично перемещённая вещь.

Дополнительные тесты: `node --test test/inventory-move.test.cjs`; опциональный прогон на настоящем PostgreSQL дополнительно проверяет гонку двух независимых подключений, повтор запроса и сохранение после переподключения. До живой проверки входа, курсора, перетаскивания и взаимодействия с HUD в GTA оставлять функции за флагами.

## Внутренний каталог и выдача в свободный слот

`grants.js` не принимает команды клиента напрямую. Миграция 42 выполняется при первом допустимом обращении к закрытому QA-пункту или напрямую в автоматических тестах, а не при старте. Она дополняет серверный каталог: вода (до 5 в новой стопке), бинт (до 10), набор инструментов (1). Предметы и количество в уже существующих слотах не переписываются.

Внутренний вызов `grantToSlot` принимает подтверждённых сервером владельца и персонажа, выбранную сервером ячейку, ключ вида предмета, количество, текущую ревизию и постоянный ID события. Запись слота и запись принятого события выполняются одной транзакцией. Повтор события не создаёт новую стопку; другой запрос с тем же ID отвергается. Перенос и выдача используют общий порядок блокировок и одну ревизию. Журнал принятых выдач пока не очищается; его размер нужно оценить до подключения частых игровых событий.

Подключать к наградам или покупкам только после проверки источника события и общей транзакции с расходом/начислением. Пункт прибытия использует внутренний `grantFirstAvailable` и не выдаёт предмет автоматически, не заменяет и не пополняет занятые стопки. [Сценарий и контроль доступа](../../../docs/WELCOME_SUPPLY.md). Настоящий PostgreSQL: `test/inventory-grants-postgres.test.cjs` через `REGAL_DISPOSABLE_GRANTS_PG_URL` только на новой пустой локальной `regal_test`.


## Проверка взаимодействий в мире

Пункт прибытия использует общий серверный модуль `world-proximity.js`: снимок координат живого игрока вне машины, строго то же игровое измерение, трёхмерная дистанция (3 м для пункта прибытия). Состояние повторно читается после ожидания БД и подготовки схемы перед записью. Координаты не берутся из CEF или события клиента. Это не реализация контейнера «Окружение».

## Экипируемый рюкзак (отдельный режим)

REGAL_BACKPACK_ENABLED=1 регистрирует claimBag, wear, stow и bagMove в пространстве инвентаря, только при активном просмотре подтверждённого выбранного персонажа. Кнопка стартового получения не принимает параметры предмета или ячейки; владелец, единственный экземпляр и первое свободное место определяются сервером. Квитанция получения живёт отдельно от экипировки. Непустой рюкзак снять нельзя; при снятии пустого он возвращается в свободную личную ячейку. Конкурентный перенос и питьё одной версии не списывают и не дублируют предметы.

## «Окружение»: внутреннее хранилище и игровой адаптер

`ground.js` и миграция 45 добавляют хранение заводимых сервером идентификаторов, координат, измерения и стопок. Существующие слоты и ревизии не переписываются. Выброс из личной сетки и подбор в свободную личную ячейку меняют оба хранилища и квитанцию одной транзакцией под общей блокировкой. Повтор принятого запроса не переносит стопку снова. На первом этапе доступны только собственные стопки в пределах трёх метров и в том же измерении: чужой обмен не предусмотрен. На персонажа не более 30 стопок; при достижении лимита операция отклоняется без потери вещи. Автоматического удаления и наполнения слоя нет. Нативная сессия и геометрия передаются только будущим серверным адаптером. Не вызывать из CEF или клиентского события напрямую.

`node --test test/inventory-ground.test.cjs` проверяет операции на PGlite. Для двух независимых PostgreSQL-подключений: `test/inventory-ground-postgres.test.cjs`, `REGAL_DISPOSABLE_GROUND_PG_URL` только с новой пустой loopback-базой `regal_test`.

### Серверный адаптер (выключен по умолчанию)

При явном REGAL_GROUND_ENABLED=1 и только вместе с авторизованным инвентарём: `groundDrop(requestId,version,slot)`, `groundPick(requestId,version,slot,dropId)`, `close()` в пространстве `regal:inventory:`. Стандартный read/state дополняется `ground: {status:"ready",items:[...]}` или `ground: {status:"unavailable"}`. Событие принимает только намерение, подтверждённую ревизию и выбранные слоты/идентификатор; сервер определяет аккаунт, персонажа, позицию и измерение. Перед продолжением после async проверяется текущая сессия; при смене персонажа или закрытии состояние не отправляется. Дополнительный слой не блокирует обычный инвентарь при ошибке базы. До подключения и проверки CEF флаг в боевой конфигурации не включать.

При открытии с включённым «Окружением» сервер отправляет `regal:inventory:open(true)`
перед первым запросом данных. Это позволяет клиенту закрыть серверную сессию даже до
готовности CEF. С выключенным флагом аргумента и дополнительных вызовов нет. Левое окно
появляется только при подтверждённом `ground.status=ready`. Выброс и подбор отправляют только
ревизию, номер личной ячейки и (для подбора) идентификатор из полученного снимка. Предмет не
перемещается визуально до ответа сервера. Это личная механика; нет обмена с другими игроками
или отрисовки пропа в мире GTA.

## Защищённый предмет REGAL DELIVERY

Миграция 51 (явная подготовка профессиональной доставки, не boot) расширяет личные слоты: `delivery_parcel` строго количество 1 и уникальный `parcel_job_id` + `parcel_shift_id`, FK на того же персонажа/смену/заказ; обычные предметы не содержат этих полей. Снимок личной сетки возвращает `parcelJobId` только у посылки. Перестановка в пределах личных слотов сохраняет связь и ревизию. Рюкзак/земля/обычный grant не принимают посылку, ограничения БД дублируют серверный отказ; питьё принимает только water. Других продажи/открытия/передачи между игроками пока нет; при добавлении их требуется такой же запрет. Удаление выполняется только доменом jobs/parcels при подтверждённой сдаче или сроке, совместно с оплатой/XP. Игровая выдача и UI подключены в отдельно выключенном профессиональном профиле: карточка защищённого слота показывает только свежий подтверждённый адрес, нативный маршрут по ID.

#### Native backpack visual diagnostic / P1
Actual GTA session showed inventory-equipped 0/30 but no visible rear mesh; this is not a confirmed server tuple or native asset rejection reason. [RAGE setClothes](https://wiki.rage.mp/wiki/Player%3A%3AsetClothes) identifies component 5 as bags/parachutes and the four numeric arguments; [getClothes](https://wiki.rage.mp/wiki/Player%3A%3AgetClothes) documents drawable/texture/palette object; its component-name table conflicts with setClothes, so use the latter slot contract. [Existing game asset catalog](https://archive.l7y.media/clothing/male/hand/53) identifies male component5 drawable53, ten textures; no build-specific mesh proof or new guessed drawable. Existing reviewed 5/53/9/0 retained. No weapon/parachute grant.
- `setClothes` void success is not proof. Adapter now owns only exact immediate native readback after applying to confirmed empty slot. Silent/mismatched write, unavailable/invalid getters, unsupported model, foreign accessory do not grant ownership. Restore only exact owned tuple; failed restore is retained only while still exactly owned for explicit next reconcile. Actual model-reset hook `nativeReset(player)` retires old native ownership before trusted model reset without changing inventory revision; root owns wiring. No background retry, no arbitrary overwrite, no client claims.
- Optional trusted `diagnostic(status)` callback emits sanitized constant code, component, bounded numeric observed tuple and/or readIssue reason/known bounded native fields. No account/player/character/revision, arbitrary strings, exception text or SQL. Eight per state per minute, dedupe adjacent identical codes. Coordinator may log server-side only; no player chat or new remotes. `applied` denotes exact server-side tuple confirmation, **not visible mesh proof**. On next approved launch: equip empty bag, observe logged code (readUnavailable/occupied/modelMismatch/applyMismatch/applied etc.), verify rear mesh in GTA, stow and verify actual prior slot. If server reports applied but mesh absent, investigate actual client rendering/asset compatibility before changing tuple or adding any provider.
- Tests `test/backpack-visual.test.cjs` include silent setter, ownership loss, native reset, restore mismatch and sanitized sentinel evidence; existing inventory/session/UI regression. Native visual acceptance remains pending; no DB or asset changes.
