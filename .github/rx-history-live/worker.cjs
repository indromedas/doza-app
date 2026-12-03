'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
require('node:dns').setDefaultResultOrder('ipv4first');
const day='2026-12-06', start=Date.parse(day+'T12:00:00Z'), deadline=Date.parse(day+'T15:00:00Z');
const inbox=(process.env.RX_DUTY_TOKEN||'').trim(), publisher=(process.env.RX_PUBLISHER_TOKEN||'').trim();
const statePath=path.join(process.env.RUNNER_TEMP||'/tmp','rx-history-pilot-state.json');
const lines='RX бесплатный и останется бесплатным. Проект живёт и развивается благодаря добровольным пожертвованиям.';
const B={
 calc:'https://t.me/dozacalc_bot/calc',
 tips:'https://pay.cloudtips.ru/p/cb4b7608'
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function ok(b,s){if(!b)throw Error(s)}
function paired(){
 if(process.env.RX_PRIVATE_CHAT) return process.env.RX_PRIVATE_CHAT.trim();
 const data=Buffer.from(fs.readFileSync(path.join(process.env.RUNNER_TEMP,'rx-alerts-state','recipient.enc'),'utf8').trim(),'base64');
 const key=crypto.createHmac('sha256',inbox).update('rx-duty-monitor recipient v1').digest();
 const dec=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));dec.setAuthTag(data.subarray(12,28));
 return Buffer.concat([dec.update(data.subarray(28)),dec.final()]).toString('utf8');
}
function loadDrafts(){
 const d=JSON.parse(fs.readFileSync('.github/rx-history-live/'+day+'.json','utf8'));
 ok(d.v===1 && typeof d.cipher==='string' && d.cipher.length<650000,'Invalid pilot package.');
 let pair;
 for(let i=0;i<10;i++){
  const k=crypto.createECDH('prime256v1');
  try{k.setPrivateKey(crypto.createHmac('sha256',inbox).update('RX private illustrated sample envelope key v1:'+i).digest()); pair=k;break;}catch{}
 }
 ok(pair,'Pilot key unavailable.');
 const shared=pair.computeSecret(Buffer.from(d.ep,'base64'));
 const key=crypto.hkdfSync('sha256',shared,Buffer.alloc(0),Buffer.from('RX history live review v1'),32);
 const dec=crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(d.iv,'base64'));
 dec.setAAD(Buffer.from('indromedas/doza-app RX history pilot '+day));dec.setAuthTag(Buffer.from(d.tag,'base64'));
 const p=JSON.parse(Buffer.concat([dec.update(Buffer.from(d.cipher,'base64')),dec.final()]).toString('utf8'));
 ok(p.date===day&&Array.isArray(p.drafts)&&p.drafts.length>=2&&p.drafts.length<=4,'Invalid pilot dates or count.');
 for(const x of p.drafts){
  ok(typeof x.title==='string'&&x.title.length>4&&x.title.length<110&&!/[\r\n]/.test(x.title)&&
   typeof x.body==='string'&&x.body.length>=850&&x.body.length<3450&&
   typeof x.source==='string'&&x.source.length<260&&/^https:\/\/[^\s]+$/.test(x.source)&&
   typeof x.photo==='string'&&x.photo.length<=150000&&x.photo.startsWith('/9j/'),'Invalid pilot draft or cover.');
  const img=Buffer.from(x.photo,'base64');
  ok(img.at(-2)===255&&img.at(-1)===217&&text(x).length<3850,'Invalid pilot image or text length.');
 }
 return p.drafts;
}
function text(x){return 'Из истории аптечки | '+x.title+'\n\n'+x.body+'\n\n'+lines}
function buttons(x){
 return {inline_keyboard:[
  [{text:'📚 Источник',url:x.source}],[{text:'💊 Открыть калькулятор RX',url:B.calc}],
  [{text:'💚 Поддержать проект',url:B.tips}]
 ]};
}
async function api(token,method,body={},tries=1){
 for(let i=0;i<tries;i++){
  try {
   const form=body instanceof FormData;
   const res=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',
    ...(form?{body}:{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(27000)});
   const j=await res.json();if(res.ok&&j.ok===true)return j.result;
  } catch {}
  if(i+1<tries)await delay(800*(i+1));
 }
 throw Error('Telegram request not confirmed: '+method);
}
function classify(value){
 const k=String(value??'').toLowerCase().trim().replace(/[.!]+$/,'').trim();
 return k==='публикуй'?'yes':k==='не публикуй'?'no':k==='стоп'?'stop':'';
}
function authReply(m,s,nowEnd=deadline){
 if(m?.chat?.type!=='private'||String(m.chat.id)!==s.id||String(m.from?.id)!==s.id||!m.date||m.date*1000>=nowEnd||
   m.message_id<=s.mid||m.date<s.sent) return '';
 const code=classify(m.text);
 if(code==='stop'&&!m.reply_to_message)return code;
 if(m.reply_to_message?.message_id!==s.mid||String(m.reply_to_message.from?.id)!==s.bot)return '';
 return code;
}
function modelProof(){
 const g={id:'123',mid:200,sent:1000,bot:'991'};
 const m={chat:{type:'private',id:123},from:{id:123},date:1001,message_id:202,text:'Публикуй',reply_to_message:{message_id:200,from:{id:991}}};
 ok(authReply(m,g,1002000)==='yes','Approval check failed.');
 ok(authReply({...m,text:'Не публикуй!'},g,1002000)==='no','Rejection check failed.');
 ok(authReply({...m,reply_to_message:{message_id:199,from:{id:991}}},g,1002000)==='','Obsolete reply accepted.');
 ok(authReply({...m,reply_to_message:null},g,1002000)==='','Standalone approval accepted.');
 ok(authReply({...m,from:{id:456}},g,1002000)==='','Unpaired approval accepted.');
 ok(authReply(m,g,1001000)==='','Late approval accepted.');
 ok(authReply({...m,reply_to_message:null,text:'Стоп'},g,1002000)==='stop','Stop check failed.');
}
async function cancelled(){
 let response;
 try{
  response=await fetch('https://api.github.com/repos/indromedas/doza-app/contents/.github/rx-history-live/'+day+'.stop?ref=main&tick='+Date.now(),
   {headers:{Authorization:'Bearer '+process.env.REPO_READ_TOKEN,Accept:'application/vnd.github+json','Cache-Control':'no-cache'},cache:'no-store',signal:AbortSignal.timeout(12000)});
 }catch{throw Error('Stop status could not be verified.');}
 if(response.status===404)return false;
 if(response.ok)return true;
 throw Error('Stop status could not be verified.');
}
const matching=(m,id)=>String(m.chat?.id)===String(id)&&Number.isSafeInteger(m.message_id)&&m.message_id>0;
function artwork(x,id){
 const f=new FormData();
 f.set('chat_id',String(id));
 f.set('photo',new Blob([Buffer.from(x.photo,'base64')],{type:'image/jpeg'}),'rx-cover.jpg');
 return f;
}
async function dmDraft(x,id,index){
 const media=artwork(x,id);media.set('caption','Обложка · '+x.title);
 const cover=await api(inbox,'sendPhoto',media);
 ok(matching(cover,id)&&cover.chat.type==='private'&&cover.photo?.length,'Private cover delivery unconfirmed.');
 const s=await api(inbox,'sendMessage',{chat_id:id,link_preview_options:{is_disabled:true},
  text:text(x)+'\n\nИсточник: '+x.source+'\n💊 '+B.calc+'\n💚 '+B.tips+'\n\nДо 18:00 МСК ответь на этот текст: «Публикуй» или «Не публикуй». Для отмены напиши «Стоп».',
  reply_parameters:{message_id:cover.message_id,allow_sending_without_reply:false},
  reply_markup:{force_reply:true,input_field_placeholder:'Публикуй / Не публикуй',selective:false}
 });
 ok(matching(s,id)&&s.chat.type==='private'&&s.reply_to_message?.message_id===cover.message_id,'Private full draft delivery unconfirmed.');
 console.log('History pilot: full private draft and cover delivered, version '+(index+1)+'.');
 return {mid:s.message_id,sent:s.date,index};
}
async function verifiedChannel(){
 const me=await api(publisher,'getMe',{},3);ok(me.username?.toLowerCase()==='dozacalc_onair_bot','Unexpected publisher identity.');
 const chat=await api(publisher,'getChat',{chat_id:'@rx_smena'},3);
 ok(chat.type==='channel'&&chat.username?.toLowerCase()==='rx_smena','Unexpected public destination.');
 const m=await api(publisher,'getChatMember',{chat_id:chat.id,user_id:me.id},3);
 const forbidden=['can_change_info','can_edit_messages','can_delete_messages','can_invite_users','can_restrict_members','can_promote_members','can_manage_video_chats','can_post_stories','can_edit_stories','can_delete_stories','can_manage_direct_messages','can_manage_topics','can_pin_messages','can_manage_tags'];
 ok(m.status==='administrator'&&m.can_post_messages===true&&!forbidden.some(x=>m[x]===true),'Unexpected publisher permission.');
 return chat.id;
}
async function release(x){
 if(Date.now()<deadline||Date.now()>=deadline+600000)throw Error('Not in the live publishing window.');
 if(await cancelled()){console.log('History pilot cancelled by owner. No channel publication.');return}
 console.log('RX history: exact current approval cleared for publication.');
 const target=await verifiedChannel();
 if(Date.now()>=deadline+600000)throw Error('Not in the live publishing window.');
 const m=await api(publisher,'sendMessage',{chat_id:target,text:text(x),reply_markup:buttons(x),link_preview_options:{is_disabled:true}});
 ok(matching(m,target),'Public text delivery unconfirmed.');
 console.log('History pilot text published: https://t.me/rx_smena/'+m.message_id);
 const f=artwork(x,target);f.set('reply_parameters',JSON.stringify({message_id:m.message_id,allow_sending_without_reply:false}));
 const i=await api(publisher,'sendPhoto',f);
 ok(matching(i,target)&&i.photo?.length&&i.reply_to_message?.message_id===m.message_id,'Public cover delivery unconfirmed.');
 console.log('History pilot confirmed complete publication: https://t.me/rx_smena/'+m.message_id);
}
async function main(){
 modelProof();
 const phase=process.argv[2];
 ok(/^[0-9]+:[A-Za-z0-9_-]+$/.test(inbox)&&/^[0-9]+:[A-Za-z0-9_-]+$/.test(publisher),'Required Telegram credential unavailable.');
 if(phase==='verify'){
  const draft=loadDrafts();const id=paired();
  const me=await api(inbox,'getMe',{},3);
  ok(/^[1-9][0-9]{0,15}$/.test(id)&&me.username?.toLowerCase()==='rxalerts_bot','Unexpected private bot or recipient.');
  await verifiedChannel();
  ok(!(await cancelled()),'Stop marker already exists; preflight will not activate.');
  console.log('History pilot preflight passed: '+draft.length+' encrypted drafts, private routing, publisher rights, approval tests. No messages sent.');
  return;
 }
 if(process.env.GITHUB_EVENT_NAME!=='schedule'||process.env.GITHUB_RUN_ATTEMPT!=='1')return;
 if(phase==='deliver'){
  if(Date.now()<start-1200000||Date.now()>start+1200000){console.log('Not the one approved pilot window. No message sent.');return;}
  const list=loadDrafts();
  const id=paired();
  const me=await api(inbox,'getMe',{},3);
  ok(/^[1-9][0-9]{0,15}$/.test(id)&&me.username?.toLowerCase()==='rxalerts_bot','Unexpected private bot or recipient.');
  if(Date.now()<start)await delay(start-Date.now());
  if(await cancelled()){console.log('History pilot cancelled by owner. No message sent.');return;}
  const item=await dmDraft(list[0],id,0);
  fs.writeFileSync(statePath,JSON.stringify({id,bot:String(me.id),...item}),{mode:0o600});
  return;
 }
 if(phase!=='review'||!fs.existsSync(statePath))return;
 const list=loadDrafts();
 let s=JSON.parse(fs.readFileSync(statePath,'utf8'));
 let consent=false,stop=false,last=0,next=0, warned=false;
 async function collect(final=false){
  const updates=await api(inbox,'getUpdates',{...(next?{offset:next}:{}),timeout:final?0:16,limit:100,allowed_updates:['message']},final?3:1);
  for(const u of updates){
   if(!Number.isSafeInteger(u.update_id))continue;
   next=Math.max(next,u.update_id+1);
   const m=u.message;
   if(!m||m.message_id<=last)continue;
   const decision=authReply(m,s);
   if(!decision){
    if(!final&&!warned&&m.chat?.type==='private'&&String(m.chat.id)===s.id&&String(m.from?.id)===s.id&&m.message_id>s.mid&&!m.reply_to_message&&classify(m.text)==='yes'){
     warned=true;
     try {await api(inbox,'sendMessage',{chat_id:s.id,text:'Чтобы я не перепутала версии, ответь «Публикуй» прямо на сообщение с текстом черновика.'});}catch{}
    }
    continue;
   }
   last=m.message_id;
   if(decision==='stop'){stop=true;consent=false;return updates.length;}
   if(decision==='no'){
    consent=false;
    console.log('History pilot: owner declined version '+(s.index+1)+'.');
    if(!final&&Date.now()<deadline-30000&&s.index+1<list.length){
     s={id:s.id,bot:s.bot,...await dmDraft(list[s.index+1],s.id,s.index+1)};
     warned=false;
    }else{stop=true;return updates.length;}
   }else{
    if(!consent&&!final){
     try {await api(inbox,'sendMessage',{chat_id:s.id,text:'Приняла «Публикуй» для этой версии. Выпуск запланирован на 18:00 МСК. До этого времени можно отменить ответом «Стоп».'});}catch{}
    }
    consent=true;
    console.log('History pilot: exact owner approval observed for version '+(s.index+1)+'.');
   }
  }
  return updates.length;
 }
 while(Date.now()<deadline&&!stop){
  try{await collect();}catch(e){
   if(!String(e.message).startsWith('Telegram request not confirmed: getUpdates'))throw e;
   await delay(2500);
  }
  if(Date.now()<deadline&&!stop)await delay(1700);
 }
 if(stop){console.log('History pilot stopped or no replacement remained. No channel publication.');return;}
 let exhausted=false;
 for(let n=0;n<6;n++){if(await collect(true)<100){exhausted=true;break;}}
 ok(exhausted,'Approval queue could not be fully checked.');
 if(stop||!consent){console.log('History pilot: no valid final approval. No channel publication.');return;}
 await release(list[s.index]);
}
if(process.argv[2]==='selftest'){modelProof();console.log('Six approval/isolation cases and stop passed.');}
else main().catch(e=>{
 const s=String(e.message||'');
 console.error(/^(Invalid pilot|Pilot key|Approval |Rejection |Obsolete |Standalone |Unpaired |Late |Stop |Required |Unexpected |Private |Public |Telegram request |Not in |Approval queue)/.test(s)?s:'History pilot stopped safely; check confirmed messages before retrying.');
 process.exitCode=1;
});
