# REGAL CONSTRUCTION — строительство (согласовано 23.12)

Владелец выбрал простой цикл вместо бригадной стройки: прораб, бесплатные
каска/форма, взять материал, перенести, короткая анимация строительства,
оплата и XP. С ростом профессии можно открывать дополнительные виды
работ; сложные бригады, транспорт, закупки и мини-игры не входят в первый
выпуск. Не менять текущий курьерский стенд; его нативная приёмка отдельно.

## Утверждённый UI
[Редактируемый Figma](https://www.figma.com/design/dgq3YFXNjpXlJ1aFEIwKdW?node-id=0-1)
восемь экранов 1440×810: 2:9 F3, 2:41 начало, 2:67 получение, 2:84
перенос, 2:101 стройка, 2:121 квитанция, 3:2 активная смена, 2:132 отчёт.
Inter, графит, глобальный #D6293E, короткая E и правый HUD. Серый фон макета
заменяет нативное игровое пространство, не включать его в CEF. Значения
$150/10 XP в образце предварительные, не итоговые тарифы. Владелец
согласовал сначала механики, общий редизайн позднее; UI и серверные
контракты отдельны.

## Контракт и подход
Выбрана отдельная профессия поверх существующего общего денежного журнала,
входа и игровой диспетчеризации. Не переиспользуем таблицу курьера как
строительные задания: у неё посылки, транспорт, rank и отчёт доставки;
смешивание нарушило бы их данные. Не строим отдельную экономику.
Общий lock существующей строки персонажа и проверка активных профессий
исключают параллельную рабочую смену; будущий нативный адаптер обязан
использовать общий lease с автошколой/курьером. Миграция 55 явная.

- Смена содержит подтверждённую точку прораба, уникальный ID, время,
  состояние active/ended и сохранённый итог. Одна активная смена на
  персонажа, повтор закрытия возвращает прежний отчёт.
- Этапы: выдача материала у склада (один защищённый серверный task),
  перенос в пределах строительной зоны, короткое действие у цели.
  Материал — привязанный серверный переносимый prop, **не** продаваемый
  предмет общего инвентаря: с ним нельзя торговать. Будущий native
  адаптер отображает/снимает prop, при разрыве анимация не оплачивается;
  активное поручение восстанавливается после входа, срок не продлевается.
- Сервер хранит замороженные координаты, время/срок, тип и цену/XP; только
  доверенный адаптер выбирает договор и ID. Доставка/движение пешком,
  тот же персонаж, измерение и 3 м от проверенной точки, серверная
  минимальная длительность; proof анимации только от server-side
  lock/таймера, до и после записи выдачи/оплаты — свежий native guard.
  Оплата/XP/терминальное состояние атомарны, повтор не начисляет деньги.
  Просрочка без штрафа; активный непросроченный материал нужно закончить
  перед закрытием. Отчёт показывает лишь оплаченные задания.
- Профиль закрыт `REGAL_CONSTRUCTION_ENABLED=false`, никаких типовых
  реальных GTA координат, комплекта формы или тарифа до нативной проверки.
  Сначала внутренний домен, затем серверная сессия/NPC/проп/анимация, F3/CEF,
  ранг и баланс, ручная приёмка. Не включать непроверенное.

## Приёмка
Проверка PGlite и реального изолированного PostgreSQL (включая гонки),
Node14.10.1/pg8.16.3, owner/lock/proof, конфликты с курьером, повтор входа,
отчёт и точная квитанция. Затем нативное E, проп, анимация, смерть/quit,
фокус и внешний вид в GTA. Не считать браузер или native double игрой.

### Internal client material renderer

`client_packages/regal/construction-material-client.js` installs passive
synced data/stream handlers. The current entity variable, not a delayed callback
value, is read. Model and transform are validated, the local object starts
hidden and noncolliding, and the hand index is resolved from 57005. Attachment
is attempted after at least 150 ms, while entity/pool/handle/dimension and
lease are still valid; reveal only after attachment readback. The 100 ms pulse
checks existing records and the selected local player. At most 64 objects
including unresolved destruction; exact object identity is checked before
cleanup to avoid deleting a new entity with a recycled ID. Same heartbeat
does not extend TTL; stream-out preserves lease history, clear retires the
revision, auth reset prevents stale local display, failure waits for a new
heartbeat. No remote calls or proof for the economy. Real model/offset,
streaming, native collision, visibility and attachment timing must be checked
with two actual GTA clients. Module is not packaged or installed in boot yet.

Native API references: [attachTo](https://wiki.rage.mp/wiki/Entity%3A%3AattachTo),
[isAttachedTo](https://wiki.rage.mp/wiki/Entity%3A%3AisAttachedTo),
[getBoneIndex](https://wiki.rage.mp/wiki/Player%3A%3AgetBoneIndex),
[setAlpha](https://wiki.rage.mp/wiki/Entity%3A%3AsetAlpha),
[addDataHandler](https://wiki.rage.mp/wiki/Events%3A%3AaddDataHandler).

### Closed server composition

The construction adapter may now be registered at server boot only from an
explicit isolated profile. `construction-profile.js` validates dimension 0,
all configured interactions and clearance from existing delivery/school/
garage/spawn points, rejecting mixed configuration without a complete
validated shared profile. Standalone creates the existing coordinator without
a fleet. Mixed profile uses the installed delivery/school coordinator and
fleet, not another native entry guard. If the builder config or native
foreman fails, the new profession is unavailable (existing profile remains).
Boot-selected context and appearance callbacks reapply its own temporary
uniform and material after the committed selected character is available.
The release flags remain false. Client bundle, F3/CEF/E/GPS and actual GTA
acceptance are still pending. The server-only opt-in is for disposable
integration fixtures, not a complete player-facing feature.
