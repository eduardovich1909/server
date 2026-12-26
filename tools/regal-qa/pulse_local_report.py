"""Offline validation of explicit, authorized Pulse 3.2 report.json bytes.

Source shape only; no file access, archive extraction, screenshots, network,
runtime attestation or implied native/manual acceptance.
"""
from __future__ import annotations

import json
import math

from pulse_summary import (
    REQUIRED_STAGES, MAX_STAGES, FAILURE, ERROR, REPORTED_STATUSES,
    _expected, _unique_object,
)

MAX_REPORT_BYTES = 16384
SHOT_STAGES = frozenset("registered appearance created hud water stored restored drank speedometer".split())
NATIVE_CHECKS = frozenset({"world-dimension", "position-readable", "health-readable"})
NATIVE_RESULTS = frozenset({"pass", "fail", "unavailable"})
BASE_KEYS = frozenset({"status", "steps", "native", "screenshots", "missing"})


def _native(value, run):
    # Matches the uploaded Pulse 3.2 selected-actor report shape. Its source
    # string is self-reported data here, not an independent native proof.
    if (type(value) is not dict or set(value) != {"version", "requestId", "scenario", "source", "status", "checks"}
            or type(value["version"]) is not int or value["version"] != 1
            or value["requestId"] != run or value["scenario"] != "selected-actor" or value["source"] != "rage-server"
            or type(value["status"]) is not str or value["status"] not in NATIVE_RESULTS
            or type(value["checks"]) is not list or len(value["checks"]) != len(NATIVE_CHECKS)):
        return None
    checks = value["checks"]
    if any(type(c) is not dict or set(c) != {"id", "status"} or type(c["id"]) is not str or c["id"] not in NATIVE_CHECKS
           or type(c["status"]) is not str or c["status"] not in NATIVE_RESULTS for c in checks):
        return None
    statuses = {c["status"] for c in checks}
    expected = "fail" if "fail" in statuses else "unavailable" if "unavailable" in statuses else "pass"
    if {c["id"] for c in checks} != NATIVE_CHECKS or value["status"] != expected:
        return None
    return {"version": 1, "requestId": run, "scenario": "selected-actor", "source": "rage-server",
            "status": expected, "checks": [{"id": c["id"], "status": c["status"]} for c in checks]}


def _seconds(value, previous):
    try:
        return type(value) in (int, float) and math.isfinite(value) and value >= 0 and value >= previous
    except (OverflowError, ValueError):
        return False


def validate_local_report(raw: bytes, expected_sha: str, expected_run: str):
    """Return a fresh normalized record, or None for malformed/mismatched data.

    Full expected SHA/run must be independently supplied. A source-generated
    report that never observed either may describe an unbound interruption;
    it does not identify the expected run and cannot supply any stage evidence.
    """
    if not _expected(expected_sha, expected_run) or type(raw) is not bytes or not 0 < len(raw) <= MAX_REPORT_BYTES:
        return None
    try:
        value = json.loads(raw.decode("utf8"), object_pairs_hook=_unique_object)
    except (UnicodeError, ValueError, RecursionError):
        return None
    if type(value) is not dict:
        return None
    keys = set(value)
    bound = keys == BASE_KEYS | {"run", "sha"}
    if not bound and keys != BASE_KEYS:
        return None
    if bound and (type(value["sha"]) is not str or value["sha"] != expected_sha
                  or type(value["run"]) is not str or value["run"] != expected_run):
        return None
    reported, raw_steps, raw_native, shots, missing = (value[k] for k in ("status", "steps", "native", "screenshots", "missing"))
    if type(reported) is not str or not (reported in REPORTED_STATUSES or ERROR.fullmatch(reported)):
        return None
    if type(raw_steps) is not list or len(raw_steps) > MAX_STAGES or type(shots) is not dict or len(shots) > len(SHOT_STAGES):
        return None
    steps, seen, failed = [], set(), []
    previous = 0
    for step in raw_steps:
        if type(step) is not dict or set(step) != {"event", "seconds"}:
            return None
        event, seconds = step["event"], step["seconds"]
        if type(event) is not str or not (event in REQUIRED_STAGES or FAILURE.fullmatch(event)) or event in seen or not _seconds(seconds, previous):
            return None
        previous = seconds
        seen.add(event)
        steps.append({"event": event, "seconds": seconds})
        if FAILURE.fullmatch(event):
            failed.append(event)
    expected_missing = [x for x in REQUIRED_STAGES if x not in seen]
    if type(missing) is not list or missing != expected_missing:
        return None
    if any(k not in SHOT_STAGES or k not in seen or type(v) is not str or v not in {"saved", "unavailable"} for k, v in shots.items()):
        return None
    if not bound and (steps or raw_native is not None or shots or reported in {"pass", "fail"}):
        return None
    native = None
    if raw_native is not None:
        if not bound or "hud" not in seen:
            return None
        native = _native(raw_native, expected_run)
        if native is None:
            return None
    good = not expected_missing and not failed and native is not None and native["status"] == "pass"
    bad = bool(failed) or (native is not None and native["status"] in {"fail", "unavailable"})
    if reported == "pass" and not good or reported == "fail" and not bad:
        return None
    # Sender checks failure/success before continuing its poll. Cancellation
    # can override either terminal status, and exceptions may interrupt a poll.
    if reported in {"timeout", "disconnected", "lost-qa-endpoint", "invalid-session"} and (good or bad):
        return None
    return {
        "source": "pulse-3.2-local-report", "identityBound": bound,
        "sha": expected_sha if bound else None, "run": expected_run if bound else None,
        "reportedStatus": reported if reported in REPORTED_STATUSES else "error",
        "status": "partial" if bound and steps else "unknown",
        "reportedSteps": steps, "missingStages": expected_missing, "failedStages": failed,
        "stagesComplete": not expected_missing,
        "reportedPassConsistent": reported == "pass" and good,
        "nativeReported": native, "nativeEvidence": "reported" if native else "unknown",
        "screenshotsReported": dict(shots), "visualEvidence": "unknown",
        "manualEvidence": "unknown", "browserEvidence": "unknown", "fixtureEvidence": "unknown",
        "nativeAccepted": False, "installedVerified": False,
    }
