/* Browser-free workbench behavior tests: no simulated receiver hits. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const core=require('../workbench/core.js');
const catalog={
  'BLE-FLOCK-MFG':{id:'BLE-FLOCK-MFG',expected:'FLOCK'},
  'BLE-NEG-DRONE-UUID':{id:'BLE-NEG-DRONE-UUID',expected:'NONE'},
  'OUI-DJI-04A85A':{id:'OUI-DJI-04A85A',expected:'DRONE'}
};
// Every one of the LAB R14.39 firmware's 369 reviewed signal IDs must have a descriptive
// device-first label, including vendor-OUI and negative-control fixtures.
const allCases=JSON.parse(fs.readFileSync('workbench/catalog-369.json','utf8'));
assert.equal(allCases.length,369);
const names=new Map();
for(const c of allCases){
  const name=core.signalName(c);
  assert.ok(name.includes(' — '),'missing device-first label: '+c.id);
  assert.ok(!name.startsWith('Unknown signal'),'anonymous signal: '+c.id);
  assert.ok(!name.includes('undefined'),'incomplete device label: '+c.id);
  assert.ok(!names.has(c.id),'duplicate fixture ID: '+c.id);
  names.set(c.id,name);
}
assert.match(names.get('BLE-HACKER-NAME'),/^Flipper Zero — advertised BLE name$/);
assert.match(names.get('BLE-HACKER-UUID'),/^Flipper Zero — service UUID 0x3081$/);
assert.match(names.get('BLE-META-LUXOTTICA'),/^Luxottica \/ Ray-Ban —/);
assert.match(names.get('OUI-AUTEL-18D7936'),/^Autel Intelligent/);
assert.match(names.get('BLE-NEG-FLIP-MFG'),/^Flipper Zero —/);
assert.throws(()=>core.signalName({id:'BLE-UNKNOWN-NEW',description:'x'}),/No device name/);
// Manual scenario browsing must sort by visible device name (not case ID),
 // and search by human-readable name, exact ID, description and receiver label.
const alphabetic=core.searchCases(allCases,'');
assert.equal(alphabetic.length,369,'alphabetical browsing must retain all RF cases');
for(let i=1;i<alphabetic.length;i++){
  const left=core.signalName(alphabetic[i-1]),right=core.signalName(alphabetic[i]);
  assert.ok(left.localeCompare(right)<=0,'out-of-order scenario: '+left+' / '+right);
}
assert.ok(core.searchCases(allCases,'flock supplier').some(c=>c.id==='BLE-FLOCK-MFG'),
  'search must find the human-facing device name/description');
assert.ok(core.searchCases(allCases,'wifi axon').some(c=>c.id==='WIFI-AXON-AB4'),
  'space-separated search terms may match across carrier and device name');
assert.deepEqual(core.searchCases(allCases,'WIFI-AXON-AB4').map(c=>c.id),['WIFI-AXON-AB4'],
  'search must find exact scenario IDs');
assert.ok(core.searchCases(allCases,'negative OpenDroneID').some(c=>c.id==='BLE-NEG-DRONE-UUID'),
  'search must find negative-control descriptions');
assert.ok(core.searchCases(allCases,'SKIMMER').length>0,
  'search must match expected receiver category');
assert.equal(core.searchCases(allCases,'no-such-squachemit-case').length,0,
  'unknown query must not fabricate a matching scenario');
assert.equal(allCases.length,369,'search must not mutate source catalog');
const forkProfile=JSON.parse(fs.readFileSync('workbench/fork_expectations.json','utf8'));
const upstreamCases=core.receiverCatalog(allCases,'upstream',forkProfile);
const forkCases=core.receiverCatalog(allCases,'fork',forkProfile);
assert.equal(upstreamCases.length,369);
assert.equal(forkCases.length,369);
assert.equal(Object.keys(forkProfile.overrides).length,19);
const upstreamById=Object.fromEntries(upstreamCases.map(x=>[x.id,x]));
const forkById=Object.fromEntries(forkCases.map(x=>[x.id,x]));
for(const [id,want] of Object.entries(forkProfile.overrides)){
  assert.equal(forkById[id].expected,want,'fork receiver expectation '+id);
  assert.equal(upstreamById[id].expected,'NONE','upstream untouched '+id);
}
assert.equal(forkById['FORK-BLE-SKIM-BT04'].expected,'SKIMMER');
assert.equal(upstreamById['FORK-BLE-SKIM-BT04'].expected,'NONE');
assert.equal(forkById['OUI-INSPFLIGHT-34B5F32'].expected,'DRONE');
assert.equal(upstreamById['OUI-INSPFLIGHT-34B5F32'].expected,'NONE');
assert.equal(allCases.find(x=>x.id==='FORK-BLE-SKIM-BT04').expected,'NONE',
  'profiles must not mutate raw signal data');
assert.throws(()=>core.receiverCatalog(allCases,'fork',{overrides:{'NOT-A-CASE':'DRONE'}}),/Unknown/);
const receiverTrial={id:'FORK-BLE-SKIM-BT04',emission:'ok',window:'complete',
  observed:'SKIMMER',receiver_sha:'a'.repeat(40),emitter_sha:'b'.repeat(40)};
assert.equal(core.status(receiverTrial,forkById),'TP');
assert.equal(core.status(receiverTrial,upstreamById),'FP');
const fullPlan=core.batchPlan(allCases,'all');
assert.equal(fullPlan.length,369);
assert.equal(core.batchPlan(allCases,'BLE').length,116);
assert.equal(core.batchPlan(allCases,'WIFI').length,253);
assert.equal(new Set(fullPlan.map(x=>x.id)).size,369);
assert.deepEqual(fullPlan.map(x=>x.id),core.batchPlan(allCases,'all').map(x=>x.id));
assert.throws(()=>core.batchPlan(allCases,'unknown'),/scope/);
const retestRows=[
  {id:fullPlan[0].id,emission:'ok',window:'complete',observed:'DRONE'},
  {id:fullPlan[1].id,emission:'ok',window:'',observed:'DRONE'},
  {id:fullPlan[2].id,emission:'ok',window:'',observed:''},
  {id:fullPlan[3].id,emission:'pending',window:'',observed:''}
];
const needsReceiver=core.receiverRetestPlan(allCases,retestRows);
assert.equal(needsReceiver.length,368);
const sameHardware={receiver:'FREENOVE-S3-3.5',receiverSha:'a'.repeat(40),emitterSha:'b'.repeat(40)};
const mixed=[
  {id:fullPlan[0].id,emission:'ok',window:'complete',observed:'DRONE',
   receiver:'CYD-2.8',receiver_sha:'a'.repeat(40),emitter_sha:'b'.repeat(40)},
  {id:fullPlan[1].id,emission:'ok',window:'complete',observed:'DRONE',
   receiver:'FREENOVE-S3-3.5',receiver_sha:'a'.repeat(40),emitter_sha:'b'.repeat(40)},
  {id:fullPlan[2].id,emission:'ok',window:'complete',observed:'DRONE',
   receiver:'FREENOVE-S3-3.5',receiver_sha:'f'.repeat(40),emitter_sha:'b'.repeat(40)}
];
const exactReceiver=core.receiverRetestPlan(allCases,mixed,sameHardware);
assert.equal(exactReceiver.length,368);
assert.ok(exactReceiver.some(c=>c.id===fullPlan[0].id),
  'another receiver must not suppress the Freenove retest');
assert.ok(!exactReceiver.some(c=>c.id===fullPlan[1].id));
assert.ok(exactReceiver.some(c=>c.id===fullPlan[2].id),
  'another firmware SHA must not suppress the Freenove retest');

assert.ok(!needsReceiver.some(c=>c.id===fullPlan[0].id));
assert.ok(needsReceiver.some(c=>c.id===fullPlan[1].id));
assert.ok(needsReceiver.some(c=>c.id===fullPlan[2].id));
assert.ok(needsReceiver.some(c=>c.id===fullPlan[3].id));
const stableCases=JSON.parse(fs.readFileSync('tests/cases.json','utf8'));
const fwProfile=JSON.parse(fs.readFileSync('tools/active_firmware_profile.json','utf8'));
assert.equal(stableCases.length,fwProfile.scenario_count,'firmware manifest matches the active profile');
// v1.2.0 carries the full Workbench catalog, including the 7 fork cases.
assert.equal(stableCases.length,allCases.length,'firmware and Workbench catalogs are the same size');
const labIds=new Set(allCases.map(c=>c.id));
assert.ok(stableCases.every(c=>labIds.has(c.id)),'public Workbench includes all stable firmware IDs');
assert.equal(core.catalogHash([{id:'AA'}]),'FD815B47');

const alreadyTransmitted=[
  {id:fullPlan[0].id,emission:'ok'},
  {id:fullPlan[1].id,emission:'pending'},
  {id:fullPlan[2].id,emission:'failed'}
];
const outstanding=core.remainingEmitterPlan(allCases,alreadyTransmitted);
assert.equal(outstanding.length,368);
assert.ok(!outstanding.some(x=>x.id===fullPlan[0].id));
assert.ok(outstanding.some(x=>x.id===fullPlan[1].id));
assert.ok(outstanding.some(x=>x.id===fullPlan[2].id));
const completed300=fullPlan.slice(0,300).map(x=>({id:x.id,emission:'ok'}));
assert.equal(core.remainingEmitterPlan(allCases,completed300).length,69,
  '300 successful transmissions must leave 69 to test, not 68');
assert.throws(()=>core.remainingEmitterPlan(allCases,{}),/Invalid trial ledger/);
const sha='a'.repeat(40);
const sample={event:'BEGIN',id:'BLE-FLOCK-MFG',expected:'FLOCK',
  seq:42,ms:1200,carrier:'BLE',mac:'C2:00:01:02:03:04',status:'ok'};
const input='TRUTH,'+JSON.stringify(sample);
assert.deepEqual(core.parseTruth(input),sample);
assert.equal(core.parseTruth('TEST,OUI_ONLY,OUI-DJI-04A85A,04:A8:5A:01:02:03,NO_REMOTE_ID'),null);
assert.equal(core.parseTruth('TRUTH,{not JSON'),null);
assert.equal(core.parseTruth('TRUTH,'+JSON.stringify({...sample,id:'<script>'})),null);
assert.equal(core.parseTruth('TRUTH,'+JSON.stringify({...sample,seq:-1})),null);
const trial=core.makeTrial(sample,{
  runId:'s1',receiver:'CYD-3.2',receiverSha:sha,emitterSha:sha
},catalog);
assert.equal(trial.emission,'pending');
assert.equal(trial.window,'');
assert.equal(core.status(trial,catalog),'UNTESTED');
assert.equal(core.applyEnd(trial,{...sample,event:'END',status:'ok',ms:1250}),true);
assert.equal(trial.emission,'ok');
assert.equal(core.status(trial,catalog),'UNTESTED',
 'emitter BEGIN/END without receiver observation must never score');
trial.window='complete';trial.observed='FLOCK';trial.latency_ms='600';
assert.equal(core.status(trial,catalog),'TP');
assert.equal(core.applyEnd(trial,{...sample,event:'END',id:'OUI-DJI-04A85A'}),false);
const wrong={...trial,observed:'DRONE',latency_ms:''};
const fn={...trial,observed:'NONE',latency_ms:'',notes:goodNegativeEvidence()};
function goodNegativeEvidence(){return 'SCAN-VERIFIED: complete uninterrupted receiver scanning verified independently';}
const goodNone={...trial,id:'BLE-NEG-DRONE-UUID',observed:'NONE',latency_ms:'',
  notes:'SCAN-VERIFIED: receiver scan continuity independently checked for the full listening window'};
const unsupportedNone={...goodNone,notes:'Receiver LOG had no matching entry'};
assert.equal(core.status(unsupportedNone,catalog),'UNTESTED');
assert.match(core.pendingReason(unsupportedNone,catalog),/SCAN-VERIFIED/);
const badNone={...goodNone,observed:'DRONE'};
assert.equal(core.status(wrong,catalog),'WRONG');
assert.equal(core.status(fn,catalog),'FN');
assert.equal(core.status(goodNone,catalog),'TN');
assert.equal(core.status(badNone,catalog),'FP');
assert.equal(core.status({...trial,emitter_sha:''},catalog),'UNTESTED');
assert.equal(core.status({...trial,window:'incomplete'},catalog),'EXCLUDED');
assert.equal(core.status({...trial,emission:'failed'},catalog),'EXCLUDED');
const score=core.score([trial,wrong,fn,goodNone,badNone],catalog);
assert.deepEqual(score.count,{TP:1,TN:1,FP:1,FN:1,WRONG:1,UNTESTED:0,EXCLUDED:0});
assert.equal(score.scored,5);
assert.equal(score.precision,1/3);
assert.equal(score.recall,1/3);
assert.equal(score.medianMs,600);
const chars={...trial,notes:'word,"quoted"\nsecond line',run_id:'=2+2'};
const csv=core.exportCsv([chars,fn]);
assert.match(csv,/\"word,\"\"quoted\"\"\nsecond line\"/);
assert.match(csv,/'=2\+2/,'CSV exports must neutralize formulas');
const negCsv=core.exportCsv([{...trial,notes:'-1+1|cmd',latency_ms:'-5'}]);
assert.match(negCsv,/,'-1\+1\|cmd/,'a leading minus followed by a formula must be neutralized');
assert.match(negCsv,/,-5,/,'plain negative numbers stay numeric for score_trials.py');
const pendingCsv=core.exportCsv([core.makeTrial(sample,{
  runId:'pending-01',receiver:'CYD-3.2',receiverSha:sha,emitterSha:sha
},catalog)]);
const pendingImported=core.parseCsv(pendingCsv);
assert.equal(pendingImported.length,1);
assert.equal(pendingImported[0].emission,'',
 'pending internal UI state must export blank for Python score_trials.py');
assert.equal(core.status(pendingImported[0],catalog),'UNTESTED');
const invalidPendingCsv=pendingCsv.replace(/(BLE-FLOCK-MFG),,/, '$1,pending,');
assert.notEqual(invalidPendingCsv,pendingCsv);
assert.throws(()=>core.parseCsv(invalidPendingCsv),/Invalid emission/);
const parsed=core.parseCsv(csv);
assert.equal(parsed.length,2);
assert.equal(parsed[0].notes,chars.notes);
assert.equal(parsed[0].id,'BLE-FLOCK-MFG');
assert.equal(parsed[1].observed,'NONE');
assert.throws(()=>core.parseCsv('bad,header\n1,2\n'),/Missing CSV column/);
assert.throws(()=>core.parseCsv(csv.replace('emission','oops')),/Missing CSV column/);
assert.throws(()=>core.parseCsv(csv.replace('emission,','emission,emission,')),
  /Duplicate CSV column|CSV field count/,'duplicate evidence columns are not valid');
assert.throws(()=>core.parseCsv(csv.replace('BLE-FLOCK-MFG','"BLE-FLOCK-MFG"FAKE')),
  /Invalid text after quoted CSV field/,'trailing text after quoted evidence must fail');
// Actual SquachWatch master LOG command response, not arbitrary debug-text guesses.
assert.equal(core.parseWatchLogCount('[log] 2 rows, newest first'),2);
assert.equal(core.parseWatchLogCount('[log] 0 rows, newest first'),0);
assert.equal(core.parseWatchLogCount('[frame] ble 20, det 1'),null);
assert.equal(core.parseWatchLogCount('[log] 999 rows, newest first'),null);
const row=core.parseWatchLogRow('0,DRONE,04:a8:5a:12:34:56,-53,1,here,+1:04');
assert.equal(row.type,'DRONE');
assert.equal(row.mac,'04:A8:5A:12:34:56');
assert.equal(row.rssi,-53);
assert.equal(core.parseWatchLogRow('0,DRONE,not-a-mac,-53,1,here,+1:04'),null);
assert.equal(core.parseWatchLogRow('0,UNKNOWN,04:a8:5a:12:34:56,-53,1,here,+1:04').type,'UNKNOWN',
  'an UNKNOWN receiver row must not invalidate an otherwise valid LOG snapshot');
assert.equal(core.parseWatchLogRow('0,EVIL TWIN,04:a8:5a:12:34:56,-53,1,here,+1:04').type,'EVILTWIN');
const snapParser=core.newWatchLogParser();
assert.equal(snapParser.start(950),true);
assert.equal(snapParser.start(951),false,'overlapping LOG commands must not mix');
assert.equal(snapParser.read('[log] 2 rows, newest first',960),null);
assert.equal(snapParser.read('row,type,mac,rssi,hits,state,when',965),null);
assert.equal(snapParser.read('0,DRONE,04:a8:5a:12:34:56,-53,1,here,+1:04',970),null);
const after=snapParser.read('1,FLOCK,02:11:22:33:44:55,-81,2,here,+1:09',985);
assert.equal(after.requestedAt,950);
assert.equal(after.finishedAt,985);
assert.equal(after.rows.length,2);
assert.equal(snapParser.waiting(),false);
// Periodic firmware diagnostics can interleave LOG table rows while
// another task sends data over the same USB serial port. They must not
// destroy a legitimate receiver snapshot or ACTUAL stays blank.
const interleaved=core.newWatchLogParser();
assert.equal(interleaved.start(1200),true);
assert.equal(interleaved.read('[log] 2 rows, newest first',1202),null);
assert.equal(interleaved.read('row,type,mac,rssi,hits,state,when',1203),null);
assert.equal(interleaved.read('[gps] bytes=1200 UBX=17 SAT=4 fix=1',1204),null);
assert.equal(interleaved.read('0,DRONE,04:a8:5a:12:34:56,-55,1,here,+1:09',1205),null);
assert.equal(interleaved.read('[queue] ble q 0 hi 2 drop 0',1206),null);
const interleavedResult=interleaved.read('1,FLOCK,02:11:22:33:44:55,-81,2,gone,+1:08',1207);
assert.equal(interleavedResult.rows.length,2);
assert.equal(interleavedResult.rows[1].state,'gone');
assert.equal(interleaved.waiting(),false);

assert.equal(snapParser.start(1050),true);
snapParser.read('[log] 0 rows, newest first',1055);
const zero=snapParser.read('row,type,mac,rssi,hits,state,when',1060);
assert.equal(zero.rows.length,0);
const matchingTrial={_mac:'04:a8:5a:12:34:56',_startedAt:1100};
const baseline={requestedAt:990,finishedAt:1000,rows:[]};
const positive={requestedAt:1150,finishedAt:1180,rows:[row]};
const hit=core.matchWatchDetection(matchingTrial,baseline,positive);
assert.equal(hit.observed,'DRONE');
assert.equal(hit.mac,'04:A8:5A:12:34:56');
assert.equal(core.matchWatchDetection(matchingTrial,baseline,
  {...positive,rows:[{...row,mac:'04:A8:5A:AA:BB:CC'}]}),null,
  'same vendor OUI with different MAC is not a receiver hit');
assert.equal(core.matchWatchDetection(matchingTrial,baseline,
  {...positive,rows:[{...row,state:'KEPT'}]}),null,
  'restored flash record must not count');
assert.equal(core.matchWatchDetection(matchingTrial,baseline,
  {...positive,rows:[{...row,state:'gone'}]}).observed,'DRONE',
  'a new exact-MAC detection must be reported even after the signal stopped');
assert.equal(core.matchWatchDetection(matchingTrial,baseline,
  {...positive,rows:[{...row,type:'UNKNOWN'}]}),null,
  'UNKNOWN receiver classification is not a positive detection');
assert.equal(core.matchWatchDetection(matchingTrial,null,positive),null,
  'missing baseline cannot count toward accuracy');
const provisional=core.findUnverifiedWatchObservation(matchingTrial,positive);
assert.equal(provisional.observed,'DRONE');
assert.equal(provisional.verified,false);
assert.equal(core.status({...trial,observed:provisional.observed,window:''},catalog),
  'UNTESTED','ACTUAL may be populated without inventing a verified listening window');
assert.equal(core.findUnverifiedWatchObservation(matchingTrial,{
  ...positive,rows:[{...row,mac:'04:A8:5A:AA:BB:CC'}]}),null,
  'classification alone cannot populate ACTUAL when the MAC does not match');
assert.equal(core.findUnverifiedWatchObservation(matchingTrial,{
  ...positive,requestedAt:1099}),null,
  'a pre-RUN receiver snapshot is not evidence of this transmission');
assert.equal(core.findUnverifiedWatchObservation(matchingTrial,{
  ...positive,rows:[{...row,state:'gone'}]}).observed,'DRONE',
  'post-run exact-MAC gone rows can be shown as unverified receiver evidence');
assert.equal(core.matchWatchDetection(matchingTrial,
  {...baseline,rows:[row]},positive),null,
  'preexisting unchanged MAC must not count');
assert.equal(core.matchWatchDetection(matchingTrial,
  {...baseline,rows:[{...row,hits:1,state:'gone'}]},
  {...positive,rows:[{...row,hits:2}]}).observed,'DRONE',
  'verified reappearance after baseline can count');
assert.equal(core.matchWatchDetection(matchingTrial,
  {...baseline,finishedAt:1099},
  {...positive,requestedAt:1098}),null,
  'poll requested before emitter BEGIN is not fresh evidence');
assert.equal(core.matchWatchDetection(matchingTrial,
  {...baseline,finishedAt:1000},
  {...positive,requestedAt:1105,rows:[]}),null,
  'absence cannot be auto-scored as NONE');
const amb=core.matchWatchDetection(matchingTrial,baseline,
  {...positive,rows:[row,{...row,type:'FLOCK'}]});
assert.equal(amb.ambiguous,true,'two classifications for one MAC require review');
const malformed=core.newWatchLogParser();
malformed.start(100);
malformed.read('[log] 1 rows, newest first',105);
malformed.read('row,type,mac,rssi,hits,state,when',106);
assert.equal(malformed.read('0,DRONE,not a mac,-53,1,here,+1:04',107),null);
assert.equal(malformed.waiting(),false,
  'malformed receiver rows must fail closed, never auto-detect');
// An actual AUTO SquachWatch hit is real evidence, but missing commit SHAs
// must not silently turn it into a counted benchmark result.
const missingBoth={...trial,receiver_sha:'',emitter_sha:''};
assert.equal(core.status(missingBoth,catalog),'UNTESTED');
assert.match(core.pendingReason(missingBoth,catalog),/SquachWatch and SquachEmit firmware SHAs/);
assert.equal(core.pendingReason({...missingBoth,receiver_sha:sha},catalog),
  'Missing/invalid SquachEmit firmware SHA');
assert.equal(core.pendingReason({...missingBoth,emitter_sha:sha},catalog),
  'Missing/invalid SquachWatch firmware SHA');
assert.equal(core.status({...missingBoth,emitter_sha:sha,receiver_sha:sha},catalog),'TP');
assert.equal(core.pendingReason(trial,catalog),'');
assert.match(core.pendingReason({...trial,emission:'pending'},catalog),/Waiting for actual/);
assert.match(core.pendingReason({...trial,window:''},catalog),/receiver window/);
const app=fs.readFileSync('workbench/app.js','utf8');
for(const required of [
  'navigator.serial.requestPort()','TRUTH BEGIN','core.makeTrial(',
  'core.applyEnd(','saveObservation','core.status(','core.exportCsv(',
  'core.parseCsv(','new TextDecoder','receiver raw log','no commands sent',
  'window.confirm(','authorization.checked','runCase','stopCase',
  'uniqueRunId()','t.seq!=null','old.seq==null?',
  'applySessionShas()','core.pendingReason(','runProgress(',
  'Promise.race([','receiver.preRun={id:c.id,snapshot:baseline',
  'RUN was sent but no TRUTH BEGIN arrived',
  'Duplicate (run_id, receiver, case)','requestWatchSnapshot()',
  'core.matchWatchDetection(','core.findUnverifiedWatchObservation(',
  'onWatchSnapshot(','startWatchPolling()',
  'core.signalName(','core.batchPlan(','onBatchTruth(','startBatchStep()',
  'endBatch(','batchDuration','batchGap','batchScope',
  "sendReceiver('LOG',function()",'if(t.emission===\'ok\')finishAutoMatch(t)']){
  assert.ok(app.toLowerCase().includes(required.toLowerCase()),'missing: '+required);
}
assert.ok(app.includes('var receiverWrites=Promise.resolve()'),
  'LOG polling and Windows GUI commands must share one serialized receiver writer');
assert.ok(app.includes('batch.receiverLogUnavailable=true'),
  'a missing SquachWatch LOG response must require an explicit unverified batch choice');
assert.ok(app.includes('TRANSMITTER-ONLY / ') && app.includes('UNVERIFIED batch?'),
  'unverified RF permission prompt must distinguish transmission from detection proof');
assert.ok(app.includes('noBatchLog?{id:c.id,snapshot:null'),
  'unverified batch must prevent stale baseline fallback and false scoring');
assert.ok(app.includes('batch.current.noBaseline=true'),
  'every unverified batch case must contribute to unverified count');
assert.ok(!app.includes('LOG unavailable after automatic mirror pause. Check receiver USB'),
  'old generic blocking message must be removed');
assert.ok(app.includes("void sendReceiver('LOG',function(){") &&
  app.includes("if(!d.parser.start(requestedAt))return false;") &&
  app.includes("if(d.pending!==pending||d.port!==port||d.session!==session||") &&
  app.includes("return pending.promise;"),
  'LOG parser must start at the queued write, and the caller must receive its bounded pending promise');
assert.ok(!app.includes('RUN not sent.'),'receiver LOG timeout must not suppress a user RUN');
assert.ok(app.includes("if(!baseline){\n          autoStatus("),
  'missing receiver baseline should downgrade automatic scoring, not prevent RUN');
assert.ok(app.includes("endBatch('AUTOMATION HALTED at case '"),
  'unconfirmed transmitter attempts must HALT with a resumable checkpoint');
assert.ok(app.includes("This signal is NOT counted as complete"),
  'failed attempts must not increment the completed counter');
assert.ok(app.includes("if((batch.active||preparingBatch)&&!fromBatch)return"),
  'a manual RUN must not race a batch still preparing receiver/emitter preflight');
assert.ok(app.includes("footerCount!==null") && app.includes("footerHash"),
  'new emitter LIST streams must verify count and hash before authorizing RF');
assert.ok(app.includes("await sendEmitter('BUILD')") &&
  app.includes("await sendEmitter('CATALOG')"),
  'connected emitter must expose build and catalog identity when available');
assert.ok(app.includes("Emitter SHA does not match connected firmware"),
  'do not start a batch when connected source SHA contradicts the user entry');
assert.ok(app.includes("Receiver LOG baseline late; retrying once") &&
  app.includes("baseline=await requestWatchSnapshot()"),
  'batch must retry an unavailable receiver LOG baseline once without inventing a hit');
assert.ok(app.includes("USB LOG snapshots during run"),
  'unverified trial records should preserve receiver LOG transport diagnostics');
assert.ok(app.includes("probeEmitterCatalog()") && app.includes("sendEmitter('LIST')"),
  'batch and individual tests must check actual transmitter capabilities');
assert.ok(app.includes("core.receiverRetestPlan(cases,trials,{receiver:ui.receiverBoard.value"),
  'operator must be able to retest emission-successful but unverified receiver cases with board-specific provenance');
assert.ok(app.includes("receiver:old.receiver||ui.receiverBoard.value"),
  'manual edits must not relabel imported hardware evidence');
assert.ok(app.includes("core.remainingEmitterPlan(cases,trials)"),
  'remaining-run UI must use successful TRUTH END records from trial ledger');
assert.ok(app.includes("if((ui.batchScope.value==='missing'||ui.batchScope.value==='unverified') && !trials.length)"),
  'remaining-run UI must require a prior ledger import');
// Execute the real END handler with a verified pre-END hit, rather than
// testing only the core.applyEnd helper (which intentionally resets notes).
const vm=require('node:vm');
const handler=app.slice(app.indexOf('  function recordEmitter('),app.indexOf('  function consume('));
const finalizer=app.slice(app.indexOf('  function logEvidenceSummary('),app.indexOf('  function onWatchSnapshot('));
const earlyHit={id:'BLE-FLOCK-MFG',seq:5,_epoch:1,_startedAt:1000,
  _autoHit:{mac:'02:00:00:00:00:01',observed:'FLOCK',rssi:-40,hits:1,finishedAt:1500},
  receiver_sha:sha,emitter_sha:sha,emission:'pending',window:'',observed:'FLOCK',notes:'waiting'};
const fakeContext={core:{...core,parseTruth:()=>({event:'END',id:earlyHit.id,seq:5,status:'ok',ms:2000})},
  catalog,trials:[earlyHit],epoch:1,selectedTrial:0,devices:{receiver:{port:null}},
  desktopEvent(){},cancelRunAck(){},runProgress(){},redrawTrials(){},selectTrial(){},
  notice(){},onBatchTruth(){},matchedLog(){},transmitting:true};
vm.runInNewContext(finalizer+handler+'\nrecordEmitter("END");',fakeContext);
assert.equal(earlyHit.window,'complete','verified hit before END must finalize on END');
assert.equal(core.status(earlyHit,catalog),'TP');
assert.match(earlyHit.notes,/AUTO SquachWatch LOG/);
assert.match(app,/Application SHA-256 checksum detected/);
// Exercise actual batch END settling with deterministic fake timers.
const retryHelper=app.slice(app.indexOf('  function retryBatchAttempt('),app.indexOf('  function advanceBatch('));
const batchHandler=retryHelper+app.slice(app.indexOf('  function onBatchTruth('),app.indexOf('  async function startBatch('));
function evidenceScenario(trial, retryCount=0, transmitterOnly=false, pauseRequested=false, eventType='END', eventStatus='ok'){
  const timers=[],advances=[];
  const current={id:trial.id,seq:trial.seq,begun:true,finished:false};
  const batch={active:true,current,index:0,evidenceRetries:retryCount,pauseRequested,
    receiverLogUnavailable:transmitterOnly,gap:3,endTimer:null};
  const ctx={batch,core,catalog,trials:[trial],epoch:1,
    devices:{emitter:{port:{}},receiver:{port:{}}},
    ui:{authorization:{checked:true}},updateButtons(){},updateBatchUi(){},
    advanceBatch(...args){advances.push(args)},startBatchStep(){},
    setTimeout(fn){timers.push(fn);return timers.length},clearTimeout(){}};
  ctx.eventType=eventType;ctx.eventStatus=eventStatus;
  vm.runInNewContext(batchHandler+'\nonBatchTruth({event:eventType,id:batch.current.id,seq:batch.current.seq,status:eventStatus});',ctx);
  return {batch,timers,advances};
}
const incomplete={...earlyHit,_autoHit:null,_baseline:null,_logSnapshots:0,window:'',observed:''};
const retry=evidenceScenario(incomplete);
assert.equal(retry.advances.length,0,'wait for receiver evidence before advancing');
retry.timers.shift()();
assert.equal(retry.batch.evidenceRetries,1,'transport failure schedules one retry');
assert.equal(retry.batch.current,null);
const exhausted=evidenceScenario(incomplete,4);
exhausted.timers.shift()();
assert.equal(exhausted.advances.length,1,'retry limit must advance without inventing a result');
const silent=evidenceScenario({...incomplete,_baseline:{},_logSnapshots:2});
silent.timers.shift()();
assert.equal(silent.advances.length,0,'positive case with healthy LOG but no exact-MAC evidence must retry');
assert.equal(silent.batch.evidenceRetries,1);
assert.equal(silent.batch.current,null);
const silentExhausted=evidenceScenario({...incomplete,_baseline:{},_logSnapshots:2},4);
silentExhausted.timers.shift()();
assert.equal(silentExhausted.advances.length,1,'positive retry limit remains bounded');
// Exercise all four retry transitions in a five-attempt sequence.
let attemptsSoFar=0;
for(let attempt=1;attempt<=5;attempt++){
  const result=evidenceScenario({...incomplete,seq:attempt,_baseline:{},_logSnapshots:2},attemptsSoFar);
  result.timers.shift()();
  if(attempt<5){
    assert.equal(result.advances.length,0,'must retain same case through attempt '+attempt);
    assert.equal(result.batch.evidenceRetries,attempt);
    assert.equal(result.batch.current,null);
    attemptsSoFar=result.batch.evidenceRetries;
  }else{
    assert.equal(result.advances.length,1,'only advance after fifth unverified attempt');
  }
}
const verifiedOnThird=evidenceScenario(earlyHit,2);
assert.equal(verifiedOnThird.advances.length,1,'verified third attempt stops retries');
const pausedRetry=evidenceScenario(incomplete,1,false,true);
pausedRetry.timers.shift()();
assert.equal(pausedRetry.batch.paused,true,'pause retains pending retry');
assert.equal(pausedRetry.batch.evidenceRetries,2);
assert.equal(pausedRetry.advances.length,0);
const negativeId=Object.keys(catalog).find(id=>catalog[id].expected==='NONE');
assert.ok(negativeId,'catalog includes negative controls');
const negative=evidenceScenario({...incomplete,id:negativeId,_baseline:{},_logSnapshots:2});
negative.timers.shift()();
assert.equal(negative.advances.length,0,'unverified negative control also retries');
assert.equal(negative.batch.evidenceRetries,1);
const negativeTransport=evidenceScenario({...incomplete,id:negativeId},3);
negativeTransport.timers.shift()();
assert.equal(negativeTransport.advances.length,0,'negative transport receives four retries');
assert.equal(negativeTransport.batch.evidenceRetries,4);
const negativeExhausted=evidenceScenario({...incomplete,id:negativeId},4);
negativeExhausted.timers.shift()();
assert.equal(negativeExhausted.advances.length,1,'negative attempts capped at five');
const wrongRetry=evidenceScenario({...earlyHit,observed:'OTHER'});
assert.equal(wrongRetry.advances.length,0,'incorrect positive classification retries');
assert.equal(wrongRetry.batch.evidenceRetries,1);
const falsePositiveRetry=evidenceScenario({...earlyHit,id:negativeId});
assert.equal(falsePositiveRetry.advances.length,0,'false positive retries');
assert.equal(falsePositiveRetry.batch.evidenceRetries,1);
const falseNegativeRetry=evidenceScenario({...earlyHit,observed:'NONE',_autoHit:null,notes:'SCAN-VERIFIED: independent receiver scan continuity'});
falseNegativeRetry.timers.shift()();
assert.equal(falseNegativeRetry.advances.length,0,'verified false negative retries');
const trueNegative=evidenceScenario({...earlyHit,id:negativeId,observed:'NONE',_autoHit:null,notes:'SCAN-VERIFIED: independent receiver scan continuity'});
trueNegative.timers.shift()();
assert.equal(trueNegative.advances.length,1,'verified true negative stops retries');
const radioError=evidenceScenario(incomplete,0,false,false,'ERROR','radio_start_failed');
assert.equal(radioError.advances[0][3],true,'known radio start failure eligible for retry');
const terminalError=evidenceScenario(incomplete,0,false,false,'END','remote_rotation_failed');
assert.equal(terminalError.advances[0][3],true,'terminal transmitter failure eligible for retry');
const stoppedError=evidenceScenario(incomplete,0,false,false,'END','stopped');
assert.equal(stoppedError.advances[0][3],false,'operator stop never retries');
const unknownError=evidenceScenario(incomplete,0,false,false,'ERROR','unknown');
assert.equal(unknownError.advances[0][3],false,'unknown error must halt safely');
// Exercise actual failure router as well as END handler. Recoverable errors
// must preserve queue index and failed attempt count; ambiguous errors halt.
const failureRouter=retryHelper+app.slice(app.indexOf('  function advanceBatch('),app.indexOf('  function onBatchTruth('));
function failureScenario(recoverable,retryCount){
  const timers=[],halts=[],batch={active:true,index:0,current:{id:'BLE-FLOCK-MFG'},queue:[{}],
    evidenceRetries:retryCount,failures:0,endTimer:null,gap:3};
  const ctx={batch,runToken:0,transmitting:true,devices:{emitter:{port:{}},receiver:{port:{}}},
    ui:{authorization:{checked:true}},cancelRunAck(){},updateButtons(){},
    setTimeout(fn){timers.push(fn);return timers.length},clearTimeout(){},
    endBatch(...args){halts.push(args)},startBatchStep(){}};
  ctx.recoverable=recoverable;
  vm.runInNewContext(failureRouter+'\nadvanceBatch("transmitter failure",true,true,recoverable);',ctx);
  return {batch,halts,timers};
}
const failedRecoverable=failureScenario(true,0);
assert.equal(failedRecoverable.batch.failures,1);
assert.equal(failedRecoverable.batch.evidenceRetries,1);
assert.equal(failedRecoverable.batch.index,0);
assert.equal(failedRecoverable.halts.length,0);
assert.equal(failureScenario(true,4).halts.length,1,'exhausted transmitter errors halt, not count as complete');
assert.equal(failureScenario(false,0).halts.length,1,'ambiguous transmitter errors halt');
const provisionalRetry=evidenceScenario({...incomplete,_baseline:{},_logSnapshots:2,_autoCandidate:{mac:'02:00:00:00:00:01'},observed:'FLOCK'});
provisionalRetry.timers.shift()();
assert.equal(provisionalRetry.batch.evidenceRetries,1,'unverified provisional sighting also retries');
const noSha=evidenceScenario({...earlyHit,receiver_sha:'',_baseline:{},_logSnapshots:2});
assert.equal(noSha.advances.length,1,'a verified RF hit awaiting SHA is not needlessly retransmitted');
const verified=evidenceScenario(earlyHit);
assert.equal(verified.advances.length,1,'verified evidence needs no extra wait');
assert.equal(verified.batch.current.verifiedReceiver,true);
const emitOnly=evidenceScenario(incomplete,0,true);
assert.equal(emitOnly.advances.length,1,'explicit transmitter-only mode does not retry LOG');

// R14.56: exercise the real log renderer and retention, independently of
// serial parsing. 369 incoming lines must schedule one view refresh.
new vm.Script(app);
const logCode=app.slice(app.indexOf('  var RAW_LOG_LIMIT='),app.indexOf('  function option('));
function mockLogView(){
  let value='',writes=0;
  return {get textContent(){return value;},set textContent(v){writes++;value=v;},
    get writes(){return writes;},scrollHeight:0,scrollTop:0,clientHeight:100};
}
const logViews={emitLog:mockLogView(),recvLog:mockLogView(),autoDetectionFeed:mockLogView()};
const logTimers=[],serialEvents=[];
const logCtx={ui:logViews,devices:{emitter:{},receiver:{autoLog:''}},
  desktopEvent(type,data){serialEvents.push(data);},
  setTimeout(fn,ms){logTimers.push({fn,ms});return logTimers.length;}};
vm.runInNewContext(logCode,logCtx);
for(let i=0;i<369;i++)logCtx.append('receiver','row '+i+'\n');
assert.equal(serialEvents.length,369,'all serial events are emitted immediately');
assert.equal(logTimers.length,1,'serial burst coalesces to one render');
assert.equal(logTimers[0].ms,200);
assert.equal(logViews.recvLog.writes,0);
assert.match(logCtx.rawText(logCtx.devices.receiver,1000000),/row 368\n$/);
logTimers.shift().fn();
assert.equal(logViews.recvLog.writes,1);
logCtx.liveLogsPaused=true;
logCtx.append('receiver','paused line\n');
assert.equal(logTimers.length,0);
assert.match(logCtx.rawText(logCtx.devices.receiver,1000000),/paused line\n$/);
assert.equal(logViews.recvLog.writes,1);
logCtx.liveLogsPaused=false;logCtx.scheduleLogViews();logTimers.shift().fn();
assert.equal(logViews.recvLog.writes,2);
assert.match(logViews.recvLog.textContent,/paused line\n$/);
logCtx.RAW_LOG_LIMIT=20;
logCtx.append('emitter','0123456789\n');logCtx.append('emitter','abcdefghij\n');
assert.equal(logCtx.rawText(logCtx.devices.emitter,20),'abcdefghij\n');
assert.equal(logCtx.devices.emitter.raw.dropped,11);
assert.equal(logCtx.rawText(logCtx.devices.emitter,4),'hij\n');
assert.ok(app.includes('else onWatchLine(line.trim());'),'raw display throttle must not throttle parsing');
assert.ok(app.includes('if(performance.now()-sliceStarted>=8)'),'serial read loop yields under load');
// Test the actual ledger DOM reconciliation with a minimal DOM model.
function mockNode(tag){
  return {tag,children:[],parent:null,value:'',textContent:'',
    get firstChild(){return this.children[0]||null;},
    appendChild(n){n.parent=this;this.children.push(n);return n;},
    replaceChildren(...ns){this.children=[];ns.forEach(n=>this.appendChild(n));},
    replaceWith(n){const p=this.parent;const i=p.children.indexOf(this);assert.ok(i>=0);p.children[i]=n;n.parent=p;this.parent=null;},
    addEventListener(){}};
}
const ledgerCtx={document:{createElement:mockNode},
  ui:{trialRows:mockNode('tbody'),trialSelect:mockNode('select')},
  trials:[],catalog:{A:{expected:'CAMERA'},B:{expected:'AXON'}},
  core:{status:t=>t.result||'UNTESTED',pendingReason:t=>t.result?'':'waiting',signalName:c=>c.expected},
  selectedTrial:-1,refreshMetric(){},updateButtons(){},selectTrial(){}};
const optionCode=app.slice(app.indexOf('  function option('),app.indexOf('  function formatPct('));
const ledgerCode=app.slice(app.indexOf('  function addCell('),app.indexOf('  function selectTrial('));
vm.runInNewContext(optionCode+ledgerCode,ledgerCtx);
ledgerCtx.redrawTrials();
assert.equal(ledgerCtx.ui.trialRows.children.length,1);
ledgerCtx.trials.push({id:'A'});
ledgerCtx.selectedTrial=0;ledgerCtx.redrawTrials();
const firstRow=ledgerCtx.ui.trialRows.children[0],firstOption=ledgerCtx.ui.trialSelect.children[1];
ledgerCtx.trials.push({id:'B'});ledgerCtx.redrawTrials();
assert.equal(ledgerCtx.ui.trialRows.children[0],firstRow,'BEGIN keeps old ledger row');
assert.equal(ledgerCtx.ui.trialSelect.children[1],firstOption,'BEGIN keeps old option');
const secondRow=ledgerCtx.ui.trialRows.children[1];
ledgerCtx.trials[1].result='TP';ledgerCtx.trials[1].observed='AXON';ledgerCtx.redrawTrials();
assert.equal(ledgerCtx.ui.trialRows.children[0],firstRow);
assert.notEqual(ledgerCtx.ui.trialRows.children[1],secondRow,'changed evidence updates row');
assert.equal(ledgerCtx.ui.trialSelect.value,'0','selection preserved');
ledgerCtx.trials=[];ledgerCtx.selectedTrial=-1;ledgerCtx.redrawTrials();
assert.equal(ledgerCtx.ui.trialRows.children.length,1,'clear restores empty row');
assert.equal(ledgerCtx.ui.trialSelect.children.length,1);
assert.ok(app.includes('!ready||!checkpointAvailable;'),'UI must not repeatedly deserialize localStorage');

const html=fs.readFileSync('workbench/index.html','utf8');
assert.match(html,/R14\.58 \/ 369/);
assert.match(html,/id="pauseLiveLogs"/);
assert.match(html,/id="exportRawLogs"/);
assert.match(html,/id="receiverSha" maxlength="128"/);
assert.match(html,/id="emitterSha" maxlength="128"/);
assert.match(html,/Copy the installer COMMIT value, not SHA256/);

assert.match(html,/id="applyShas"/);
assert.match(html,/id="shaNotice"/);
assert.match(html,/id="runFeedback"/);
assert.match(html,/id="receiverSha"/);
assert.match(html,/id="emitterSha"/);
assert.match(html,/id="recvConnect"/);
assert.match(html,/FREENOVE-S3-3\.5/);
assert.match(html,/id="receiverLibrary"/);
assert.match(html,/369 cases/);
assert.match(html,/Remaining \(not END ok in imported\/current trial ledger\)/);
assert.match(html,/Retest receiver-unverified/);
assert.match(app,/fork_expectations\.json/);
assert.match(app,/FREENOVE-S3-3\.5/);
assert.match(app,/cases\.length===369/);
assert.match(app,/ui\.receiverBoard\.value==='FREENOVE-S3-3\.5'\?'115200':'2000000'/);

assert.match(html,/id="caseSearch"[^>]*type="search"/);
assert.match(html,/id="caseSearchClear"/);
assert.match(html,/id="caseSearchStatus"[^>]*role="status"/);
assert.match(app,/core\.searchCases\(cases,query\)/);
assert.match(app,/if\(ui\.caseSearch\.value\)\{ui\.caseSearch\.value='';renderCaseOptions\(\);\}/);
assert.match(app,/ui\.caseSearch\.addEventListener\('input'/);
assert.match(app,/ui\.caseSearchClear\.addEventListener\('click'/);
assert.match(html,/id="emitConnect"/);
assert.match(html,/id="observed"/);
assert.match(html,/id="trialRows"/);
for(const id of ['batchStart','batchStop','batchScope','batchDuration',
    'batchGap','batchProgress','batchCount','batchCurrent'])
  assert.ok(html.includes('id="'+id+'"'),'missing automation control: '+id);
const src=fs.readFileSync('tools/build_installer_site.py','utf8');
assert.match(src,/publish_workbench/);
assert.match(src,/cases\.json/);
const workflow=fs.readFileSync('.github/workflows/ci.yml','utf8');
assert.match(workflow,/node tests\/verify_workbench\.cjs/);

// End-of-batch summary: plain counts, misses and false alarms listed by ID.
{
  const start=app.indexOf('  function batchSummary(){'),end=app.indexOf('  function endBatch(');
  assert.ok(start>0&&end>start,'batchSummary exists before endBatch');
  assert.ok(app.includes('message+=batchSummary();'),'endBatch appends the summary');
  const sha='a'.repeat(40);
  const row=(id,observed)=>({id,emission:'ok',window:'complete',observed,
    notes:observed==='NONE'?'SCAN-VERIFIED: receiver scanned continuously for the full window':'',
    receiver_sha:sha,emitter_sha:sha,latency_ms:''});
  const cat={'BLE-DRONE':{id:'BLE-DRONE',expected:'DRONE'},'BLE-AIRTAG':{id:'BLE-AIRTAG',expected:'AIRTAG'},
    'BLE-NEG-APPLE':{id:'BLE-NEG-APPLE',expected:'NONE'},'WIFI-AXON':{id:'WIFI-AXON',expected:'AXON'}};
  const ctx={core,catalog:cat,Set,Number,
    trials:[row('OLD','DRONE'),row('BLE-DRONE','DRONE'),row('BLE-AIRTAG','NONE'),
            row('BLE-NEG-APPLE','AIRTAG'),row('WIFI-AXON','FLOCK')],
    batch:{trialStart:1,queue:Object.values(cat)}};
  vm.runInNewContext(app.slice(start,end)+'\nresult=batchSummary();',ctx);
  assert.match(ctx.result,/detected 1 of 3 expected · 1 false alarm · 1 wrong class/);
  assert.match(ctx.result,/Missed \/ wrong: BLE-AIRTAG, WIFI-AXON/);
  assert.match(ctx.result,/False alarms: BLE-NEG-APPLE/);
  ctx.trials=[];vm.runInNewContext('result=batchSummary();',ctx);
  assert.equal(ctx.result,'','no trials, no summary');
}
// One-device-family batch scopes come from the firmware-parity categories.
{
  const all=JSON.parse(fs.readFileSync('workbench/catalog-369.json','utf8'));
  let total=0;
  core.CATEGORIES.forEach((name,i)=>{total+=core.batchPlan(all,'cat:'+i).length;});
  assert.equal(total,all.length,'every case belongs to exactly one family');
  assert.equal(core.batchPlan(all,'cat:1').every(c=>core.categoryFor(c)===1),true);
  assert.throws(()=>core.batchPlan(all,'cat:14'));
  assert.ok(app.includes("opt.value='cat:'+i;"),'scope options are populated');
}
console.log('PASS workbench: TRUTH, exact-MAC ACTUAL (live/gone), unverified baseline safety, CSV, UI and publication guards');
