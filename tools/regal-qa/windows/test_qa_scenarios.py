"""Text contract only: never launch the client or connect to a server."""
import unittest
from dataclasses import FrozenInstanceError
from qa_scenarios import SCENARIOS, Scenario


class QaScenariosTest(unittest.TestCase):
    def setUp(self):
        self.rows = {entry.slug: entry for entry in SCENARIOS}

    def test_frozen_unique_supported_scenarios_and_isolation(self):
        self.assertIsInstance(SCENARIOS, tuple)
        self.assertEqual(len(self.rows), len(SCENARIOS))
        self.assertTrue({"selected-actor", "onboarding", "inventory", "appearance",
                         "hydration", "registrations", "spawn", "hud", "backpack",
                         "interactions", "phone", "cash-hud", "ground", "afk-camera",
                         "reconnect"} <= self.rows.keys())
        self.assertNotIn("welcome", self.rows)
        self.assertNotIn("vehicles", self.rows)
        for scenario in SCENARIOS:
            self.assertIsInstance(scenario, Scenario)
            self.assertIsInstance(scenario.checks, tuple)
            self.assertTrue(scenario.label and len(scenario.checks) >= 3)
            self.assertIn("REGAL QA", scenario.checks[0])
            self.assertIn("BLOCKED", scenario.checks[0])
            with self.assertRaises(FrozenInstanceError):
                scenario.slug = "changed"

    def test_creation_only_no_retired_commands_or_reward(self):
        appearance = " ".join(self.rows["appearance"].checks).lower()
        self.assertIn("создани", appearance)
        self.assertIn("после спавна", appearance)
        self.assertIn("не открывать", appearance)
        all_checks = " ".join(c for s in SCENARIOS for c in s.checks).lower()
        for retired in ("/style", "/inv", "/help", "/mycars", "пункт прибытия", "стартовая награда"):
            self.assertNotIn(retired, all_checks)
        self.assertIn("команд", " ".join(self.rows["selected-actor"].checks).lower())
        for s in SCENARIOS:
            if s.slug != "selected-actor":
                self.assertNotIn("выполни команд", " ".join(s.checks).lower())

    def test_native_controls_honest_data_and_restore(self):
        text = lambda key: " ".join(self.rows[key].checks)
        self.assertIn("I", text("inventory"))
        self.assertIn("Esc", text("inventory"))
        self.assertIn("100", text("inventory"))
        self.assertIn("30", text("backpack"))
        self.assertIn("со спины", text("backpack"))
        self.assertIn("вернуть", text("backpack").lower())
        self.assertIn("↑", text("phone"))
        self.assertIn("без выдачи", text("phone").lower())
        self.assertIn("пуст", text("phone").lower())
        self.assertIn("нул", text("cash-hud").lower())
        self.assertIn("неизвест", text("cash-hud").lower())
        self.assertIn("3 м", text("ground"))
        self.assertIn("собствен", text("ground").lower())
        self.assertIn("вернуть", text("ground").lower())
        self.assertIn("V", text("afk-camera"))
        self.assertIn("вручную", text("afk-camera").lower())
        self.assertIn("переподключ", text("reconnect").lower())

    def test_trial_courier_checklist_is_explicitly_blocked_on_existing_qa_profiles(self):
        text = " ".join(self.rows["courier-trial"].checks)
        for phrase in ("BLOCKED", "REGAL_QA_DATABASE_URL", "Pulse 3.2", "18 этапов",
                       "F3", "Пробная доставка", "E", "3 м", "Забрать посылку",
                       "Доставить посылку", "Переподключ", "наличн", "не повторять",
                       "без NPC", "не проверяет полный REGAL DELIVERY"):
            self.assertIn(phrase, text)
        self.assertIn("обычный сервер не использовать", text)
        self.assertIn("фактические", text)
        self.assertNotIn("$250", text)
        self.assertNotIn("90 секунд", text)
        self.assertNotIn("проверено в GTA", text)

    def test_manual_connection_and_current_active_lifecycle_evidence(self):
        text = lambda key: " ".join(self.rows[key].checks)
        handoff = text("connection-handoff")
        self.assertIn("Direct Connect", handoff)
        self.assertIn("127.0.0.1:22105", handoff)
        self.assertIn("22205", handoff)
        self.assertIn("не взаимозаменяемы", handoff)
        self.assertIn("SHA", handoff)
        self.assertIn("boot", handoff)
        self.assertIn("BLOCKED", handoff)
        self.assertIn("вручную", handoff)
        self.assertNotIn("Play Now", handoff.replace("не использовать Play Now", ""))
        roster = text("roster")
        self.assertIn("Заблокирован", roster)
        self.assertIn("Начать игру", roster)
        self.assertIn("не вызывать спавн", roster)
        self.assertIn("дата", text("hud").lower())
        self.assertIn("время", text("hud").lower())
        self.assertIn("погода", text("hud").lower())
        self.assertIn("независим", text("hud").lower())
        self.assertIn("смерт", text("inventory").lower())
        self.assertIn("респавн", text("inventory").lower())
        self.assertIn("свеж", text("inventory").lower())
        self.assertIn("не инициировать", text("inventory").lower())

    def test_phone_active_manual_v2_preserves_historical_scope_and_external_protocol(self):
        historical = " ".join(self.rows["phone"].checks)
        self.assertNotIn("Календарь", historical)
        self.assertEqual(len(self.rows["phone"].checks), 6)
        scenario = self.rows["phone-active-v2"]
        text = " ".join(scenario.checks)
        for value in ("↑", "Esc", "Погода", "Календарь", "Гараж", "HUD", "I", "F3",
                      "BLOCKED", "marker-v2", "Pulse 3.2", "18", "Не инициировать", "без выдачи"):
            self.assertIn(value, text)
        self.assertIn("независим", text.lower())
        self.assertIn("не подтверждает", text.lower())
        self.assertIn("респавн", text.lower())
        self.assertIn("переподключ", text.lower())


if __name__ == "__main__":
    unittest.main()
