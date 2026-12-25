# Наличные · Figma → CEF

Редактируемые состояния в отдельной странице существующего файла REGAL RP, исходные концепты не изменены: [остаток 23:6](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=23-6), [ноль 23:28](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=23-28), [максимум 23:50](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=23-50), [неизвестно 23:72](https://www.figma.com/design/acZimp9UxqaAoVL4VNqnhY?node-id=23-72). Компонент 23:3, Inter; 1920×1080, все элементы редактируемые, без растров полного UI, схемы мира и карты не используются в CEF. Суммы, время и адрес примеры, не live.

| Состояние | Макет | CEF |
|---|---|---|
| Обычное | [Figma](../../concepts/cash-hud/normal.webp) | [1920×1080](../../implemented/cash-hud/normal-1920x1080.webp) |
| Ноль | [Figma](../../concepts/cash-hud/zero.webp) | [CEF](../../implemented/cash-hud/zero-1920x1080.webp) |
| Максимум | [Figma](../../concepts/cash-hud/max.webp) | [CEF](../../implemented/cash-hud/max-1920x1080.webp) |
| Неизвестно | [Figma](../../concepts/cash-hud/unknown.webp) | [CEF](../../implemented/cash-hud/unknown-1920x1080.webp) |

- До верстки сверена фактическая текущая HUD геометрия; новой строке выделен низ существующего map-context, над зарезервированной областью радара, ниже адреса и погоды. Не размещать поверх непроверенной нативной миникарты. При наличии баланса адрес/вода сдвигаются вверх ровно на 60 px, при unknown возвращаются без пустого зазора.
- Макет x38/y723, 154×52 (длинное число 270×52), 30% #0c0e12, белый контур 18%, радиус 5, Inter 12/20. Первый CEF кадр показал max panel 251 px вместо 270; добавлена ширина 270 для ≥13 цифр, повторно снято. В итоговом 1920×1080 x37.67/y723.45, размеры точные. Текстовая ширина 231 px в CEF против 235 в Figma, связанные табличные цифры и шрифт, без обрезки; сохранён нативный логотип и прежние SVG/тени остального HUD, схематичная карта отсутствует в CEF. Небольшая тень текста для читаемости на светлом фоне, не новая градиентная панель.
- Chromium: четыре размера, ноль/обычное/max/unknown, invalid identity/pause, native radarHidden vitals, точное расположение и pointer-events none. [1280](../../implemented/cash-hud/normal-1280x720.webp), [1366](../../implemented/cash-hud/normal-1366x768.webp), [2560](../../implemented/cash-hud/normal-2560x1080.webp), [день](../../implemented/cash-hud/day-1280x720.webp), [ночь](../../implemented/cash-hud/night-1280x720.webp). Настоящие safe-zone, расширенный радар и GTA не проверены.
- `REGAL_CASH_HUD_ENABLED` false до закрытой native acceptance: фактический остаток, покупка/выплата, смена персонажа, HUD/pause/ESC, normal/expanded/off radar, крайние safe zone, FPS. Карта банка и счёт не показаны, нет подстановки нуля.
