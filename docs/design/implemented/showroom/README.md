# Автосалон · реализация

## Закрытый cash-only CEF (24.12)

[Предложение 1920](cash-offer-1920x1080.webp) · [подтверждение 1920](cash-confirm-1920x1080.webp) · [квитанция 1920](cash-receipt-1920x1080.webp) · [восстановление 1280, тёмный фон](cash-recovery-1280x720.webp) · [2560×1080](cash-offer-2560x1080.webp). [Figma](../../concepts/showroom/README.md) и [сравнение](../../comparisons/showroom/README.md).

Актуальный код: `client_packages/regal/dealer/index.html`, `view.js`, `app.js`, `style.css`; скрыт без native bind/snapshot. `node --test test/dealer-view.test.cjs`; `REGAL_CHROMIUM=/path/to/chromium python tools/check-dealer-visual.py` (переменная необязательна для стандартного Playwright Chromium). Native owner не подключён, нет флага active, это Chromium с отдельной геометрической подложкой. Не GTA.

## Предыдущий прототип (архив)

- [1920×1080, день](1920x1080-day.webp) · [1280×720, день](1280x720-day.webp) · [1920×1080, затемнённый фон](1920x1080-night.webp).
- [Сравнение с концептом](../../comparisons/showroom/README.md).
- Прототип: открой `prototype/demo.html` локально. Переключение варианта и выбранный цвет меняют подтверждённое состояние тестового источника; фото не перекрашивается. `prototype/index.html` — прозрачная основа будущего CEF, без тестовых данных и растра. Она скрыта до получения допустимого снимка состояния. В продакшен-клиент не подключена.
- Ручная приёмка в GTA ещё не проводилась. Сцена в браузере — отдельная тестовая подложка без интерфейса, полученная из выбранного концепта. GTA-клиент должен заменить её нативными машиной, миром и камерой. Оплата и тест-драйв не реализованы и не показаны как действия.

## Повторить проверку

Установить Python Playwright и штатный Chromium (`python -m playwright install chromium`). Запустить `QA_OUTPUT=/tmp/regal-showroom-qa python docs/design/implemented/showroom/prototype/qa.py`. Для уже установленного браузера можно задать `CHROMIUM_PATH`. Проверка не подключается к игровому серверу. Чтобы пересобрать тестовый HTML из ядра CEF, запусти `python prototype/build-demo.py` из этого каталога.
