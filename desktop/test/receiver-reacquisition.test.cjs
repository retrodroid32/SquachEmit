'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const core=require('../../workbench/core.js');

const source=fs.readFileSync(path.resolve(__dirname,'../../workbench/app.js'),'utf8');
const start=source.indexOf('  function logEvidenceSummary(t) {');
const end=source.indexOf('  function onWatchLine(line) {',start);
assert.ok(start>=0&&end>start,'exercise real Workbench LOG correlation and scoring code');

const MAC='02:B0:CB:D8:04:9F';
function snapshot(hits,state,requestedAt){
  return {requestedAt,finishedAt:requestedAt+1,
    rows:[{type:'AXON',mac:MAC,rssi:-14,hits,state,when:'19:55'}]};
}
function setup(hasBaseline=true){
  const trial={id:'WIFI-AXON-AB4',run_id:'r14-52-reacquisition',
    receiver:'FREENOVE-S3-3.5',receiver_sha:'a'.repeat(40),emitter_sha:'b'.repeat(40),
    emission:'ok',window:'',observed:'',notes:'',
    _epoch:3,_receiverSession:7,_startedAt:1000,_endedAt:1200,_mac:MAC,
    _baseline:hasBaseline?{finishedAt:990,rows:snapshot(2,'gone',900).rows}:null};
  const evidence=[],statuses=[];
  const context={
    trials:[trial],epoch:3,catalog:{'WIFI-AXON-AB4':{expected:'AXON'}},
    devices:{receiver:{session:7,lastSnapshot:null,pending:null},
      emitter:{port:null}},
    ui:{},core,Date,
    desktopEvent(){},autoStatus(message){statuses.push(message);},
    matchedLog(message){evidence.push(message);},
    notice(){},redrawTrials(){},selectTrial(){},sendEmitter(){return Promise.resolve(true);}
  };
  vm.runInNewContext(source.slice(start,end)+
    '\nthis.runSnapshot=onWatchSnapshot;this.finishAutoMatch=finishAutoMatch;',context);
  return {trial,context,evidence,statuses};
}

test('replayed Freenove AXON LOG: stale gone hits=2 then fresh here hits=3 upgrades UNVERIFIED to TP',()=>{
  const {trial,context,evidence}=setup(true);
  context.runSnapshot(snapshot(2,'gone',1100));
  assert.ok(trial._autoCandidate,'unchanged previous MAC is provisional only');
  assert.equal(trial.window,'');
  assert.equal(core.status(trial,context.catalog),'UNTESTED');
  assert.match(evidence.at(-1),/UNVERIFIED/);
  context.runSnapshot(snapshot(3,'here',1120));
  assert.ok(trial._autoHit,'a new hit-count increment is a verified reacquisition');
  assert.equal(trial._autoCandidate,null,'provisional flag must no longer block scoring');
  assert.equal(trial.window,'complete');
  assert.equal(trial.observed,'AXON');
  assert.equal(core.status(trial,context.catalog),'TP');
  assert.match(evidence.at(-1),/TP/);
});

test('a missing pre-RUN LOG baseline never scores a repeated AXON MAC',()=>{
  const {trial,context}=setup(false);
  context.runSnapshot(snapshot(2,'gone',1100));
  context.runSnapshot(snapshot(3,'here',1120));
  assert.ok(trial._autoCandidate,'missing baseline stays provisional');
  assert.equal(trial._autoHit,undefined);
  assert.equal(trial.window,'');
  assert.equal(core.status(trial,context.catalog),'UNTESTED');
});

test('unchanged historical hit count is not promoted and no late window is counted',()=>{
  const {trial,context}=setup(true);
  context.runSnapshot(snapshot(2,'gone',1100));
  context.runSnapshot(snapshot(2,'here',1120));
  assert.equal(trial._autoHit,undefined);
  assert.equal(core.status(trial,context.catalog),'UNTESTED');
  context.runSnapshot(snapshot(4,'here',6201)); // END 1200 + 5000 cutoff
  assert.equal(trial._autoHit,undefined,'outside allowed post-END evidence window');
  assert.equal(core.status(trial,context.catalog),'UNTESTED');
});

test('verified reacquisition before END is scored when a successful END later arrives',()=>{
  const {trial,context}=setup(true);
  trial.emission='pending';trial._endedAt=null;
  context.runSnapshot(snapshot(2,'gone',1100));
  context.runSnapshot(snapshot(4,'here',1130));
  assert.ok(trial._autoHit,'the active trial can verify reacquisition before END');
  assert.equal(trial.window,'','TRUTH END is still required');
  trial.emission='ok';trial._endedAt=1200;
  assert.equal(context.finishAutoMatch(trial),true);
  assert.equal(core.status(trial,context.catalog),'TP');
});
