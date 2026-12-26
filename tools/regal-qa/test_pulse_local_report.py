import json
import unittest

from pulse_summary import REQUIRED_STAGES
from pulse_local_report import validate_local_report, MAX_REPORT_BYTES

SHA="a"*40
RUN="b"*32

def native(status="pass"):
    return {"version":1,"requestId":RUN,"scenario":"selected-actor","source":"rage-server","status":status,
            "checks":[{"id":name,"status":status} for name in ("world-dimension","position-readable","health-readable")]}

def report(status="pass",events=REQUIRED_STAGES,observation=None,screens=None,bound=True,**patch):
    if observation is None and status=="pass":observation=native()
    value={"status":status,"steps":[{"event":x,"seconds":i/10} for i,x in enumerate(events)],
           "native":observation,"screenshots":screens or {},"missing":[x for x in REQUIRED_STAGES if x not in events]}
    if bound:value.update(sha=SHA,run=RUN)
    value.update(patch)
    return json.dumps(value).encode()

class LocalReportTests(unittest.TestCase):
    def test_complete_report_only_reported_not_native_or_visual_acceptance(self):
        out=validate_local_report(report(screens={"hud":"saved","registered":"unavailable"}),SHA,RUN)
        self.assertEqual(out["reportedStatus"],"pass")
        self.assertTrue(out["reportedPassConsistent"])
        self.assertEqual(out["status"],"partial")
        self.assertTrue(out["identityBound"])
        self.assertEqual(out["nativeEvidence"],"reported")
        self.assertEqual(out["nativeReported"]["status"],"pass")
        self.assertEqual(out["screenshotsReported"],{"hud":"saved","registered":"unavailable"})
        self.assertEqual(out["manualEvidence"],"unknown")
        self.assertEqual(out["visualEvidence"],"unknown")
        self.assertFalse(out["nativeAccepted"])
        self.assertFalse(out["installedVerified"])

    def test_unbound_timeout_never_associates_expected_identity(self):
        out=validate_local_report(report(status="timeout",events=[],bound=False),SHA,RUN)
        self.assertEqual(out["status"],"unknown")
        self.assertFalse(out["identityBound"])
        self.assertIsNone(out["sha"])
        self.assertIsNone(out["run"])
        self.assertEqual(out["missingStages"],list(REQUIRED_STAGES))
        for raw in [report(status="timeout",events=["hud"],bound=False),report(status="pass",bound=False),
                    report(status="timeout",events=[],bound=False,run=RUN), report(status="timeout",events=[],bound=False,screens={"hud":"saved"})]:
            self.assertIsNone(validate_local_report(raw,SHA,RUN))

    def test_bound_exact_identity_and_strict_schema(self):
        for raw in [report(sha=SHA[:10]),report(run="c"*32),report(version=320),report(password="not-a-real-password"),
                    report(screenshots={"hud":{"path":"test.png"}}),report(steps=[{"event":"hud","seconds":0,"extra":1}]),
                    b'{"status":"timeout","status":"pass"}', b"\xff", b" "* (MAX_REPORT_BYTES+1), b"[]"]:
            self.assertIsNone(validate_local_report(raw,SHA,RUN))
        self.assertIsNone(validate_local_report(report(),SHA[:10],RUN))
        self.assertIsNone(validate_local_report("report.json",SHA,RUN))
        self.assertIsNone(validate_local_report(report(status="timeout",events=["hud"]).replace(b'"seconds": 0.0',b'"seconds": 0.0, "seconds": 0.0'),SHA,RUN))
        self.assertIsNone(validate_local_report(report(),SHA,RUN[:10]))

    def test_stage_seconds_and_missing_exact(self):
        for seconds in [-1,True,None,"1",float("nan"),float("inf"),10**400]:
            raw=report(status="timeout",events=["hud"],steps=[{"event":"hud","seconds":seconds}])
            self.assertIsNone(validate_local_report(raw,SHA,RUN))
        for steps in [[{"event":"hud","seconds":1},{"event":"auth","seconds":0}],
                      [{"event":"hud","seconds":0},{"event":"hud","seconds":1}],
                      [{"event":"phone","seconds":0}]]:
            self.assertIsNone(validate_local_report(report(status="timeout",events=["hud"],steps=steps),SHA,RUN))
        self.assertIsNone(validate_local_report(report(status="timeout",events=["hud"],missing=[]),SHA,RUN))
        out=validate_local_report(report(status="timeout",events=["hud","auth"],steps=[{"event":"hud","seconds":1},{"event":"auth","seconds":1}]),SHA,RUN)
        self.assertEqual(out["reportedSteps"],[{"event":"hud","seconds":1},{"event":"auth","seconds":1}])

    def test_native_exact_source_run_checks_and_aggregate(self):
        for patch in [{"version":True},{"requestId":"c"*32},{"scenario":"other"},{"source":"cef"},{"status":"fail"},
                      {"checks":[{"id":"world-dimension","status":"pass"}]*3},{"extra":1}]:
            self.assertIsNone(validate_local_report(report(observation={**native(),**patch}),SHA,RUN))
        self.assertIsNone(validate_local_report(report(status="timeout",events=["auth"],observation=native()),SHA,RUN))
        out=validate_local_report(report(status="fail",events=["hud"],observation=native("unavailable")),SHA,RUN)
        self.assertEqual(out["reportedStatus"],"fail")
        self.assertEqual(out["nativeReported"]["status"],"unavailable")
        self.assertFalse(out["nativeAccepted"])

    def test_status_consistency_and_screenshot_stage_subset(self):
        for raw in [report(status="pass",events=["hud"]),report(status="fail",events=["hud"]),
                    report(status="timeout",events=REQUIRED_STAGES,observation=native()),
                    report(status="pass",events=tuple(REQUIRED_STAGES)+("failed-auth",)),
                    report(screens={"auth":"saved"}),report(status="timeout",events=["auth"],screens={"hud":"saved"}),
                    report(screens={"hud":"pass"}),report(screens={"hud.png":"saved"})]:
            self.assertIsNone(validate_local_report(raw,SHA,RUN))
        out=validate_local_report(report(status="fail",events=["auth","failed-auth"]),SHA,RUN)
        self.assertEqual(out["failedStages"],["failed-auth"])
        out=validate_local_report(report(status="cancelled",events=REQUIRED_STAGES,observation=native()),SHA,RUN)
        self.assertFalse(out["reportedPassConsistent"])
        out=validate_local_report(report(status="error-ValueError",events=["auth"]),SHA,RUN)
        self.assertEqual(out["reportedStatus"],"error")

if __name__=="__main__":unittest.main()
