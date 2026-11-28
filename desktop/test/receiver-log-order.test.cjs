'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const core=require('../../workbench/core.js');

const app=fs.readFileSync(path.resolve(__dirname,'../../workbench/app.js'),'utf8');
const start=app.indexOf('  function stopWatchPolling() {');
const end=app.indexOf('  function startWatchPolling()',start);
assert.ok(start>0&&end>start,'exercise actual queued serial writer and LOG polling code');

function setup(){
  let releaseQueue,clock=1000,nextTimer=1;
  const written=[],timers=new Map(),statuses=[];
  const port={writable:{getWriter(){return {
    write:async bytes=>written.push(new TextDecoder().decode(bytes)),
    releaseLock(){}
  };}}};
  const receiver={port,parser:core.newWatchLogParser(),pending:null,session:7,pollTimer:null};
  const context={
    devices:{receiver},receiverMirror:false,receiverNative:false,
    receiverWrites:new Promise(resolve=>{releaseQueue=resolve;}),
    TextEncoder,Date:class Clock extends Date {static now(){return clock;}},
    setTimeout:(callback,ms)=>{const id=nextTimer++;timers.set(id,{callback,ms});return id;},
    clearTimeout:id=>timers.delete(id),clearInterval:id=>timers.delete(id),
    trials:[],epoch:0,append(){},autoStatus:message=>statuses.push(message)
  };
  vm.runInNewContext(app.slice(start,end)+
    '\nthis.requestWatchSnapshot=requestWatchSnapshot;'+
    '\nthis.sendReceiver=sendReceiver;'+
    '\nthis.stopWatchPolling=stopWatchPolling;',context);
  return {context,receiver,port,written,timers,statuses,
    release:()=>releaseQueue(),
    setClock:value=>{clock=value;}};
}
const flush=async()=>{for(let i=0;i<16;i++)await Promise.resolve();};

test('older receiver CSV cannot be attributed to a LOG request queued behind USB writes',async()=>{
  const h=setup(),ctx=h.context;
  const pending=ctx.requestWatchSnapshot();
  assert.ok(h.receiver.pending,'reserve one LOG poll while the writer is queued');
  assert.equal(h.receiver.parser.waiting(),false,'parser must not arm before USB write');
  assert.equal(h.written.length,0);
  // A delayed previous response arrives while this request still waits in the
  // serial queue. It must NOT become a fresh exact-MAC observation.
  h.receiver.parser.read('[log] 1 rows, newest first',1200);
  h.receiver.parser.read('row,type,mac,rssi,hits,state,when',1201);
  assert.equal(h.receiver.parser.read(
    '0,DRONE,04:a8:5a:12:34:56,-48,1,here,+0:11',1202),null);
  h.setClock(2200);
  h.release();await flush();
  assert.deepEqual(h.written,['LOG\n']);
  assert.equal(h.receiver.parser.waiting(),true);
  assert.equal([...h.timers.values()].filter(t=>t.ms===3800).length,1);
  h.receiver.parser.read('[log] 1 rows, newest first',2250);
  h.receiver.parser.read('row,type,mac,rssi,hits,state,when',2251);
  const fresh=h.receiver.parser.read(
    '0,DRONE,AA:BB:CC:DD:EE:FF,-60,1,here,+0:02',2252);
  assert.ok(fresh,'actual response after write must parse');
  assert.equal(fresh.requestedAt,2200,'evidence timestamp must reflect actual USB writer');
  h.receiver.pending.resolve(fresh);h.receiver.pending=null;
  assert.equal((await pending).rows[0].mac,'AA:BB:CC:DD:EE:FF');
});

test('cancelled LOG cannot be written after native/pixel UI takes the receiver port',async()=>{
  const h=setup();
  const pending=h.context.requestWatchSnapshot();
  h.context.stopWatchPolling();
  h.context.receiverNative=true;
  h.release();await flush();
  assert.equal(await pending,null);
  assert.equal(h.written.length,0,'cancelled LOG must never reach an active UI stream');
  assert.equal(h.receiver.parser.waiting(),false);
  assert.equal(h.timers.size,0,'cancelled request cannot install a stale timer');
});

test('reconnected USB port invalidates a queued LOG poll from the old session',async()=>{
  const h=setup();
  const pending=h.context.requestWatchSnapshot();
  h.receiver.port={writable:{getWriter(){throw Error('old writer reused');}}};
  h.receiver.session++;
  h.release();await flush();
  assert.equal(await pending,null);
  assert.deepEqual(h.written,[]);
  assert.equal(h.receiver.pending,null);
  assert.equal(h.receiver.parser.waiting(),false);
});

test('LOG writer queue timeout cancels an unsent poll without accepting stale CSV',async()=>{
  const h=setup();
  const pending=h.context.requestWatchSnapshot();
  assert.equal(h.receiver.parser.waiting(),false);
  h.receiver.pollTimer=44; // imitate active 1.5s automatic polling
  const [id,watchdog]=[...h.timers].find(([,task])=>task.ms===3800);
  assert.ok(watchdog,'USB writer must have an independent bounded queue watchdog');
  h.timers.delete(id);watchdog.callback();
  assert.equal(h.receiver.pending,null,'timed-out LOG reservation must be cleared');
  assert.equal(h.receiver.pollTimer,null,'timed-out queue must pause automatic polling');
  assert.equal(h.receiver.parser.waiting(),false);
  // Must resolve BEFORE releasing the blocked writer; otherwise the queue
  // watchdog cannot recover the application from a permanently stalled USB port.
  assert.equal(await pending,null,'queue timeout must settle callers independently');
  h.release();await flush();
  assert.deepEqual(h.written,[],'timeout must cancel any stale queued LOG write');
  assert.ok(h.statuses.some(s=>s.includes('LOG USB write queue timed out')));
});
