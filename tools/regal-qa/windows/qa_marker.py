"""Validate fresh wrapper-reported QA marker evidence, never a GTA test pass."""
from __future__ import annotations

import re
import time


MARKER_PORT = 22107
MARKER_PATH = "/regal-qa/marker-v2"
_FIXED = {
    "protocol": "regal-qa-v2",
    "profile": "isolated-qa",
    "state": "diagnostics-ready",
    "source": "wrapper-reported",
    "gamePort": 22105,
    "resourcePort": 22106,
}
_KEYS = set(_FIXED) | {"buildSha", "resourceDigest", "bootId", "observedAt", "playerCount"}
_MAX_SAFE_INTEGER = 2**53 - 1


def _hex(value, lengths):
    return type(value) is str and len(value) in lengths and re.fullmatch("[a-f0-9]+", value) is not None


def _safe_integer(value):
    return type(value) is int and 0 <= value <= _MAX_SAFE_INTEGER


def _expected_ok(expected_sha, expected_digest, previous_boot, now_ms):
    return (
        _hex(expected_sha, (40, 64))
        and _hex(expected_digest, (64,))
        and (previous_boot is None or _hex(previous_boot, (32,)))
        and (now_ms is None or _safe_integer(now_ms))
    )


def validate_marker(value, expected_sha, expected_digest, *, previous_boot=None, now_ms=None):
    """Return a fresh exact DTO or None; previous_boot, if supplied, must match.

    Player count is a fresh native observation, not evidence of gameplay or
    process ownership. Unknown count never means zero. No fallback to v1.
    """
    if not _expected_ok(expected_sha, expected_digest, previous_boot, now_ms):
        return None
    if type(value) is not dict or value.keys() != _KEYS:
        return None
    if not all(type(value[key]) is type(reference) and value[key] == reference
               for key, reference in _FIXED.items()):
        return None
    if (not _hex(value["buildSha"], (40, 64)) or value["buildSha"] != expected_sha
            or not _hex(value["resourceDigest"], (64,)) or value["resourceDigest"] != expected_digest
            or not _hex(value["bootId"], (32,))
            or (previous_boot is not None and value["bootId"] != previous_boot)):
        return None
    if not _safe_integer(value["observedAt"]) or not _safe_integer(value["playerCount"]):
        return None
    if now_ms is None:
        now_ms = time.time_ns() // 1_000_000
    if not _safe_integer(now_ms) or not 0 <= now_ms - value["observedAt"] <= 5000:
        return None
    return dict(value)


def verify_marker(fetch, expected_sha, expected_digest, *, previous_boot=None, now_ms=None):
    """Use an injected bounded loopback getter, exactly once, for marker v2."""
    if not _expected_ok(expected_sha, expected_digest, previous_boot, now_ms) or not callable(fetch):
        return None
    try:
        value = fetch(MARKER_PORT, MARKER_PATH)
    except Exception:
        return None
    return validate_marker(value, expected_sha, expected_digest,
                           previous_boot=previous_boot, now_ms=now_ms)
