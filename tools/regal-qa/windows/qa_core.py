"""Private, local test evidence. A launcher never implies GTA tests passed."""
from __future__ import annotations

import http.client
import hashlib
import json
import re
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path

MARKER_PORT = 22107
MARKER_PATH = "/regal-qa/marker"
MARKER = {
    "protocol": "regal-qa-v1",
    "profile": "isolated-qa",
    "gamePort": 22105,
    "resourcePort": 22106,
    "enabled": True,
}


def check_marker(value: object) -> bool:
    return type(value) is dict and value.keys() >= MARKER.keys() and all(
        type(value[key]) is type(reference) and value[key] == reference
        for key, reference in MARKER.items()
    )


def _get_local_json(port: int, path: str):
    """Bounded fixed-loopback GET. No proxies, redirects, authorization or state changes."""
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=1.3)
    try:
        conn.request("GET", path, headers={"Accept": "application/json", "Connection": "close"})
        r = conn.getresponse()
        if r.status != 200 or r.getheader("Content-Type","").split(";")[0].strip().lower() != "application/json":
            return None
        data = r.read(4097)
        if len(data) > 4096:
            return None
        return json.loads(data)
    except (OSError, ValueError, UnicodeError, http.client.HTTPException):
        return None
    finally:
        conn.close()


def verify_qa_endpoint(*, port: int = MARKER_PORT, path: str = MARKER_PATH) -> bool:
    return check_marker(_get_local_json(port,path))


RUN_ID = re.compile(r"[a-f0-9]{32}\Z")
NATIVE_CHECKS = {"world-dimension","position-readable","health-readable"}
NATIVE_RESULTS = {"pass","fail","unavailable"}


def valid_native_report(value,run_id):
    keys={"version","requestId","scenario","source","status","checks"}
    if (type(value) is not dict or set(value)!=keys or type(value["version"]) is not int or
        value["version"]!=1 or value["requestId"]!=run_id or value["scenario"]!="selected-actor" or
        value["source"]!="rage-server" or type(value["status"]) is not str or value["status"] not in NATIVE_RESULTS or
        type(value["checks"]) is not list or len(value["checks"])!=len(NATIVE_CHECKS)):
        return False
    if not all(type(c) is dict and set(c)=={"id","status"} and type(c["id"]) is str and
           c["id"] in NATIVE_CHECKS and type(c["status"]) is str and c["status"] in NATIVE_RESULTS for c in value["checks"]):
        return False
    statuses={c["status"] for c in value["checks"]}
    expected="fail" if "fail" in statuses else "unavailable" if "unavailable" in statuses else "pass"
    return {c["id"] for c in value["checks"]}==NATIVE_CHECKS and expected==value["status"]


def read_native_report(run_id: str):
    if not RUN_ID.fullmatch(run_id):
        return None
    value=_get_local_json(MARKER_PORT,"/regal-qa/result/"+run_id)
    return value if valid_native_report(value,run_id) else None


from qa_scenarios import Scenario, SCENARIOS

RESULTS = frozenset({"passed","failed","skipped","blocked"})
_UNOBSERVED = object()
CAPTURE_RE = re.compile(r"screenshot-[0-9]{3}\.png\Z")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def write_json(path: Path, payload: dict) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


class Session:
    def __init__(self, folder: Path, scenario: Scenario, uid: str, *, marker=None) -> None:
        self.folder, self.scenario, self.uid = folder, scenario, uid
        self.state, self.started_at, self.ended_at = "running", utc_now(), None
        self.observations = [{"check": i, "result": "not_run"} for i in range(len(scenario.checks))]
        self._marker_start = self._normalize_marker(marker) if marker is not None else None
        if marker is not None and not self._marker_start: raise ValueError("Не подтверждена версия QA.")
        self._marker_last = self._marker_start
        self.captures=[]
        self.evidence_status = "bound" if self._marker_start else "unbound"

    @staticmethod
    def _normalize_marker(marker):
        if type(marker) is not dict: return None
        from qa_marker import validate_marker
        return validate_marker(marker, marker.get("buildSha"), marker.get("resourceDigest"))

    @property
    def marker_start(self):
        return dict(self._marker_start) if self._marker_start else None

    def observe_marker(self, marker=_UNOBSERVED):
        if self.state!="running":raise ValueError("Проверка не активна.")
        if not self._marker_start: return None
        if marker is _UNOBSERVED: raise ValueError("Нужна свежая проверка той же сборки QA.")
        from qa_marker import validate_marker
        latest=validate_marker(marker,self._marker_start["buildSha"],self._marker_start["resourceDigest"],previous_boot=self._marker_start["bootId"])
        if latest is None or latest["observedAt"]<self._marker_last["observedAt"]:
            self.evidence_status="interrupted"
            self.finish("interrupted")
            raise ValueError("Версия или запуск QA не подтверждены. Проверка прервана.")
        self._marker_last=latest
        return latest["observedAt"]

    def _evidence(self):
        if not self._marker_start:return {}
        return {"markerStart":self._marker_start,"markerLast":self._marker_last,"evidenceStatus":self.evidence_status,"captures":self.captures}

    @classmethod
    def new(cls, root: Path, scenario: Scenario, *, marker=None) -> Session:
        uid = uuid.uuid4().hex
        folder = root / ("regal-qa-"+uid)
        session = cls(folder, scenario, uid, marker=marker)
        folder.mkdir(parents=True, exist_ok=False)
        write_json(folder/"job.json", {
            "schema": 2 if session._marker_start else 1, "id": uid, "mode": "manual", "scenario": scenario.slug,
            "checks": list(scenario.checks), "createdAt": session.started_at, **session._evidence(),
        })
        session.persist()
        return session

    def persist(self) -> None:
        write_json(self.folder/"report.json", {
            "schema": 2 if self._marker_start else 1, "id": self.uid, "scenario": self.scenario.slug, "mode": "manual",
            "state": self.state, "startedAt": self.started_at, "endedAt": self.ended_at,
            "observationSource": "player", "checks": list(self.scenario.checks),
            "observations": self.observations, **self._evidence(),
        })

    def record(self, ordinal: int, result: str, *, marker=_UNOBSERVED) -> None:
        if self.state != "running" or type(ordinal) is not int or not 0 <= ordinal < len(self.observations) or result not in RESULTS:
            raise ValueError("Шаг нельзя изменить.")
        if self.observations[ordinal]["result"] != "not_run":
            raise ValueError("Результат шага уже записан.")
        observed=self.observe_marker(marker)
        self.observations[ordinal]["result"] = result
        if observed is not None:self.observations[ordinal]["markerObservedAt"]=observed
        if all(o["result"] != "not_run" for o in self.observations):
            self.finish("completed")
        else:
            self.persist()

    def finish(self, state: str) -> None:
        if state not in {"stopped","completed","interrupted"}:
            raise ValueError("Неизвестный статус.")
        if self.state != "running":
            return
        if state == "completed" and any(o["result"] == "not_run" for o in self.observations):
            raise ValueError("Невыполненные шаги нельзя объявить завершёнными.")
        self.state=state
        self.ended_at=utc_now()
        self.persist()

    def screenshot_target(self) -> Path:
        if self.state != "running":
            raise ValueError("Для скриншота нужна активная проверка.")
        for n in range(1,1000):
            p=self.folder / f"screenshot-{n:03}.png"
            if not p.exists():
                return p
        raise ValueError("Лимит скриншотов исчерпан.")

    @staticmethod
    def _capture_digest(path):
        digest=hashlib.sha256()
        with path.open("rb") as f:
            header=f.read(8)
            if header!=b"\x89PNG\r\n\x1a\n":raise ValueError("Недопустимый кадр проверки.")
            digest.update(header)
            for block in iter(lambda:f.read(65536),b""):digest.update(block)
        return digest.hexdigest()

    def record_capture(self, path: Path, *, marker=_UNOBSERVED) -> None:
        if self.state!="running" or not CAPTURE_RE.fullmatch(path.name) or path.is_symlink() or not path.is_file() or path.resolve().parent!=self.folder.resolve() or any(c["file"]==path.name for c in self.captures):
            raise ValueError("Недопустимый кадр проверки.")
        digest=self._capture_digest(path)
        observed=self.observe_marker(marker)
        if observed is not None:
            self.captures.append({"file":path.name,"sha256":digest,"markerObservedAt":observed})
            self.persist()

    def record_native(self, value, *, marker=_UNOBSERVED) -> None:
        if self.state!="running" or self.scenario.slug!="selected-actor" or not valid_native_report(value,self.uid):
            raise ValueError("Недопустимый серверный отчёт.")
        self.observe_marker(marker)
        write_json(self.folder/"game-report.json",value)
        if self._marker_start:self.persist()

    def archive(self) -> Path:
        """Whitelist locally generated artifacts, not arbitrary session files."""
        p=self.folder.parent/(self.folder.name+"-results.zip")
        if p.exists():
            p=self.folder.parent/(self.folder.name+"-results-"+uuid.uuid4().hex[:8]+".zip")
        confirmed={c["file"]:c["sha256"] for c in self.captures}
        if self._marker_start:
            for name,digest in confirmed.items():
                file=self.folder/name
                if not file.is_file() or file.is_symlink() or file.resolve().parent!=self.folder.resolve() or self._capture_digest(file)!=digest:
                    raise ValueError("Подтверждённый кадр изменён или отсутствует; ZIP не создан.")
        with zipfile.ZipFile(p, "x", compression=zipfile.ZIP_DEFLATED) as z:
            for file in sorted(self.folder.iterdir()):
                allowed=file.name in {"report.json","job.json","game-report.json"} or (CAPTURE_RE.fullmatch(file.name) and (not self._marker_start or file.name in confirmed))
                if allowed and file.is_file() and not file.is_symlink() and file.resolve().parent == self.folder.resolve():
                    z.write(file, file.name)
        return p
