'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const src=fs.readFileSync(path.resolve(__dirname,'../../workbench/app.js'),'utf8');

function harness(){
  const begin=src.indexOf('function desktopSend(role,cmd){');
  const end=src.indexOf('    window.SQEWorkbenchDesktop=Object.freeze(',begin);
  const pauseBegin=src.indexOf('async function pauseReceiverMirrorForDetection(){');
  const pauseEnd=src.indexOf('\n  function readBatchCheckpoint()',pauseBegin);
  assert.ok(begin>0&&end>begin&&pauseBegin>0&&pauseEnd>pauseBegin);
  const writes=[],events=[],statuses=[];
  const env={
    Promise,receiverMirror:false,receiverNative:false,
    batch:{active:false},preparingBatch:false,startingRun:false,
    awaitingBegin:false,transmitting:false,
    devices:{receiver:{port:{}}},
    sendReceiver:async command=>{writes.push(command);return env.writeOk!==false;},
    sendEmitter:async()=>true,
    stopWatchPolling:()=>{env.pollsStopped=(env.pollsStopped||0)+1;},
    startWatchPolling:()=>{env.pollsStarted=(env.pollsStarted||0)+1;},
    requestWatchSnapshot:async()=>({rows:[]}),
    desktopEvent:(type,detail)=>events.push([type,detail]),
    autoStatus:message=>statuses.push(message)
  };
  vm.createContext(env);
  vm.runInContext(src.slice(begin,end)+
    src.slice(pauseBegin,pauseEnd)+
    '\nthis.desktopSend=desktopSend;this.pauseReceiverMirrorForDetection=pauseReceiverMirrorForDetection;',env);
  return {env,writes,events,statuses};
}

test('receiver native v2 USB commands are actually emitted and LOG stays independent',async()=>{
  const {env,writes}=harness();
  assert.equal(await env.desktopSend('receiver','UI HELLO'),true);
  assert.equal(await env.desktopSend('receiver','UI ON'),true);
  assert.equal(env.receiverNative,true);
  assert.equal(env.pollsStopped,1);
  assert.equal(await env.desktopSend('receiver','UI COUNTS'),true);
  assert.equal(await env.desktopSend('receiver','UI LIST 0 6'),true);
  assert.equal(await env.desktopSend('receiver','UI GET'),true);
  assert.equal(await env.desktopSend('receiver','LOG'),false);
  assert.ok(!writes.includes('LOG'));
  assert.deepEqual(writes.slice(0,5),
    ['UI HELLO','UI ON','UI COUNTS','UI LIST 0 6','UI GET']);
  assert.equal(await env.desktopSend('receiver','UI OFF'),true);
  assert.equal(env.receiverNative,false);
  assert.equal(env.pollsStarted,1);
  assert.equal(await env.desktopSend('receiver','LOG'),true);
});

test('SEQBASE FRAME is delivered, legacy FRAME remains valid and invalid requests fail closed',async()=>{
  const {env,writes}=harness();
  assert.equal(await env.desktopSend('receiver','MIRROR ON'),true);
  assert.equal(await env.desktopSend('receiver','MIRROR FRAME'),true);
  assert.equal(await env.desktopSend('receiver','MIRROR FRAME 42'),true);
  assert.equal(await env.desktopSend('receiver','UI ON'),false);
  for(const unsafe of ['MIRROR FRAME 65536','MIRROR FRAME 0',
    'UI LIST 256 6','UI LIST 0 9','UI LIST -1 6','UI COUNTS extra'])
    assert.equal(await env.desktopSend('receiver',unsafe),false,unsafe);
  assert.equal(await env.desktopSend('receiver','MIRROR OFF'),true);
  assert.deepEqual(writes,
    ['MIRROR ON','MIRROR FRAME','MIRROR FRAME 42','MIRROR OFF']);
});

test('active RF batch rejects native streaming while permitting explicit shutdown',async()=>{
  const {env,writes}=harness();
  env.batch.active=true;
  for(const command of ['UI HELLO','UI ON','UI GET','UI COUNTS',
    'UI LIST 0 6','MIRROR FRAME 5','MIRROR ON'])
    assert.equal(await env.desktopSend('receiver',command),false,command);
  assert.equal(await env.desktopSend('receiver','UI OFF'),true);
  assert.deepEqual(writes,['UI OFF']);
});

test('RF receiver preflight stops v2 native session and resumes independent LOG polling',async()=>{
  const {env,writes,events}=harness();
  assert.equal(await env.desktopSend('receiver','UI ON'),true);
  assert.equal(await env.pauseReceiverMirrorForDetection(),true);
  assert.equal(env.receiverNative,false);
  assert.equal(writes.at(-1),'UI OFF');
  assert.equal(env.pollsStarted,1);
  assert.equal(events.at(-1)[0],'mirror-paused');
  assert.equal(await env.pauseReceiverMirrorForDetection(),true);
  assert.equal(writes.filter(c=>c==='UI OFF').length,1);
});

test('RF receiver preflight still stops authentic LCD mirror',async()=>{
  const {env,writes}=harness();
  assert.equal(await env.desktopSend('receiver','MIRROR ON'),true);
  assert.equal(await env.pauseReceiverMirrorForDetection(),true);
  assert.equal(env.receiverMirror,false);
  assert.equal(writes.at(-1),'MIRROR OFF');
  assert.equal(env.pollsStarted,1);
});

test('failed UI OFF or MIRROR OFF cannot silently restart LOG collection',async()=>{
  const {env}=harness();
  assert.equal(await env.desktopSend('receiver','UI ON'),true);
  env.writeOk=false;
  assert.equal(await env.desktopSend('receiver','UI OFF'),false);
  assert.equal(env.receiverNative,true);
  assert.equal(env.pollsStarted||0,0);
  env.writeOk=true;
  assert.equal(await env.desktopSend('receiver','UI OFF'),true);
  assert.equal(env.receiverNative,false);
  assert.equal(await env.desktopSend('receiver','MIRROR ON'),true);
  env.writeOk=false;
  assert.equal(await env.desktopSend('receiver','MIRROR OFF'),false);
  assert.equal(env.receiverMirror,true);
  assert.equal(env.pollsStarted,1);
});
