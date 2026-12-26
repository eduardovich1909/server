import json
import unittest
from pulse_queue import assess

SHA='a'*40
OLDER='b'*40
RUN='c'*32
OTHER='d'*32
MARKER={'protocol':'regal-qa-v1','profile':'isolated-qa','gamePort':22205,'resourcePort':22206,'enabled':True}

def encoded(x):
    return json.dumps(x).encode()

def auto(sha=SHA,run=RUN,steps=None):
    return encoded({'sha':sha,'run':run,'steps':steps or []})

def check(marker=encoded(MARKER),state=None,expected=SHA,prior=None,observed=1000,now=1001):
    return assess(expected,marker,auto() if state is None else state,observed,now,prior)

class PulseQueue(unittest.TestCase):
    def test_exact_live_run_waits_for_actual_entry(self):
        x=check()
        self.assertEqual(x['state'],'waiting-game-entry')
        self.assertEqual(x['run'],RUN)
        self.assertEqual(x['observedStages'],0)
        self.assertFalse(x['nativeAccepted'])
        self.assertFalse(x['installedVerified'])
        self.assertFalse(x['mayStartAnother'])

    def test_never_mix_profiles_or_prefixes_or_stale_observation(self):
        for marker in ({**MARKER,'gamePort':22105},{**MARKER,'enabled':1},{**MARKER,'resourcePort':22006}):
            self.assertEqual(check(marker=encoded(marker))['state'],'marker-unverified')
        self.assertEqual(check(expected=SHA[:10])['state'],'verified-build-required')
        self.assertEqual(check(now=1031)['state'],'observation-stale')
        self.assertEqual(check(observed=1002,now=1001)['state'],'observation-stale')
        self.assertEqual(check(state=b'{"sha":"x","sha":"y"}')['state'],'auto-unverified')

    def test_old_build_running_queues_new_build_without_duplicate_attempt(self):
        x=check(state=auto(OLDER,RUN,['auth']))
        self.assertEqual(x['state'],'previous-build-active')
        self.assertEqual(x['queuedSha'],SHA)
        self.assertEqual(x['activeSha'],OLDER)
        self.assertFalse(x['mayStartAnother'])
        self.assertFalse(x['nativeAccepted'])

    def test_same_run_progress_and_monotonic_identity(self):
        prior=check(state=auto(steps=['chat-idle','auth']))
        self.assertEqual(prior['state'],'stages-reported')
        x=check(state=auto(steps=['chat-idle','auth','registered']),prior=prior)
        self.assertEqual(x['observedStages'],3)
        self.assertEqual(check(state=auto(steps=['auth']),prior=prior)['state'],'run-evidence-conflict')
        self.assertEqual(check(state=auto(run=OTHER),prior=prior)['state'],'run-evidence-conflict')
        self.assertEqual(check(state=auto(steps=['auth','auth']))['state'],'auto-unverified')
        self.assertEqual(check(state=auto(steps=['auth','unknown']))['state'],'auto-unverified')

    def test_all_steps_and_failed_event_do_not_prove_native_acceptance(self):
        from pulse_summary import REQUIRED_STAGES
        all_steps=list(REQUIRED_STAGES)
        x=check(state=auto(steps=all_steps))
        self.assertEqual(x['state'],'await-native-report')
        self.assertEqual(x['observedStages'],18)
        self.assertFalse(x['nativeAccepted'])
        self.assertEqual(check(state=auto(steps=['auth','failed-hud']))['state'],'scenario-reported-failure')

    def test_malformed_observation_clock_fails_closed(self):
        for stamp in (10**1000, -1, True, float('nan'), float('inf'), -float('inf')):
            with self.subTest(stamp=type(stamp).__name__):
                self.assertEqual(check(observed=stamp,now=stamp)['state'],'observation-stale')

    def test_missing_endpoint_waits_and_never_grants_start_authority(self):
        x=check(marker=None)
        self.assertEqual(x['state'],'marker-unverified')
        self.assertEqual(x['queuedSha'],SHA)
        self.assertFalse(x['mayStartAnother'])
        self.assertFalse(x['nativeAccepted'])
