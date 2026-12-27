# Изолированный профиль пешей доставки и стройки

Это тестовая конфигурация, не релиз и не замена full shared.
Использовать обычный loopback с собственной пустой PostgreSQL regal_test,
announce=false и отдельным портом. Не production, не legacy QA.
Явно REGAL_WALKING_CONSTRUCTION_ENABLED=1, AUTH, INVENTORY, INVENTORY_MOVE,
DELIVERY_OFFICE, DELIVERY_ORDERS, CONSTRUCTION. Для нового персонажа
APPEARANCE отдельно. COURIER=0 и WELCOME_SUPPLY=0. Не QA URL/диагностика.
Запрещены auto school, service transport, dealer, расширенные типы заказов,
тарификация, embedded map, road layer, форма доставки и NPC-получатели.
Опционально гараж с проверенными отдельными точками. Форма/материал стройки
только при наличии отдельно измеренных и проверенных GTA моделей.
Используйте исключительно измеренные игровые координаты и маршрут documents/local,
не synthetic fixtures. Checker: node tools/check-walking-construction-profile.cjs conf.json.
Отдельная пешая доставка (без стройки): node tools/check-delivery-walking-profile.cjs conf.json.
Оба checker возвращают nativeAccepted=false, activationAllowed=false даже при готовой конфигурации.

Реальная GTA принимается только после проверки одного F3, E, офиса, GPS,
склада, инвентаря, доставки и ровно одной записи ledger/XP, отчёта и повторного
входа; стройки, получения материала, строительства, платежа и отчёта.
Начатая стройка должна исключать доставку, начатая доставка — стройку,
включая переподключение; не переносить в тестовую базу старые моторизованные смены.
Проверить курсор, HUD, камеры и управление. Подтверждение конфигурации и PGlite
не заменяют GTA. Только после реальной проверки обсуждать активацию.
