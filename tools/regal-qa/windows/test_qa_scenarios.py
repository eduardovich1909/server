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


if __name__ == "__main__":
    unittest.main()
