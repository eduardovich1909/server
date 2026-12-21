"""Private, local test evidence. A launcher never implies GTA tests passed."""
from __future__ import annotations

import http.client
import json
import re
import uuid
import zipfile
from dataclasses import dataclass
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


@dataclass(frozen=True)
class Scenario:
    slug: str
    label: str
    checks: tuple[str, ...]


SCENARIOS = (
    Scenario("selected-actor", "Спавн: серверное наблюдение", (
        "Войти одноразовым тестовым аккаунтом и выбрать персонажа.",
        "Выполнить команду, которую лаунчер покажет для этого запуска.",
        "Сверить факт спавна и отдельно проверить управление и экран.",
    )),
    Scenario("onboarding", "Вход и персонаж", (
        "Войти тестовым аккаунтом и открыть список персонажей.",
        "Создать персонажа; убедиться, что имя и слот сохранились после входа.",
        "Выбрать точку входа и убедиться, что управление вернулось.",
    )),
    Scenario("inventory", "Инвентарь", (
        "Открыть инвентарь клавишей I после спавна.",
        "Перенести предмет в свободную ячейку и проверить количество.",
        "Закрыть окно, войти повторно и проверить положение предмета.",
    )),
    Scenario("appearance", "Редактор внешности", (
        "Открыть ателье; проверить вращение и увеличение камеры.",
        "Сменить параметр, сохранить и открыть редактор повторно.",
        "Закрыть редактор и проверить камеру и управление персонажем.",
    )),
    Scenario("hydration", "Вода и жажда", (
        "Обнаружить шкалу жажды и подождать её изменения.",
        "Выпить воду в инвентаре; проверить остаток и рост шкалы.",
        "Переподключиться и проверить сохранение значения.",
    )),
    Scenario("registrations", "Регистрация и авторизация", (
        "Создать новый отдельный тестовый аккаунт. Не записывать пароль в отчёт.",
        "Выйти и войти тем же тестовым аккаунтом.",
        "Проверить ошибку входа и сохранение фокуса формы.",
    )),
    Scenario("spawn", "Обе точки спавна", (
        "Выбрать аэропорт и проверить положение и управление.",
        "Переподключиться и выбрать площадь Легиона.",
    )),
    Scenario("hud", "HUD, курсор и чат", (
        "Проверить HUD после спавна: наложения, отступы, читаемость.",
        "Открыть меню, проверить курсор, клавишу T и отсутствие действий машины/персонажа.",
        "Закрыть меню: проверить возврат HUD, чата и управления.",
    )),
    Scenario("welcome", "Стартовая награда", (
        "На тестовом персонаже подойти к пункту прибытия и получить воду.",
        "Сверить стопку в инвентаре и отсутствие повторной награды после входа.",
    )),
    Scenario("vehicles", "За рулём", (
        "Сесть за руль разрешённой тестовой машины и проверить спидометр.",
        "Проверить двигатель, свет и ремень; выйти, индикаторы водителя должны исчезнуть.",
    )),
    Scenario("backpack", "Рюкзак и сохранение", (
        "Получить, надеть и открыть 30 ячеек рюкзака.",
        "Переложить предмет, переподключиться и проверить сохранение.",
        "Убедиться, что непустой рюкзак не снимается; вернуть предмет и снять пустой.",
    )),
    Scenario("interactions", "Взаимодействия и меню", (
        "Открыть доступное взаимодействие только в его зоне.",
        "Проверить мышь, клавиатуру, закрытие меню, возврат действий в мир.",
    )),
)

RESULTS = frozenset({"passed","failed","skipped"})
CAPTURE_RE = re.compile(r"screenshot-[0-9]{3}\.png\Z")


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def write_json(path: Path, payload: dict) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


class Session:
    def __init__(self, folder: Path, scenario: Scenario, uid: str) -> None:
        self.folder, self.scenario, self.uid = folder, scenario, uid
        self.state, self.started_at, self.ended_at = "running", utc_now(), None
        self.observations = [{"check": i, "result": "not_run"} for i in range(len(scenario.checks))]

    @classmethod
    def new(cls, root: Path, scenario: Scenario) -> Session:
        uid = uuid.uuid4().hex
        folder = root / ("regal-qa-"+uid)
        folder.mkdir(parents=True, exist_ok=False)
        session = cls(folder, scenario, uid)
        write_json(folder/"job.json", {
            "schema": 1, "id": uid, "mode": "manual", "scenario": scenario.slug,
            "checks": list(scenario.checks), "createdAt": session.started_at,
        })
        session.persist()
        return session

    def persist(self) -> None:
        write_json(self.folder/"report.json", {
            "schema": 1, "id": self.uid, "scenario": self.scenario.slug, "mode": "manual",
            "state": self.state, "startedAt": self.started_at, "endedAt": self.ended_at,
            "observationSource": "player", "checks": list(self.scenario.checks),
            "observations": self.observations,
        })

    def record(self, ordinal: int, result: str) -> None:
        if self.state != "running" or type(ordinal) is not int or not 0 <= ordinal < len(self.observations) or result not in RESULTS:
            raise ValueError("Шаг нельзя изменить.")
        if self.observations[ordinal]["result"] != "not_run":
            raise ValueError("Результат шага уже записан.")
        self.observations[ordinal]["result"] = result
        if all(o["result"] != "not_run" for o in self.observations):
            self.finish("completed")
        else:
            self.persist()

    def finish(self, state: str) -> None:
        if state not in {"stopped","completed"}:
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

    def record_native(self, value) -> None:
        if self.state!="running" or self.scenario.slug!="selected-actor" or not valid_native_report(value,self.uid):
            raise ValueError("Недопустимый серверный отчёт.")
        write_json(self.folder/"game-report.json",value)

    def archive(self) -> Path:
        """Whitelist locally generated artifacts, not arbitrary session files."""
        p=self.folder.parent/(self.folder.name+"-results.zip")
        if p.exists():
            p=self.folder.parent/(self.folder.name+"-results-"+uuid.uuid4().hex[:8]+".zip")
        with zipfile.ZipFile(p, "x", compression=zipfile.ZIP_DEFLATED) as z:
            for file in sorted(self.folder.iterdir()):
                allowed=file.name in {"report.json","job.json","game-report.json"} or CAPTURE_RE.fullmatch(file.name)
                if allowed and file.is_file() and not file.is_symlink() and file.resolve().parent == self.folder.resolve():
                    z.write(file, file.name)
        return p
