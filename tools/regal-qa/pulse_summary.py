"""Offline import of the exact REGAL Pulse 3.2 uploaded-source summary.

No receiver/SSH, network, file discovery, screenshot or launcher. The summary
is sender-reported only: it contains no native report, marker, digest, boot ID
or manual evidence and cannot attest actual installation or a GTA PASS.
"""
from __future__ import annotations

import json
import os
import re
import stat
from pathlib import Path

MAX_BYTES = 4096
MAX_STAGES = 64
SHA = re.compile(r"[a-f0-9]{40}\Z")
RUN = re.compile(r"[a-f0-9]{32}\Z")
FAILURE = re.compile(r"failed-[a-z-]{1,24}\Z")
ERROR = re.compile(r"error-[A-Za-z_][A-Za-z0-9_]{0,63}\Z")
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.json\Z")
REQUIRED_STAGES = tuple("chat-idle auth registered appearance created hud water worn stored db-stored reopen restored returned drank db-drank drive seated speedometer".split())
# Keep the actual sender's literal stage names; no inferred app coverage.
REPORTED_STATUSES = frozenset({
    "disconnected", "timeout", "lost-qa-endpoint", "invalid-session",
    "fail", "pass", "cancelled",
})


def _expected(sha, run):
    return type(sha) is str and SHA.fullmatch(sha) is not None and type(run) is str and RUN.fullmatch(run) is not None


def _unique_object(items):
    out = {}
    for key, value in items:
        if key in out:
            raise ValueError("duplicate key")
        out[key] = value
    return out


def validate_summary(raw: bytes, expected_sha: str, expected_run: str):
    """Validate exact sender bytes against independently supplied full SHA/run.

    Neither a self-asserted identity nor a prefix is accepted. Returns a fresh
    minimal normalized record, not a verification of the sender or game.
    """
    if not _expected(expected_sha, expected_run) or type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        return None
    try:
        value = json.loads(raw.decode("utf8"), object_pairs_hook=_unique_object)
    except (UnicodeError, ValueError, RecursionError):
        return None
    if type(value) is not dict or set(value) != {"sha", "run", "status", "steps"}:
        return None
    if type(value["sha"]) is not str or value["sha"] != expected_sha or type(value["run"]) is not str or value["run"] != expected_run:
        return None
    reported, steps = value["status"], value["steps"]
    if type(reported) is not str or not (reported in REPORTED_STATUSES or ERROR.fullmatch(reported)):
        return None
    if type(steps) is not list or len(steps) > MAX_STAGES:
        return None
    if any(type(x) is not str or not (x in REQUIRED_STAGES or FAILURE.fullmatch(x)) for x in steps):
        return None
    if len(set(steps)) != len(steps):
        return None
    missing = [x for x in REQUIRED_STAGES if x not in steps]
    failed = [x for x in steps if FAILURE.fullmatch(x)]
    return {
        "source": "pulse-3.2-summary", "sha": expected_sha, "run": expected_run,
        "reportedStatus": reported if reported in REPORTED_STATUSES else "error",
        "status": "partial" if steps else "unknown",
        "reportedSteps": list(steps), "missingStages": missing, "failedStages": failed,
        "stagesComplete": not missing,
        "reportedPassConsistent": reported == "pass" and not missing and not failed,
        "nativeEvidence": "unknown", "manualEvidence": "unknown",
        "browserEvidence": "unknown", "fixtureEvidence": "unknown",
        "nativeAccepted": False, "installedVerified": False,
    }


def _fingerprint(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def _read_report_bytes(report_root, file_name):
    """Read one explicit .json direct child of the trusted absolute report root.

    POSIX cloud-local secure descriptor walk only; fail closed when unavailable.
    No directory search, symlinks, hardlinks, archive extraction or writing.
    The external receiver's filename convention is not assumed.
    """
    if type(file_name) is not str or not NAME.fullmatch(file_name):
        return None
    if os.name != "posix" or not all(hasattr(os, k) for k in ("O_NOFOLLOW", "O_DIRECTORY", "O_NONBLOCK", "O_CLOEXEC")):
        return None
    if os.open not in os.supports_dir_fd or os.stat not in os.supports_dir_fd or os.stat not in os.supports_follow_symlinks:
        return None
    directory = fd = None
    try:
        root = Path(report_root)
        if not root.is_absolute() or len(root.parts) < 2 or ".." in root.parts or root.anchor != "/":
            return None
        dflags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        directory = os.open("/", dflags)
        for part in root.parts[1:]:
            child = os.open(part, dflags, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open(file_name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or not 0 < before.st_size <= MAX_BYTES:
            return None
        raw = bytearray()
        while len(raw) <= MAX_BYTES:
            chunk = os.read(fd, MAX_BYTES + 1 - len(raw))
            if not chunk:
                break
            raw.extend(chunk)
        if len(raw) != before.st_size or len(raw) > MAX_BYTES:
            return None
        if _fingerprint(before) != _fingerprint(os.fstat(fd)) or _fingerprint(before) != _fingerprint(os.stat(file_name, dir_fd=directory, follow_symlinks=False)):
            return None
        return bytes(raw)
    except (OSError, TypeError, ValueError, OverflowError):
        return None
    finally:
        if fd is not None:
            os.close(fd)
        if directory is not None:
            os.close(directory)


def read_summary(report_root, file_name, expected_sha, expected_run):
    """Read one explicitly authorized local summary; no receiver convention."""
    if not _expected(expected_sha, expected_run):
        return None
    raw = _read_report_bytes(report_root, file_name)
    return validate_summary(raw, expected_sha, expected_run)
