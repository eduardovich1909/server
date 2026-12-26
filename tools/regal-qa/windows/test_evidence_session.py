import json, tempfile, time, unittest, zipfile
from pathlib import Path
from qa_core import Scenario, Session
from capture import png_rgb
from launcher import check_build, expected_build


def marker(boot='c'*32, at=None):
 return {'protocol':'regal-qa-v2','profile':'isolated-qa','state':'diagnostics-ready','source':'wrapper-reported','gamePort':22105,'resourcePort':22106,'buildSha':'a'*40,'resourceDigest':'b'*64,'bootId':boot,'observedAt':int(time.time()*1000) if at is None else at,'playerCount':1}

class EvidenceSessionTests(unittest.TestCase):
 def test_launcher_uses_only_exact_external_expectation_and_same_boot(self):
  calls=[]
  def fetch(port,path):calls.append((port,path));return marker()
  self.assertEqual(expected_build({}), (None,None))
  self.assertIsNone(check_build(expected=(None,None),fetch=fetch));self.assertEqual(calls,[])
  self.assertIsNotNone(check_build(expected=('a'*40,'b'*64),previous_boot='c'*32,fetch=fetch))
  self.assertIsNone(check_build(expected=('a'*40,'b'*64),previous_boot='d'*32,fetch=fetch))
  self.assertEqual(calls,[(22107,'/regal-qa/marker-v2')]*2)

 def test_exact_build_and_boot_bound_manual_observations(self):
  with tempfile.TemporaryDirectory() as d:
   proof=marker(); s=Session.new(Path(d),Scenario('phone','Телефон',('Открыть','Закрыть')),marker=proof)
   start=proof['observedAt'];proof['bootId']='d'*32
   self.assertEqual(s.marker_start['bootId'],'c'*32)
   with self.assertRaises(ValueError):s.record(0,'passed')
   s.record(0,'passed',marker=marker(at=start))
   s.record(1,'blocked',marker=marker(at=start))
   r=json.loads((s.folder/'report.json').read_text(encoding='utf-8'))
   self.assertEqual(r['schema'],2);self.assertEqual(r['observationSource'],'player');self.assertEqual(r['evidenceStatus'],'bound')
   self.assertEqual(r['markerStart']['source'],'wrapper-reported');self.assertEqual(r['markerLast']['bootId'],'c'*32)
   self.assertEqual([x['result'] for x in r['observations']],['passed','blocked']);self.assertTrue(all(x['markerObservedAt']==start for x in r['observations']))
   self.assertEqual(s.state,'completed')
   with zipfile.ZipFile(s.archive()) as z:self.assertEqual(set(z.namelist()),{'report.json','job.json'})
 def test_marker_change_or_unavailable_interrupts_without_marking_pass(self):
  for bad in [None,marker(boot='e'*32),{**marker(),'buildSha':'d'*40},{**marker(),'resourceDigest':'f'*64},marker(at=1)]:
   with self.subTest(bad=bad),tempfile.TemporaryDirectory() as d:
    s=Session.new(Path(d),Scenario('cash','HUD',('Баланс',)),marker=marker())
    with self.assertRaises(ValueError):s.record(0,'passed',marker=bad)
    self.assertEqual(s.state,'interrupted');self.assertEqual(s.observations[0]['result'],'not_run')
    r=json.loads((s.folder/'report.json').read_text(encoding='utf-8'));self.assertEqual(r['evidenceStatus'],'interrupted')
 def test_private_screenshot_evidence_does_not_mark_a_step(self):
  with tempfile.TemporaryDirectory() as d:
   s=Session.new(Path(d),Scenario('inventory','Инвентарь',('Открыть',)),marker=marker())
   p=s.screenshot_target();p.write_bytes(png_rgb(2,2,b'0123456789ab'))
   s.record_capture(p,marker=marker());self.assertEqual(s.observations[0]['result'],'not_run')
   r=json.loads((s.folder/'report.json').read_text(encoding='utf-8'));self.assertEqual(r['captures'][0]['file'],p.name)
   self.assertEqual(len(r['captures']),1)
   unconfirmed=s.screenshot_target();unconfirmed.write_bytes(png_rgb(2,2,b'0123456789ab'))
   with self.assertRaises(ValueError):s.record_capture(unconfirmed,marker=marker(boot='d'*32))
   with zipfile.ZipFile(s.archive()) as z:self.assertEqual(set(z.namelist()),{'report.json','job.json',p.name})
   p.write_bytes(png_rgb(2,2,b'abcdefghijkL'))
   with self.assertRaises(ValueError):s.archive()
   with self.assertRaises(ValueError):s.record_capture(p,marker=marker())
   with self.assertRaises(ValueError):s.record_capture(Path(d)/'elsewhere.png',marker=marker())

 def test_bound_native_report_remains_separate_and_requires_current_marker(self):
  with tempfile.TemporaryDirectory() as d:
   s=Session.new(Path(d),Scenario('selected-actor','Спавн',('Вход',)),marker=marker())
   report={'version':1,'requestId':s.uid,'scenario':'selected-actor','source':'rage-server','status':'pass','checks':[{'id':k,'status':'pass'} for k in ('world-dimension','position-readable','health-readable')]}
   s.record_native(report,marker=marker());self.assertEqual(s.observations[0]['result'],'not_run')
   self.assertEqual(json.loads((s.folder/'game-report.json').read_text(encoding='utf-8'))['source'],'rage-server')
   with self.assertRaises(ValueError):s.record_native(report,marker=marker(boot='d'*32))
   self.assertEqual(s.state,'interrupted')

if __name__=='__main__':unittest.main()
