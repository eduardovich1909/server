# Сверка: автосалон, концепт B → CEF

## Актуальный Figma A → cash-only CEF, 24.12

[Исходник A](../../concepts/showroom/figma-a-1920.webp) → [Chromium](../../implemented/showroom/cash-offer-1920x1080.webp). В браузере та же геометрическая тестовая подложка (плоские прямоугольники), без подписей о native сцене; она добавлена только скриптом проверки, не CEF. Сравнили оба Figma, offer, confirm, receipt и recovery; версия с подтверждением скрывает навигацию и не перекрывает центр. Все 15 Figma-кадров 1920×1080, текст Inter, UI editable, без image fills.

- Верхняя панель 420×97, отступы 48/42; нижние 520/394 px, отступы 48/45. Figma selected y=824, первый браузерный y≈826; уточнили line-height 1.18 и пересняли. Нативный CEF оставляет левую панель свободной при подтверждении. Правый state panel 498 px, 22 px padding, 15 px gap, 58 px button; подтверждение/квитанция совпадают по смысловой и визуальной иерархии. Белый focus ring в браузере намеренный, не декор. Длинные суммы/названия меняют размер/переносятся без обрезки.
- Реальные действия: local arrow/selection → confirm → ровно один command model, отдельное ack и retries, Escape закрывает без ack, удержание Enter не проходит подтверждение. Native generation bind до state, чужой generation игнорируется. Неопределённый ответ не оправдывает повторное списание. Frame без native state скрыт.
- Chromium: 1920×1080, 1280×720 (ночная подложка), 1366×768, 2560×1080; verified Inter font, все состояния, геометрия, границы дочерних текстов и отсутствие JS ошибок. [Подтверждение](../../implemented/showroom/cash-confirm-1920x1080.webp), [квитанция](../../implemented/showroom/cash-receipt-1920x1080.webp), [неизвестный ack](../../implemented/showroom/cash-recovery-1280x720.webp). Ни одного фактического запуска в GTA; native owner, сцена/камера, цены и координаты ещё закрыты.

## Предыдущий визуальный архив

[Выбранный концепт](../../concepts/showroom/B-lower-rail.webp) → [финальный браузерный кадр в том же 16:9](../../implemented/showroom/1920x1080-day.webp).

| Различие первого прогона | Что изменили |
|---|---|
| Название и цена воспринимались уже эталона; у цифр не хватало воздуха. | Подправили межбуквенный интервал и оптическую ширину, не растягивая группы на центр. |
| Палитра стояла примерно на 8 px ниже относительно цены. | Подняли свотчи, сохранили заметную границу активного цвета и клавиатурный фокус. |
| Затемнение нижних углов сильнее закрывало пол, а стрелки терялись на светлом отражении по центру. | Ослабили краевое затемнение и добавили локальный мягкий контраст под центральной навигацией, без сплошных панелей. |
| На PNG нельзя показать честную смену краски или ракурса; герой концепта и цифры сами по себе не игровые. | Состояние осмотра меняется через интерактивные компоненты; на стенде явно указаны тестовые данные и неизменяемое фото. Боевой CEF не содержит сцены, тестовых значений и неподключённых кнопок. |

Открыли через Vision исходные композиции, первый браузерный кадр и переснятые 1080p/720p. Повторный Playwright: 1920×1080 и 1280×720, светлая и затемнённая подложки. Проверены отсутствие переполнения, настоящие DOM/SVG-контролы, мышь, стрелки и Enter, Escape для окна деталей и для выхода, отсутствие растра и неподтверждённых элементов в базовом CEF. Ночное состояние — браузерная симуляция, не GTA. Размерный ряд игры, нативная камера, игровая модель и каталог остаются отдельной приёмкой.

## Активное превью

[Editable Figma 9:34](https://www.figma.com/design/EMtrzyY59Gh0s8m98iEobu?node-id=9-34) / [концепт](../../concepts/showroom/active-preview-1920x1080.webp) / [браузер 1920×1080](../../implemented/showroom/active-preview-1920x1080.webp).

Сопоставлены через Vision: panel 308×116, x806/y919, 4 кнопки 58×58; первичная браузерная версия смещала подписи/кнопки на 2 px вниз и 1 px влево. Исправлен padding, повторная съёмка совпадает по краю/промежуткам. Различия: белый accessibility focus на покупке, фактическое время таймера и отсутствие тестовых подписей/схемы GTA в runtime; это намеренно. Браузерный QA фон синтетический, не игровой кадр. [1280×720](../../implemented/showroom/active-preview-1280x720.webp), [1366×768](../../implemented/showroom/active-preview-1366x768.webp), [2560×1080](../../implemented/showroom/active-preview-2560x1080.webp). Проверены видимость только current active selection, отсутствие перекрытия, мышь и Enter, zoom endpoints/потеря статуса/confirm, старое поколение и смена модели. Native doubles проверяют применение FOV/heading и один debit, фактический игровой ракурс ещё не подтверждён.

## B4 candidate (26.12, not visually accepted)

Owner-selected [16 editable B4 states](https://www.figma.com/design/soAgv5LqbEOx4kAnAraddA?node-id=9-15), contract 9:642/643. All sixteen nodes read through Figma design context; layout adapted to existing vanilla CEF, original source frame untouched. Two exact 8×8 Figma navigation-dot SVG assets downloaded locally (active/idle), no temporary runtime URL, no world raster. Runtime body remains transparent. Design fixture background and “ПРИМЕР ДАННЫХ · НЕ LIVE” marker only in browser harness. Actual selected model/price/cash/receipt from existing private bridge; unavailable characteristics are dashes and unavailable colour is noninteractive. Current selector position from model count/index; dots only for count ≤10 to avoid overflowing (actual numeric position always shown). Confirmation freezes selection (disabled arrows) while retaining the current row. Historical cash is labelled “После покупки”, never current wallet. Invalid/loading before known dealer uses generic name, does not invent Premium Deluxe. Active preview strip/rotation/zoom/timer only upon exact existing native status; optional preview is not invented, existing cash-only contract preserved. No fake payment options/specs/test drive or new server/client commands. view.js, native bridge, shared boot/bundle and flags unchanged.

Baseline geometry: cockpit x220/y800 1480×232, header x48/y40 365×90, close x1678/y40 194×46, optional preview x220/y724 764×62 at 1920×1080. Inter, 30% #101114 and #D6293E only for real primary purchase/ack actions; recovery neutral button. Fixture script `tools/check-dealer-visual.py` updated for all 16 states and 1920×1080, 1280×720, 1366×768, 2560×1080; neutral fixture background for first two, alternate background for remaining. `test/dealer-b4-presentation.test.cjs` exercises actual presenter and unchanged view.js with DOM doubles (not a visual browser test).

**Visual acceptance BLOCKED in assigned executor:** /usr/bin/chromium wrapper targets absent binary; Playwright headless-shell installation attempted to /tmp and failed HTTP 403. Cloud browser CUA could not reach loopback fixture (ERR_CONNECTION_REFUSED; server stopped). No actual Chromium screenshots or resolution-matrix pass are claimed, no GTA acceptance. Candidate not approved for merge until coordinator can run `REGAL_CHROMIUM=/path/to/chromium REGAL_VISUAL_OUTPUT=/tmp/regal-dealer-b4 python tools/check-dealer-visual.py` and inspect/compare screenshots to exact Figma B4 targets. Report actual screenshots and regressions separately; preserve disabled flag.
