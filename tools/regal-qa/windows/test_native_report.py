import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from qa_core import SCENARIOS,Session,valid_native_report

class TestNativeReport(unittest.TestCase):
    def test_explicit_native_provenance_scope_and_archive(self):
        with tempfile.TemporaryDirectory() as path:
            s=Session.new(Path(path),next(i for i in SCENARIOS if i.slug=="selected-actor"))
            report={"version":1,"requestId":s.uid,"scenario":"selected-actor","source":"rage-server","status":"pass",
                    "checks":[{"id":i,"status":"pass"} for i in ("world-dimension","position-readable","health-readable")]}
            self.assertTrue(valid_native_report(report,s.uid))
            self.assertFalse(valid_native_report(dict(report,source="fixture"),s.uid))
            self.assertFalse(valid_native_report(dict(report,secret="raw"),s.uid))
            self.assertFalse(valid_native_report(dict(report,status="unavailable"),s.uid))
            self.assertFalse(valid_native_report(report,"0"*32))
            s.record_native(report)
            s.finish("stopped")
            with zipfile.ZipFile(s.archive()) as z:
                self.assertEqual(set(z.namelist()),{"game-report.json","report.json","job.json"})
                self.assertEqual(json.loads(z.read("report.json"))["mode"],"manual")
                self.assertEqual(json.loads(z.read("game-report.json"))["source"],"rage-server")
            with self.assertRaises(ValueError):
                s.record_native(report)
