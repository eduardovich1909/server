import unittest
from unittest.mock import patch

from qa_marker import validate_marker, verify_marker


SHA = "a" * 40
DIGEST = "b" * 64
BOOT = "c" * 32
NOW = 1_800_000_000_000


def marker(**changes):
    return dict({
        "protocol": "regal-qa-v2", "profile": "isolated-qa",
        "state": "diagnostics-ready", "source": "wrapper-reported",
        "gamePort": 22105, "resourcePort": 22106,
        "buildSha": SHA, "resourceDigest": DIGEST, "bootId": BOOT,
        "observedAt": NOW, "playerCount": 0,
    }, **changes)


class TestMarkerV2(unittest.TestCase):
    def test_exact_contract_returns_fresh_copy(self):
        original = marker(playerCount=2)
        result = validate_marker(original, SHA, DIGEST, now_ms=NOW)
        self.assertEqual(result, original)
        self.assertIsNot(result, original)
        result["playerCount"] = 0
        self.assertEqual(original["playerCount"], 2)
        sha64 = "d" * 64
        self.assertEqual(validate_marker(marker(buildSha=sha64), sha64, DIGEST, now_ms=NOW)["buildSha"], sha64)

    def test_wrong_profile_or_build_and_extra_fields_rejected(self):
        for change in (
            {"protocol": "regal-qa-v1"}, {"profile": "regal-test"},
            {"state": "starting"}, {"source": "fixture"},
            {"gamePort": 22005}, {"gamePort": 22105.0},
            {"resourcePort": 22107}, {"buildSha": "d" * 40},
            {"resourceDigest": "d" * 64}, {"bootId": "C" * 32},
            {"bootId": "c" * 31}, {"bootId": ["c" * 32]},
            {"secret": "do not retain"},
        ):
            with self.subTest(change=change):
                self.assertIsNone(validate_marker(marker(**change), SHA, DIGEST, now_ms=NOW))
        missing = marker()
        del missing["playerCount"]
        for value in (missing, [], None, True, "{}", 0):
            self.assertIsNone(validate_marker(value, SHA, DIGEST, now_ms=NOW))

    def test_unknown_or_invalid_native_count_not_zero(self):
        for value in (None, False, True, -1, 0.0, 1.5, "0", [], {}, 2**53):
            with self.subTest(value=value):
                self.assertIsNone(validate_marker(marker(playerCount=value), SHA, DIGEST, now_ms=NOW))
        self.assertEqual(validate_marker(marker(), SHA, DIGEST, now_ms=NOW)["playerCount"], 0)

    def test_time_exact_freshness_boundaries(self):
        for value in (NOW - 5000, NOW):
            self.assertIsNotNone(validate_marker(marker(observedAt=value), SHA, DIGEST, now_ms=NOW))
        for value in (NOW-5001, NOW+1, None, True, NOW*1.0, "now", -1, 2**53):
            self.assertIsNone(validate_marker(marker(observedAt=value), SHA, DIGEST, now_ms=NOW))
        for value in (False, "now", -1, NOW*1.0, 2**53):
            self.assertIsNone(validate_marker(marker(), SHA, DIGEST, now_ms=value))

    def test_previous_boot_requires_same_exact_boot(self):
        self.assertEqual(validate_marker(marker(), SHA, DIGEST, previous_boot=BOOT, now_ms=NOW), marker())
        self.assertIsNone(validate_marker(marker(), SHA, DIGEST, previous_boot="d"*32, now_ms=NOW))
        self.assertEqual(verify_marker(lambda *_: marker(), SHA, DIGEST, previous_boot=BOOT, now_ms=NOW), marker())
        self.assertIsNone(verify_marker(lambda *_: marker(), SHA, DIGEST, previous_boot="d"*32, now_ms=NOW))

    def test_verify_calls_fixed_v2_endpoint_only(self):
        calls = []
        def fetch(port, path):
            calls.append((port, path))
            return marker()
        self.assertEqual(verify_marker(fetch, SHA, DIGEST, now_ms=NOW), marker())
        self.assertEqual(calls, [(22107, "/regal-qa/marker-v2")])

    def test_invalid_expected_values_never_fetch(self):
        def fetch(*_):
            self.fail("malformed expectation must not cause network call")
        for sha in (None, False, "A"*40, "a"*39, SHA+"\n", []):
            self.assertIsNone(verify_marker(fetch, sha, DIGEST, now_ms=NOW))
        for digest in (None, True, "B"*64, "b"*63, DIGEST+"\n", {}):
            self.assertIsNone(verify_marker(fetch, SHA, digest, now_ms=NOW))
        for boot in (False, "C"*32, BOOT+"\n", ""):
            self.assertIsNone(verify_marker(fetch, SHA, DIGEST, previous_boot=boot, now_ms=NOW))
        self.assertIsNone(verify_marker(fetch, SHA, DIGEST, now_ms=False))

    def test_fetch_failure_never_falls_back(self):
        calls = []
        def fetch(port, path):
            calls.append((port, path))
            raise OSError("unreachable")
        self.assertIsNone(verify_marker(fetch, SHA, DIGEST, now_ms=NOW))
        self.assertEqual(calls, [(22107, "/regal-qa/marker-v2")])
        self.assertIsNone(verify_marker(lambda *_: None, SHA, DIGEST, now_ms=NOW))
        self.assertIsNone(verify_marker(None, SHA, DIGEST, now_ms=NOW))

    def test_default_time_sampled_after_fetch(self):
        with patch("qa_marker.time.time_ns", return_value=(NOW + 5001) * 1_000_000):
            self.assertIsNone(verify_marker(lambda *_: marker(), SHA, DIGEST))


if __name__ == "__main__":
    unittest.main()
