'use strict';
const {isScope,isPhoneId}=require('./identity');
// Exact own saved relation or existing real conversation only. Never a player
// directory or proof from a native player ID; no native acquisition yet.
async function readRelatedTarget(c,p,peer,source){
  if(!isScope(p)||!isPhoneId(peer)||!['contact','thread'].includes(source))return null;
  const relation=source==='contact'?'EXISTS(SELECT 1 FROM regal_phone_contacts ct WHERE ct.book_phone_id=own.phone_id AND ct.target_phone_id=target.phone_id)':
    'EXISTS(SELECT 1 FROM regal_phone_message_threads th JOIN regal_phone_messages m ON m.id=th.last_message_id AND ((m.sender_phone_id=th.own_phone_id AND m.recipient_phone_id=th.peer_phone_id) OR (m.sender_phone_id=th.peer_phone_id AND m.recipient_phone_id=th.own_phone_id)) WHERE th.own_phone_id=own.phone_id AND th.peer_phone_id=target.phone_id)';
  return (await c.query('SELECT target.phone_id AS "phoneId",ch.first_name||\' \'||ch.last_name AS nickname FROM regal_characters caller '+
    'JOIN regal_phone_identities own ON own.character_id=caller.id JOIN regal_phone_identities target ON target.phone_id=$3 '+
    'JOIN regal_characters ch ON ch.id=target.character_id WHERE caller.owner_id=$1 AND caller.id=$2 AND own.phone_id<>target.phone_id AND '+relation,
    [p.owner,p.characterId,peer])).rows[0]||null;
}
module.exports={readRelatedTarget};
