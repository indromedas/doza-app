'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const repo='indromedas/doza-app';
const [history,pharma,minute,pilot]=[
 {key:'history',name:'RX Pharmacy History Publisher',dir:'rx-pharmacy-history',title:'Из истории аптечки',utc:15,day:0,success:'Telegram confirmed pharmacy history publication:'},
 {key:'pharma',name:'RX PharmRadar Publisher',dir:'rx-pharmradar-reviewed',title:'Фармрадар RX',utc:17,day:3,success:'Telegram confirmed approved PharmRadar publication:'},
 {key:'minute',name:'RX Minute Publisher',dir:'rx-minute',title:'RX за минуту',utc:17,success:'Telegram confirmed illustrated publication:'},
 {key:'pilot',name:'RX History Live Review Pilot',title:'Из истории аптечки',utc:15,success:'History pilot confirmed complete publication:'}
];
const routes=[history,pharma,minute,pilot];
const scheduledDate='2026-12-06';
const completeLink='https://t.me/rx_smena/';
const telegramToken=()=>String(process.env.RX_DUTY_TOKEN||'').trim();
const report=(s)=>console.log(s);
const req=async (url,init={})=>fetch(url,{...init,signal:AbortSignal.timeout(12000)});
process.on('unhandledRejection',()=>{ process.exitCode=1; });
function paired(){
 const secret=String(process.env.RX_PRIVATE_CHAT||'').trim();
 if(secret)return secret;
 const blob=Buffer.from(fs.readFileSync(path.join(process.env.RUNNER_TEMP,'rx-alerts-state','recipient.enc'),'utf8').trim(),'base64');
 const key=crypto.createHmac('sha256',telegramToken()).update('rx-duty-monitor recipient v1').digest();
 const dec=crypto.createDecipheriv('aes-256-gcm',key,blob.subarray(0,12));dec.setAuthTag(blob.subarray(12,28));
 return Buffer.concat([dec.update(blob.subarray(28)),dec.final()]).toString('utf8').trim();
}
async function tg(method,body){
 const token=telegramToken();
 if(!/^[0-9]+:[A-Za-z0-9_-]+$/.test(token))throw Error('Alert credential unavailable');
 let output;
 try{
  const r=await req('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const j=await r.json();
  if(r.ok&&j.ok===true)output=j.result;
 }catch{}
 if(!output)throw Error('Telegram alert request not confirmed: '+method);
 return output;
}
async function identity(){
 const dest=paired();
 if(!/^[1-9][0-9]{0,15}$/.test(dest))throw Error('Private recipient unavailable');
 const me=await tg('getMe',{});
 if(me.username?.toLowerCase()!=='rxalerts_bot')throw Error('Wrong alert bot');
 const chat=await tg('getChat',{chat_id:dest});
 if(chat.type!=='private'||String(chat.id)!==dest)throw Error('Wrong alert destination');
 return dest;
}
async function gh(endpoint,raw=false,optional=false){
 if(!endpoint.startsWith('/')||endpoint.startsWith('//'))throw Error('Invalid GitHub path');
 const url='https://api.github.com/repos/'+repo+endpoint;
 const r=await req(url,{headers:{Authorization:'Bearer '+process.env.GITHUB_TOKEN,Accept:'application/vnd.github+json'}});
 if(optional&&r.status===404)return null;
 if(!r.ok)throw Error('GitHub check incomplete: HTTP '+r.status);
 return raw?r.text():r.json();
}
const dayOf=(v)=>new Date(v).toISOString().slice(0,10);
const startOf=(date,r)=>Date.parse(date+'T'+String(r.utc).padStart(2,'0')+':00:00Z');
const marker=(r,date)=>'.github/'+r.dir+'/'+date+'.json';
function expectedDate(r,date){
 if(r===pilot)return date===scheduledDate;
 const d=new Date(date+'T00:00:00Z');
 if(r===minute)return date>='2026-12-04'&&date<='2026-12-10';
 if(r===history&&date<=scheduledDate)return false;
 return d.getUTCDay()===r.day;
}
function fromLog(log){
 return log.split(/\r?\n/).map(l=>l.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\s?/,''));
}
function linkLine(lines,prefix){
 return lines.some(l=>l.startsWith(prefix+' '+completeLink)&&/^\d+$/.test(l.slice((prefix+' '+completeLink).length)));
}
function classify(r,lines,conclusion){
 if(linkLine(lines,r.success))return null;
 if(r===pilot){
  const gate=lines.lastIndexOf('RX history: exact current approval cleared for publication.');
  if(gate<0||lines.slice(gate+1).some(l=>l==='History pilot cancelled by owner. No channel publication.'))return null;
  if(linkLine(lines,'History pilot text published:'))return 'Telegram подтвердил текст, но не подтвердил обложку.';
 }
 if(linkLine(lines,'Main text published; companion image pending:'))return 'Telegram подтвердил текст, но не подтвердил обложку.';
 if(conclusion==='cancelled')return 'Запуск остановился до подтверждения доставки.';
 if(conclusion==='timed_out')return 'GitHub остановил запуск по тайм-ауту.';
 if(lines.some(l=>l==='Publication not confirmed in full. Check channel before any retry.'||l.endsWith('Publication not confirmed in full. Check channel before any retry.')))return 'Не подтверждена доставка всего поста с обложкой.';
 if(lines.some(l=>l.startsWith('Telegram request not confirmed:')||/^(Error: )?(Telegram|Publication not confirmed)/.test(l)))return 'Telegram не подтвердил доставку. До повтора проверь канал.';
 if(conclusion==='success')return 'GitHub завершил запуск, но подтверждения публикации нет.';
 return 'Запуск завершился ошибкой до подтверждения публикации.';
}
async function log(run){
 const js=(await gh('/actions/runs/'+run.id+'/attempts/1/jobs?per_page=20')).jobs||[];
 const expected=run.name===pilot.name?'history-pilot':'minute';
 const job=js.find(j=>j.name===expected)||js.find(j=>j.name!=='');
 if(!job)return [];
 return fromLog(await gh('/actions/jobs/'+job.id+'/logs',true,true)||'');
}
function candidate(r,date,reason,run){
 return {key:r.key+'-'+date,title:r.title,date,reason,runId:run?.id??null};
}
async function handleRun(run){
 if(!run||run.head_repository?.full_name!==repo||run.head_branch!=='main'||run.run_attempt!==1||!Number.isSafeInteger(run.id))return null;
 const r=routes.find(x=>x.name===run.name);
 if(!r||!run.created_at)return null;
 const date=dayOf(run.created_at);
 if(!expectedDate(r,date))return null;
 if(r===pilot){
  if(run.event!=='schedule')return null;
  const lines=await log(run);
  const reason=classify(r,lines,run.conclusion);
  return reason?candidate(r,date,reason,run):null;
 }
 if(run.event!=='push'||!/^[a-f0-9]{40}$/.test(run.head_sha||''))return null;
 const start=startOf(date,r);
 if(Date.parse(run.created_at)<start||Date.parse(run.created_at)>start+60*60000)return null;
 const c=await gh('/commits/'+run.head_sha);
 if(!c.files?.some(f=>f.filename===marker(r,date)&&f.status==='added'))return null;
 if(run.status!=='completed')return null;
 const lines=await log(run);
 const reason=classify(r,lines,run.conclusion);
 return reason?candidate(r,date,reason,run):null;
}
async function watchdog(now){
 const date=dayOf(now), found=[];
 for(const r of [history,pharma,minute]){
  if(!expectedDate(r,date))continue;
  const since=now-startOf(date,r);
  if(since<30*60000||since>180*60000)continue;
  const p=marker(r,date);
  const c=(await gh('/commits?sha=main&per_page=1&path='+encodeURIComponent(p)))[0];
  if(!c||!/^[a-f0-9]{40}$/.test(c.sha||''))continue;
  const d=await gh('/commits/'+c.sha);
  const ts=Date.parse(d.commit?.committer?.date||'');
  if(!Number.isFinite(ts)||ts<startOf(date,r)||ts>startOf(date,r)+25*60000||!d.files?.some(f=>f.filename===p&&f.status==='added'))continue;
  const runs=(await gh('/actions/runs?event=push&per_page=30&head_sha='+c.sha)).workflow_runs||[];
  const run=runs.find(x=>x.name===r.name&&x.head_branch==='main');
  if(!run)found.push(candidate(r,date,'GitHub не запустил публикацию после получения согласованного поста.'));
  else if(run.status!=='completed')found.push(candidate(r,date,'К моменту проверки GitHub ещё не подтвердил выход поста.',run));
  else {const f=await handleRun(run);if(f)found.push(f);}
 }
 return found;
}
function selftest(){
 const full=r=>r.success+' '+completeLink+'34';
 assert.equal(classify(history,fromLog('2026-12-03T05:02:03.412Z '+full(history)), 'success'),null);
 assert.ok(classify(pharma,fromLog('2026-12-03T05:02:03.412Z    console.log("'+full(pharma)+'")'), 'failure'));
 assert.ok(classify(minute,[],'timed_out').includes('тайм-ауту'));
 assert.equal(classify(pilot,[],'failure'),null);
 assert.equal(classify(pilot,['History pilot: exact owner approval observed for version 1.','History pilot: owner declined version 1.'],'failure'),null);
 const m='RX history: exact current approval cleared for publication.';
 assert.equal(classify(pilot,[m,full(pilot)],'success'),null);
 assert.equal(classify(pilot,[m,'History pilot cancelled by owner. No channel publication.'],'cancelled'),null);
 assert.ok(classify(pilot,[m,'History pilot text published: '+completeLink+'5'],'failure').includes('обложку'));
 assert.ok(classify(pilot,[m],'timed_out').includes('тайм-ауту'));
 assert.equal(expectedDate(history,'2026-12-06'),false);
 assert.equal(expectedDate(history,'2026-12-13'),true);
 assert.equal(expectedDate(minute,'2026-12-11'),false);
 assert.equal(expectedDate(pharma,'2026-12-09'),true);
 report('RX publication alert: 13 scenario checks passed.');
}
async function main(){
 selftest();
 const mode=process.argv[2];
 if(mode==='selftest')return;
 if(mode==='verify'){await identity();const proof=await gh('/actions/jobs/144252630271/logs',true);if(!proof.includes('Telegram'))throw Error('GitHub check incomplete: logs unreadable');report('RX publication alert readiness verified; no Telegram message sent.');return;}
 if(process.env.GITHUB_REPOSITORY!==repo||process.env.GITHUB_RUN_ATTEMPT!=='1')return;
 const evt=JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH,'utf8'));
 const events=mode==='inspect'?[await handleRun(evt.workflow_run)].filter(Boolean):mode==='watchdog'?await watchdog(Date.now()):[];
 const cache=process.env.RX_PUB_ALERT_STATE;
 fs.mkdirSync(cache,{recursive:true});
 for(const f of events){
  if(!/^[a-z]+-\d{4}-\d\d-\d\d$/.test(f.key))throw Error('Wrong alert identifier');
  const mark=path.join(cache,f.key);
  if(fs.existsSync(mark))continue;
  const id=await identity();
  const ln=f.runId?'\nЖурнал: https://github.com/'+repo+'/actions/runs/'+f.runId:'';
  fs.writeFileSync(mark,'attempted',{flag:'wx',mode:0o600});
  fs.appendFileSync(process.env.GITHUB_OUTPUT,'remember=true\n');
  const a=await tg('sendMessage',{chat_id:id,text:'⚠️ RX: публикация не подтверждена\n«'+f.title+'», '+f.date+'.\n'+f.reason+ln,link_preview_options:{is_disabled:true}});
  if(a.chat?.type!=='private'||String(a.chat.id)!==id||!a.message_id)throw Error('Private alert delivery unconfirmed');
  report('RX publication alert: private delivery confirmed for '+f.key+'.');
 }
}
main().catch(e=>{report(e instanceof Error&&/^(GitHub check incomplete|Telegram alert request|Wrong alert|Private recipient|Private alert|Alert credential)/.test(e.message)?e.message:'RX publication alert stopped safely; no public post was attempted.');process.exitCode=1;});
