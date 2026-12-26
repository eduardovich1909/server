import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pulse_summary import REQUIRED_STAGES, validate_summary
from pulse_cloud_receipt import validate_cloud_receipt, read_cloud_receipt, MAX_EPOCH

SHA="a"*40
RUN="b"*32
RECEIVED=1700000000

def wire(**patch):
    return json.dumps({"sha":SHA,"run":RUN,"status":"pass","steps":list(REQUIRED_STAGES),
                       "received":RECEIVED,"source":"pulse-client",**patch}).encode()

class CloudReceiptTests(unittest.TestCase):
    def test_exact_receipt_is_sender_report_only(self):
        raw=wire()
        self.assertIsNone(validate_summary(raw,SHA,RUN))
        result=validate_cloud_receipt(raw,SHA,RUN,now=RECEIVED,not_before=RECEIVED)
        self.assertEqual(result["source"],"pulse-3.2-cloud-receipt")
        self.assertEqual(result["receiptSource"],"pulse-client")
        self.assertEqual(result["received"],RECEIVED)
        self.assertEqual(result["status"],"partial")
        self.assertTrue(result["reportedPassConsistent"])
        self.assertFalse(result["nativeAccepted"])
        self.assertFalse(result["installedVerified"])
        self.assertEqual(result["nativeEvidence"],"unknown")

    def test_exact_expected_sha_run_source_and_fields(self):
        for raw in [wire(sha=SHA[:10]),wire(run="c"*32),wire(source="rage-server"),wire(source=True),
                    wire(proof="unexpected"),wire(screenshots=[]),wire(version=320),wire(status="cancelled"),
                    wire(status="error-ValueError"),wire(status=True),wire(steps=["hud","hud"]),
                    wire(steps=["failed-"+chr(97+i%26)+str(i) for i in range(33)]),
                    wire(steps=list(REQUIRED_STAGES)+["failed-"+chr(97+i) for i in range(15)]),
                    wire().replace(b'"received": 1700000000',b'"received": 1700000000, "received": 1700000000'),
                    b"\xff",b" "*4097]:
            self.assertIsNone(validate_cloud_receipt(raw,SHA,RUN))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA[:10],RUN))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN[:8]))

    def test_timestamp_strict_integer_bounded_and_optional_trusted_time(self):
        for received in [-1,True,False,1.0,"1",None,MAX_EPOCH+1,10**100]:
            self.assertIsNone(validate_cloud_receipt(wire(received=received),SHA,RUN))
        self.assertIsNotNone(validate_cloud_receipt(wire(received=0),SHA,RUN))
        self.assertIsNotNone(validate_cloud_receipt(wire(received=MAX_EPOCH),SHA,RUN))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,now=RECEIVED-1))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,not_before=RECEIVED+1))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,now=True))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,now=MAX_EPOCH+1))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,not_before=-1))
        self.assertIsNone(validate_cloud_receipt(wire(),SHA,RUN,now=RECEIVED,not_before=RECEIVED+1))

    def test_status_and_stage_completeness_remain_reported(self):
        maximum=list(REQUIRED_STAGES)+["failed-"+chr(97+i) for i in range(14)]
        self.assertEqual(len(maximum),32)
        self.assertIsNotNone(validate_cloud_receipt(wire(status="fail",steps=maximum),SHA,RUN))
        result=validate_cloud_receipt(wire(status="fail",steps=["hud","failed-hud"]),SHA,RUN)
        self.assertEqual(result["failedStages"],["failed-hud"])
        self.assertIn("speedometer",result["missingStages"])
        self.assertEqual(result["reportedStatus"],"fail")
        self.assertEqual(result["status"],"partial")
        result=validate_cloud_receipt(wire(status="timeout",steps=[]),SHA,RUN)
        self.assertEqual(result["status"],"unknown")
        result=validate_cloud_receipt(wire(steps=["hud"]),SHA,RUN)
        self.assertFalse(result["reportedPassConsistent"])
        self.assertEqual(result["status"],"partial")

    def test_invalid_expected_identity_or_time_never_reads(self):
        with patch("pulse_cloud_receipt._read_report_bytes") as read:
            self.assertIsNone(read_cloud_receipt("/authorized/reports",SHA[:10],RUN))
            self.assertIsNone(read_cloud_receipt("/authorized/reports",SHA,RUN,now=True))
            self.assertIsNone(read_cloud_receipt("/authorized/reports",SHA,RUN,now=10,not_before=11))
            read.assert_not_called()

    @unittest.skipUnless(os.name=="posix","secure POSIX descriptor import")
    def test_read_only_exact_run_filename_and_safe_path(self):
        with tempfile.TemporaryDirectory() as temp:
            base=Path(temp);root=base/"reports";root.mkdir();name=root/(RUN+".json")
            (root/"wrong.json").write_bytes(wire())
            self.assertIsNone(read_cloud_receipt(root,SHA,RUN))
            name.write_bytes(wire(run="c"*32))
            self.assertIsNone(read_cloud_receipt(root,SHA,RUN))
            name.write_bytes(wire())
            self.assertEqual(read_cloud_receipt(root,SHA,RUN,now=RECEIVED)["received"],RECEIVED)
            self.assertIsNone(read_cloud_receipt(root,SHA,RUN,now=RECEIVED-1))
            self.assertIsNone(read_cloud_receipt(root,SHA,"../outside"))
            name.unlink();other=base/"outside.json";other.write_bytes(wire())
            name.symlink_to(other);self.assertIsNone(read_cloud_receipt(root,SHA,RUN));name.unlink()
            os.link(other,name);self.assertIsNone(read_cloud_receipt(root,SHA,RUN));name.unlink()
            name.write_bytes(b"x"*4097);self.assertIsNone(read_cloud_receipt(root,SHA,RUN));name.unlink()
            name.mkdir();self.assertIsNone(read_cloud_receipt(root,SHA,RUN));name.rmdir()
            root_link=base/"link";root_link.symlink_to(root,target_is_directory=True)
            name.write_bytes(wire());self.assertIsNone(read_cloud_receipt(root_link,SHA,RUN))
            self.assertEqual(name.read_bytes(),wire())

if __name__=="__main__":unittest.main()
