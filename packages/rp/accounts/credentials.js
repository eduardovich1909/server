'use strict';
// Password storage uses Node's built-in asynchronous scrypt; no secrets are logged.
const { scrypt, randomBytes, timingSafeEqual } = require('crypto');
const { promisify } = require('util');
const derive = promisify(scrypt);
const OPTIONS = Object.freeze({ N:32768, r:8, p:3, maxmem:64*1024*1024 });
class AuthError extends Error {
  constructor(code) { super(code); this.code=code; }
}
function validate(login,password) {
  if(typeof login!=='string' || login.length<3 || login.length>24 || /[^A-Za-z0-9_]/.test(login) ||
     typeof password!=='string' || password.length<12 || password.length>256 ||
     Array.from(password).length<12 || Array.from(password).length>128 ||
     /[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/u.test(password)) throw new AuthError('INPUT');
  return {login:login.toLowerCase(),password}; // Password is never trimmed or normalized.
}
async function hostHash(password,salt=randomBytes(16)) {
  return {salt:salt.toString('hex'),verifier:(await derive(password,salt,32,OPTIONS)).toString('hex')};
}
// Unknown login still pays one password verification; the dummy cannot authenticate.
const dummy={salt:randomBytes(16).toString('hex'),verifier:randomBytes(32).toString('hex')};
async function matches(password,row) {
  const valid=row && row.scheme==='scrypt-v1' && typeof row.salt==='string' && /^[a-f0-9]{32}$/.test(row.salt) &&
    typeof row.verifier==='string' && /^[a-f0-9]{64}$/.test(row.verifier);
  const target=valid?row:dummy;
  const result=await derive(password,Buffer.from(target.salt,'hex'),32,OPTIONS);
  return timingSafeEqual(result,Buffer.from(target.verifier,'hex')) && Boolean(valid);
}
module.exports={AuthError,validate,hostHash,matches};
