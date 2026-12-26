import json
import os
import tempfile
import unittest
from pathlib import Path

from pulse_summary import REQUIRED_STAGES, validate_summary, read_summary

SHA = "a" * 40
RUN = "b" * 32

def wire(**patch):
    return json.dumps({"sha": SHA, "run": RUN, "status": "pass", "steps": list(REQUIRED_STAGES), **patch}).encode("utf8")

class PulseSummaryTest(unittest.TestCase):
    def test_complete_summary_is_only_sender_reported_not_native_manual_fixture_pass(self):
        self.assertEqual(len(REQUIRED_STAGES), 18)
        result = validate_summary(wire(), SHA, RUN)
        self.assertEqual(result["reportedStatus"], "pass")
        self.assertEqual(result["status"], "partial")
        self.assertTrue(result["stagesComplete"])
        self.assertEqual(result["missingStages"], [])
        self.assertEqual(result["nativeEvidence"], "unknown")
        self.assertEqual(result["manualEvidence"], "unknown")
        self.assertEqual(result["browserEvidence"], "unknown")
        self.assertEqual(result["fixtureEvidence"], "unknown")
        self.assertFalse(result["nativeAccepted"])
        self.assertFalse(result["installedVerified"])
        self.assertEqual(result["source"], "pulse-3.2-summary")

    def test_exact_binding_schema_and_no_prefix_or_extra_private_fields(self):
        for raw in [wire(sha="c"*40), wire(run="c"*32), wire(sha=SHA.upper()), wire(sha=SHA[:10]),
                    wire(version=320), wire(native={"status":"pass"}), wire(password="not-a-real-password"),
                    wire(screenshots=["image.png"]), wire(status=1), wire(steps="hud"), b"[]",
                    b'{"sha":"'+SHA.encode()+b'","sha":"'+SHA.encode()+b'","run":"'+RUN.encode()+b'","status":"pass","steps":[]}',
                    b"\xff", b" " * 4097, wire()+b" trailing"]:
            self.assertIsNone(validate_summary(raw, SHA, RUN))
        for sha,run in [(SHA[:10],RUN),(SHA,RUN[:8]),(None,RUN),(SHA,RUN.upper())]:
            self.assertIsNone(validate_summary(wire(),sha,run))

    def test_stage_status_truthful_partial_unknown_and_failure(self):
        result=validate_summary(wire(steps=["chat-idle","hud"]),SHA,RUN)
        self.assertEqual(result["status"],"partial")
        self.assertFalse(result["stagesComplete"])
        self.assertFalse(result["reportedPassConsistent"])
        self.assertIn("registered",result["missingStages"])
        result=validate_summary(wire(status="timeout",steps=[]),SHA,RUN)
        self.assertEqual(result["status"],"unknown")
        self.assertEqual(result["reportedStatus"],"timeout")
        result=validate_summary(wire(status="fail",steps=["chat-idle","failed-auth"]),SHA,RUN)
        self.assertEqual(result["reportedStatus"],"fail")
        self.assertEqual(result["failedStages"],["failed-auth"])
        result=validate_summary(wire(status="error_ValueError",steps=[]),SHA,RUN)
        self.assertIsNone(result)
        result=validate_summary(wire(status="error-ValueError",steps=[]),SHA,RUN)
        self.assertEqual(result["reportedStatus"],"error")

    def test_reject_unknown_duplicate_stage_and_overlong_failure_label(self):
        for steps in [["hud","hud"],["phone"],["../credentials"],["failed-"+"a"*25],[1],["failed-A"],["failed-"]]:
            self.assertIsNone(validate_summary(wire(steps=steps),SHA,RUN))
        mixed=validate_summary(wire(steps=list(REQUIRED_STAGES)+["failed-auth"]),SHA,RUN)
        self.assertFalse(mixed["reportedPassConsistent"])

    @unittest.skipUnless(os.name=="posix","secure cloud-local POSIX import")
    def test_exact_local_file_only_no_traversal_symlinks_hardlinks_or_oversize(self):
        with tempfile.TemporaryDirectory() as temp:
            base=Path(temp);root=base/"reports";root.mkdir()
            (root/"chosen.json").write_bytes(wire())
            self.assertEqual(read_summary(root,"chosen.json",SHA,RUN)["sha"],SHA)
            outside=base/"outside.json";outside.write_bytes(wire())
            (root/"link.json").symlink_to(outside)
            os.link(outside,root/"hard.json")
            (root/"large.json").write_bytes(b"x"*4097)
            (root/"sub").mkdir();(root/"sub"/"inside.json").write_bytes(wire())
            (root/"directory.json").mkdir()
            if hasattr(os,"mkfifo"):os.mkfifo(root/"pipe.json")
            for name in ["../outside.json",str(outside),"sub/inside.json","link.json","hard.json","large.json","directory.json","pipe.json","missing.json","chosen.zip",""]:
                self.assertIsNone(read_summary(root,name,SHA,RUN),name)
            alias=base/"alias";alias.symlink_to(root,target_is_directory=True)
            self.assertIsNone(read_summary(alias,"chosen.json",SHA,RUN))
            self.assertIsNone(read_summary(root,"chosen.json",SHA[:10],RUN))

if __name__ == "__main__":
    unittest.main()
