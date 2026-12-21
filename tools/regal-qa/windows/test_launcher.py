import http.server, json, tempfile, threading, unittest, zipfile
from pathlib import Path
from qa_core import MARKER, Scenario, Session, check_marker, verify_qa_endpoint
from capture import png_rgb, visibly_blank

class TestGuard(unittest.TestCase):
 def test_only_exact_profile_and_fixed_ports(self):
  self.assertTrue(check_marker(MARKER))
  for invalid in [None,{}, {**MARKER,"profile":"ordinary"}, {**MARKER,"enabled":1}, {**MARKER,"gamePort":22005},
     {**MARKER,"resourcePort":22006},{**MARKER,"protocol":"regal-qa-v2"}]:
   self.assertFalse(check_marker(invalid))

 def test_http_marker_and_no_redirect(self):
  class Handler(http.server.BaseHTTPRequestHandler):
   def do_GET(self):
    if self.path!="/regal-qa/marker":
     self.send_response(302);self.send_header("Location","http://127.0.0.1:22005/");self.end_headers();return
    body=json.dumps(MARKER).encode()
    self.send_response(200);self.send_header("Content-Type","application/json")
    self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
   def log_message(self,*a): pass
  with http.server.HTTPServer(("127.0.0.1",0),Handler) as server:
   worker=threading.Thread(target=server.serve_forever,daemon=True);worker.start()
   try:
    self.assertTrue(verify_qa_endpoint(port=server.server_port))
    self.assertFalse(verify_qa_endpoint(port=server.server_port,path="/wrong"))
   finally: server.shutdown();worker.join()

class TestRuns(unittest.TestCase):
 def test_manual_checklist_export_and_stop(self):
  with tempfile.TemporaryDirectory() as d:
   scenario=Scenario("entry","Вход",("Вход в игру","Выбор персонажа"))
   run=Session.new(Path(d),scenario)
   self.assertEqual(run.state,"running")
   run.record(0,"passed")
   with self.assertRaises(ValueError): run.record(0,"passed")
   self.assertEqual(run.state,"running")
   original=run.folder.joinpath("report.json").read_bytes()
   self.assertNotIn(b"secret",original)
   run.finish("stopped")
   with self.assertRaises(ValueError): run.record(1,"failed")
   self.assertEqual(run.observations,[{"check":0,"result":"passed"},{"check":1,"result":"not_run"}])
   run.folder.joinpath("scratch.secret").write_text("do not include")
   png=run.folder/"screenshot-001.png";png.write_bytes(png_rgb(2,2,b'0123456789ab'))
   with zipfile.ZipFile(run.archive()) as z:
    self.assertEqual(set(z.namelist()),{"report.json","job.json","screenshot-001.png"})

 def test_record_completed_does_not_override_observation(self):
  with tempfile.TemporaryDirectory() as d:
   s=Session.new(Path(d),Scenario("entry","Вход",("Режим",)))
   s.record(0,"failed")
   self.assertEqual(s.state,"completed")
   s.finish("stopped");self.assertEqual(s.state,"completed")
   self.assertEqual(s.observations[0]["result"],"failed")

 def test_capture_png_encoding_and_blank_detection(self):
  self.assertTrue(visibly_blank(bytes(600)))
  self.assertFalse(visibly_blank(bytes(range(256))*3))
  self.assertTrue(png_rgb(2,2,b'0123456789ab').startswith(b'\x89PNG\r\n\x1a\n'))
  with self.assertRaises(ValueError):png_rgb(2,3,b'0')

if __name__=="__main__":unittest.main()
