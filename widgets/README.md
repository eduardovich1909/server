# Regal RP: виджеты разработки

Оба виджета читают только публичный репозиторий eduardovich1909/server. Токен не нужен. Видны текущий коммит main, открытые PR, включая черновики, и GitHub Actions только для события push на точном актуальном SHA main. «Нет данных» не означает «проверки прошли». Это не монитор статуса или версии игрового сервера.

- **iPhone:** [инструкция Scriptable](iphone/README-iPhone.md) и [скрипт](iphone/Regal-RP-iPhone.js). Фактическое расписание виджета определяет iOS.
- **Windows x64:** нативное окно Win32, без установки, без прав администратора и без автозапуска. [Инструкция](windows/README-Windows.txt). Исходники и тесты в [windows/native](windows/native/). Неподписанный бинарник в Git не хранится.
- **Браузерный запасной вариант:** [Regal-Widget.html](windows/Regal-Widget.html) и [отдельное окно Edge](windows/Open-Regal-Widget.cmd). Оба файла должны лежать рядом. HTML можно открыть и непосредственно. Никаких изменений ExecutionPolicy, SmartScreen или прав доступа не требуется.

## Воспроизводимая проверка

```sh
node --test widgets/iphone/check-iPhone.cjs
cd widgets/windows/native
go test ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags '-s -w -H=windowsgui' -o Regal-RP-Windows.exe .
```

Браузерная проверка: `python widgets/windows/check-browser.py` с установленным Playwright Chromium. Можно передать путь к имеющемуся браузеру через `CHROMIUM_BIN`.

Эти проверки не подтверждают нативный запуск на iPhone или Windows; при первом запуске отдельно проверить появление окна, ручное обновление, открытие GitHub и состояние после отключения сети.
