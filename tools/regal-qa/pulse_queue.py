"""Classify independently observed Pulse 3.2 QA state without starting it.

Inputs are bytes from the already authorized local marker and /auto reads,
not network instructions. V1 marker lacks build provenance; reported steps
never establish native acceptance, deployment or authority to start a run.
"""
from __future__ import annotations

import json
from pulse_summary import MAX_BYTES, MAX_STAGES, REQUIRED_STAGES, FAILURE, RUN, SHA, _unique_object

MARKER = {'protocol':'regal-qa-v1','profile':'isolated-qa','gamePort':22205,'resourcePort':22206,'enabled':True}
MAX_AGE = 30
MAX_CLOCK = 253402300799  # bounded nonnegative seconds; year 9999 in UTC


def _json(raw):
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        return None
    try:
        return json.loads(raw.decode('utf8'), object_pairs_hook=_unique_object)
    except (ValueError, UnicodeError, RecursionError):
        return None


def _match(value, regex):
    return type(value) is str and regex.fullmatch(value) is not None


def _stages(value):
    return (type(value) is list and len(value) <= MAX_STAGES and
            all(type(x) is str and (x in REQUIRED_STAGES or FAILURE.fullmatch(x)) for x in value) and
            len(set(value)) == len(value))


def assess(expected_sha, marker_raw, auto_raw, observed_at, now, prior=None):
    """Use a trusted caller's independently CI-verified full candidate SHA.

    observed_at/now are seconds in the same clock, not the marker's time.
    prior is the previous normalized record for the *same* tracked run; a
    confirmed terminal/new run requires an explicit new tracking context.
    No output directs an automatic start; the existing Pulse agent owns it.
    """
    out = {'state':'verified-build-required','queuedSha':None,'activeSha':None,'run':None,
           'observedStages':0,'reportedSteps':[], 'nativeAccepted':False,
           'installedVerified':False,'mayStartAnother':False}
    if not _match(expected_sha,SHA):
        return out
    out['queuedSha']=expected_sha
    if not all(type(x) in (int,float) and 0 <= x <= MAX_CLOCK for x in (observed_at,now)) or not 0 <= now-observed_at <= MAX_AGE:
        out['state']='observation-stale'
        return out
    marker=_json(marker_raw)
    if type(marker) is not dict or not all(k in marker and type(marker[k]) is type(v) and marker[k]==v for k,v in MARKER.items()):
        out['state']='marker-unverified'
        return out
    value=_json(auto_raw)
    if (type(value) is not dict or set(value)!={'sha','run','steps'} or not _match(value['sha'],SHA)
        or not _match(value['run'],RUN) or not _stages(value['steps'])):
        out['state']='auto-unverified'
        return out
    sha,run,steps=value['sha'],value['run'],value['steps']
    if prior is not None:
        if (type(prior) is not dict or not _match(prior.get('activeSha'),SHA) or not _match(prior.get('run'),RUN)
            or not _stages(prior.get('reportedSteps')) or prior['activeSha']!=sha or prior['run']!=run
            or not set(prior['reportedSteps']).issubset(steps)):
            out['state']='run-evidence-conflict'
            return out
    seen=set(steps)
    out.update(activeSha=sha,run=run,reportedSteps=list(steps),observedStages=sum(x in seen for x in REQUIRED_STAGES))
    if sha!=expected_sha:
        out['state']='previous-build-active'
    elif any(FAILURE.fullmatch(x) for x in steps):
        out['state']='scenario-reported-failure'
    elif not steps:
        out['state']='waiting-game-entry'
    elif all(x in seen for x in REQUIRED_STAGES):
        out['state']='await-native-report'
    else:
        out['state']='stages-reported'
    return out
