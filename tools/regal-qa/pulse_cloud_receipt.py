"""Offline import of a stored accept_report.py Pulse receipt, not attestation.

No SSH, network, discovery, receiver implementation or file writes. Caller
supplies the authorized absolute report directory and independent exact build/run.
"""
from __future__ import annotations

import json

from pulse_summary import MAX_BYTES, _expected, _unique_object, _read_report_bytes, validate_summary

RECEIPT_STATUSES = frozenset({"pass", "fail", "timeout", "disconnected", "lost-qa-endpoint", "invalid-session"})
MAX_RECEIPT_STAGES = 32
MAX_EPOCH = 253402300799  # technical upper bound: 9999-12-31 23:59:59 UTC


def _epoch(value):
    return type(value) is int and 0 <= value <= MAX_EPOCH


def _bounds(now, not_before):
    return ((now is None or _epoch(now)) and (not_before is None or _epoch(not_before))
            and (now is None or not_before is None or not_before <= now))


def validate_cloud_receipt(raw: bytes, expected_sha: str, expected_run: str, *, now=None, not_before=None):
    """Validate six-field stored receipt and optional independently trusted time.

    Time bounds are inclusive integer epoch seconds. Without caller-supplied
    bounds, receiver timestamp is shape-only. Neither receipt nor bounds
    prove the sender's identity, actual installation or a native GTA result.
    """
    if (not _expected(expected_sha, expected_run) or not _bounds(now, not_before)
            or type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES):
        return None
    try:
        value = json.loads(raw.decode("utf8"), object_pairs_hook=_unique_object)
    except (UnicodeError, ValueError, RecursionError):
        return None
    if type(value) is not dict or set(value) != {"sha", "run", "status", "steps", "received", "source"}:
        return None
    received, reported, steps = value["received"], value["status"], value["steps"]
    if (type(value["source"]) is not str or value["source"] != "pulse-client"
            or not _epoch(received) or (now is not None and received > now) or (not_before is not None and received < not_before)
            or type(reported) is not str or reported not in RECEIPT_STATUSES
            or type(steps) is not list or len(steps) > MAX_RECEIPT_STAGES):
        return None
    # Reuse the strict sender-summary validation (exact independent SHA/run,
    # actual stage labels, no duplicates, truthful partial/unknown result).
    sender = {key: value[key] for key in ("sha", "run", "status", "steps")}
    try:
        result = validate_summary(json.dumps(sender, ensure_ascii=True, allow_nan=False).encode("utf8"), expected_sha, expected_run)
    except (TypeError, ValueError, RecursionError):
        return None
    if result is None:
        return None
    return {**result, "source": "pulse-3.2-cloud-receipt", "receiptSource": "pulse-client", "received": received}


def read_cloud_receipt(report_root, expected_sha, expected_run, *, now=None, not_before=None):
    """Read exactly <expected_run>.json, with no filename input or discovery."""
    if not _expected(expected_sha, expected_run) or not _bounds(now, not_before):
        return None
    raw = _read_report_bytes(report_root, expected_run + ".json")
    return validate_cloud_receipt(raw, expected_sha, expected_run, now=now, not_before=not_before)
