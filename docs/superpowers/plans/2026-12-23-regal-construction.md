# REGAL CONSTRUCTION Implementation Plan

**Goal:** Утверждённая простая работа строителя.
**Architecture:** Существующие character row lock, cash ledger и
диспетчеризация; закрытый собственный домен смены/материала, затем
нативный адаптер и CEF.
**Spec:** [2026-12-23-regal-construction-design.md](../specs/2026-12-23-regal-construction-design.md)

## Срез 1: домен
- [x] Сначала тесты миграции 55, смены, одного задания, точек, сроков,
  proof, точной оплаты, replay и отчёта.
- [x] `packages/rp/jobs/construction.js`: explicit prepare, start/active/end
  shift; pickup/active/prepareBuild/finish task; server-only callbacks.
- [x] `jobs/active-work.js`: общие проверки активных профессий только под
  существующим lock; курьерский start и автошкола не проходят при
  активной строительной смене. Отсутствие миграции 55 безопасно.
- [ ] DB гонки + CI реального PostgreSQL на новой одноразовой базе,
  общий тест/Node14, флаг false, обновление docs.

## Следующие отдельные срезы
- Серверная сессия закрытого профиля: реальный прораб/склад/цели, E,
  общий lease между профессиями и экзаменом, no UI until server data.
- Наблюдаемый prop, короткая прерываемая анимация, cleanup/reconnect,
  авторитетный proof; форма с проверенным native набором.
- F3 shared directory, CEF 8 состояний, компактный игровой HUD,
  совместное управление фокусом; визуальная матрица Figma.
- Прогрессия и тарификация на подтверждённых данных; нативная проверка
  и баланс в отдельной копии. Ни один непроверенный режим не активировать.
