'use strict';
// Starts a trusted, already installed LOCAL server only after the static preflight.
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const {randomBytes}=require('node:crypto');
const { readTarget, binaryName } = require('./check-runtime.cjs');

const target = readTarget(process.argv.slice(2), 'start-runtime.cjs');
if (!target.root) {
  process.exitCode = target.status;
} else {
  const env={...target.env};
  // Only the just-verified QA stage can produce these wrapper facts. No
  // inherited metadata, no proof of binary provenance or actual game startup.
  if(target.qaProof)Object.assign(env,{REGAL_QA_BUILD_SHA:target.qaProof.commit,REGAL_QA_RESOURCE_DIGEST:target.qaProof.resourcesSha256,REGAL_QA_BOOT_ID:randomBytes(16).toString('hex')});
  const child = spawn(path.join(target.root, binaryName()), [], {
    cwd: target.root, env, shell: false, stdio: 'inherit'
  });
  const forward = signal => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(process.platform === 'win32' ? 'SIGTERM' : signal);
    }
  };
  const handlers = ['SIGINT', 'SIGTERM'].map(sig => [sig, () => forward(sig)]);
  for (const [sig, handler] of handlers) process.on(sig, handler);
  let failed = false;
  child.once('error', () => {
    failed = true;
    console.error('Не удалось запустить локальный бинарник. Проверьте платформу и разрешения.');
  });
  child.once('close', (code, signal) => {
    for (const [sig, handler] of handlers) process.off(sig, handler);
    process.exitCode = failed ? 1 : (code ?? (128 + (os.constants.signals[signal] || 0)));
  });
}
