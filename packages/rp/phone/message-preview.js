'use strict';
// Closed ordinary test profile: read existing own conversations only. No
// identity issuance, schema preparation, sending, marking seen or public lookup.
const reader=require('./read-preview-profile');
const {listConversations,listHistory}=require('./messages');
const kinds=new Set(['messages','olderThreads','thread','dialogueRefresh','olderMessages']);
const error=()=>({frame:{kind:'messagesError',seq:1},view:null});
function options(env,config){const p=reader.options(env,config);return p?.messages?p:null;}
const text=m=>({direction:m.direction,text:m.text,timestamp:m.timestamp});
async function read(db,scope,prior,kind,index,at,current,wait){
 if(!current())return error();
 const fresh=prior&&at>=prior.at&&at-prior.at<wait;
 if(kind==='messages'||kind==='olderThreads'){
  if(kind==='olderThreads'&&(!fresh||prior.kind!=='threads'||prior.cursor===null))return error();
  const r=await listConversations(db,scope,kind==='messages'?null:prior.cursor);
  if(!current()||!r)return error();
  // Keys and cursors stay in server memory. Unread is explicitly unknown;
  // opening a preview must not manufacture evidence of presentation.
  return {frame:{kind:'threads',seq:1,remainingMs:wait,hasOlder:r.nextCursor!==null,threads:r.conversations.map(x=>({...text(x.message),nickname:x.nickname,unread:null}))},
   view:{kind:'threads',at,cursor:r.nextCursor,peers:r.conversations.map(x=>({phoneId:x.phoneId,nickname:x.nickname}))}};
 }
 if(!fresh)return error();
 const peer=kind==='thread'&&prior.kind==='threads'?prior.peers[index]:prior.kind==='dialogue'&&['dialogueRefresh','olderMessages'].includes(kind)?prior.peer:null;
 if(!peer||kind==='olderMessages'&&prior.cursor===null)return error();
 const r=await listHistory(db,scope,peer.phoneId,kind==='olderMessages'?prior.cursor:null);
 if(!current()||!r)return error();
 return {frame:{kind:'dialogue',seq:1,nickname:peer.nickname,messages:r.messages.map(text),hasOlder:r.nextCursor!==null,refreshEnabled:true,remainingMs:wait},view:{kind:'dialogue',at,peer,cursor:r.nextCursor}};
}
module.exports={options,kinds,read};
