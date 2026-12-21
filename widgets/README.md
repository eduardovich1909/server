# Regal RP: виджеты разработки

Оба виджета читают только публичный репозиторий eduardovich1909/server. Токен не нужен. Видны текущий коммит main, открытые PR, включая черновики, и GitHub Actions только для события push на точном актуальном SHA main. «Нет данных» не означает «проверки прошли». Это не монитор статуса или версии игрового сервера.

Текущий этап разработки приходит из публичной ветки `status/regal-public`, файл `widgets/progress.json`. Репозиторный исполнитель обновляет его на старте и при значимых переходах. Формат v1: `schema: 1`, `project: "Regal RP"`, `phase` из `planning/coding/testing/reviewing/waiting/done`, короткие `task` и `detail`, время `updatedAt` в UTC ISO 8601. Данные не содержат секретов, не меняют main и не означают, что игровой сервер запущен. При задержке более 45 минут незакрытая работа помечается как последняя отметка.

- **iPhone:** [инструкция Scriptable](iphone/README-iPhone.md) и [скрипт](iphone/Regal-RP-iPhone.js). Фактическое расписание виджета определяет iOS.
- **Windows, на рабочем столе:** [скин Rainmeter](windows/rainmeter/Regal-RP/Progress.ini) и [установка](windows/rainmeter/README.txt). Скин остаётся за окнами и виден при Win+D. Читает публичный JSON через GitHub API каждые 90 секунд, не требует PowerShell, токена или автозапуска от скина.
- **Windows, запасной вариант отдельным окном:** [Regal-Widget.html](windows/Regal-Widget.html) и [запуск отдельного окна Edge](windows/Open-Regal-Widget.cmd). Текущий этап опрашивается каждые 15 секунд в открытом окне. Поскольку сырой ответ CDN временно кэшируется, раз в 90 секунд виджет делает отдельную сверку в REST API; старая отметка не может заменить более свежую. Нативный Win32-эксперимент в [windows/native](windows/native/) показывает только статистику GitHub; он не является сборкой живого виджета.
- Оба Windows-файла должны лежать рядом. HTML можно открыть и непосредственно. Никаких изменений ExecutionPolicy, SmartScreen или прав доступа не требуется.

## Воспроизводимая проверка

```sh
node --test widgets/iphone/check-iPhone.cjs
cd widgets/windows/native
go test ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags '-s -w -H=windowsgui' -o Regal-RP-Windows.exe .
```

Браузерная проверка: `python widgets/windows/check-browser.py` с установленным Playwright Chromium. Можно передать путь к имеющемуся браузеру через `CHROMIUM_BIN`.

Эти проверки не подтверждают нативный запуск на iPhone или Windows; при первом запуске отдельно проверить появление окна, ручное обновление, открытие GitHub и состояние после отключения сети.
