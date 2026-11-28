'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const v2=require('../public/native-watch-v2.js');
const ctrl=read('desktop/public/controller.js'),wb=read('workbench/app.js');
const state=(screen=1,kind=1,privacy=0)=>
  'UI STATE 2 11 '+screen+' 320 240 1 4100 '+privacy+' '+kind;
test('v2 state requires authoritative screen, geometry, rotation and kind',()=>{
  assert.equal(v2.state(state()).screen,1);
  assert.equal(v2.state(state(3,2,1)).privacy,true);
  assert.equal(v2.state(state(4,0)).kind,0);
  for(const bad of [state(3,1),state(1,2),state(42,0),
    'UI STATE 1 1 320 240 1 4100',
    'UI STATE 2 1 1 0 240 1 20 0 1'])assert.equal(v2.state(bad),null);
});
test('partial MAIN counters are ordered and grounded in the firmware groups',()=>{
  const model=v2.create();
  assert.equal(model.feed('UI CAPS 2 SQUACHWATCH STATE COUNTS RECENT_LOG TOUCH PIXEL_FALLBACK PARTIAL').kind,'caps');
  model.feed(state());
  const groups=v2.groups.slice(0,11).map(([id])=>id+':1:4');
  assert.equal(model.feed('UI COUNTS 2 11 '+groups.join(' ')).kind,'counts');
  assert.equal(model.snapshot().counts.length,11);
  assert.equal(model.snapshot().counts[5].label,'TRACKER');
  assert.equal(model.feed('UI COUNTS 2 11 '+groups.reverse().join(' ')).kind,'ignored');
  model.feed(state(4,0));assert.equal(model.snapshot().counts,null);
});
test('native DEVICES list requires matching sequence and exact row count',()=>{
  const m=v2.create();
  m.feed(state(3,2));
  assert.equal(m.feed('UI LIST 2 11 255 0 2 2').kind,'list-start');
  assert.equal(m.feed('UI ROW 2 11 0 7 1 -63 1 12345 0 AA:BB:CC:DD:EE:FF 44524F4E45').kind,'row');
  assert.equal(m.feed('UI ROW 2 10 1 7 0 -90 30 13456 0 AA:BB:CC:DD:EE:FF -').kind,'ignored');
  assert.equal(m.feed('UI END 2 11').kind,'error');
  assert.equal(m.snapshot().rows.length,0);
  assert.equal(m.feed('UI LIST 2 11 255 0 1 1').kind,'list-start');
  assert.equal(m.feed('UI ROW 2 11 0 7 1 -63 1 12345 0 AA:BB:CC:XX:XX:XX -').kind,'row');
  assert.equal(m.feed('UI END 2 11').kind,'list');
  assert.equal(m.snapshot().rows[0].mac,'AA:BB:CC:XX:XX:XX');
});
test('privacy change revokes incomplete LIST and leaves no stale rows',()=>{
  const m=v2.create();m.feed(state(3,2,0));
  m.feed('UI LIST 2 9 255 0 1 1');m.feed(state(3,2,1));
  assert.equal(m.feed('UI END 2 9').kind,'error');
  assert.deepEqual(m.snapshot().rows,[]);
});

test('updated v2 state revokes displayed counts, with independent COUNTS IDs',()=>{
  const m=v2.create();m.feed(state());
  const entries=v2.groups.slice(0,11).map(([id])=>id+':1:4');
  assert.equal(m.feed('UI COUNTS 2 11 '+entries.join(' ')).kind,'counts');
  assert.equal(m.snapshot().counts.length,11);
  m.feed('UI STATE 2 12 1 320 240 1 5000 0 1');
  assert.equal(m.snapshot().counts,null);
  assert.equal(m.feed('UI COUNTS 2 13 '+entries.join(' ')).kind,'counts',
    'COUNT request identifiers need not equal STATE sequence');
});
test('LIST request sequence is independent from state but ROW and END must match',()=>{
  const m=v2.create();m.feed(state(3,2));
  assert.equal(m.feed('UI LIST 2 7 255 0 1 1').kind,'list-start');
  assert.equal(m.feed('UI ROW 2 8 0 7 1 -63 1 12345 0 AA:BB:CC:XX:XX:XX -').kind,'ignored');
  assert.equal(m.feed('UI END 2 8').kind,'error');
  assert.equal(m.snapshot().rows.length,0);
  assert.equal(m.feed('UI LIST 2 9 255 0 1 1').kind,'list-start');
  assert.equal(m.feed('UI ROW 2 9 0 7 1 -63 1 12345 0 AA:BB:CC:XX:XX:XX -').kind,'row');
  assert.equal(m.feed('UI END 2 9').kind,'list');
});
test('late v2 state cannot roll screen or privacy state backwards',()=>{
  const m=v2.create();
  m.feed('UI STATE 2 41 3 320 240 1 1000 0 2');
  m.feed('UI STATE 2 42 3 320 240 1 1200 1 2');
  assert.equal(m.snapshot().state.privacy,true);
  assert.equal(m.feed('UI STATE 2 41 3 320 240 1 1000 0 2').kind,'ignored');
  assert.equal(m.snapshot().state.privacy,true,'late state must not revoke privacy');
  assert.equal(m.feed('UI STATE 2 40 1 320 240 1 900 0 1').kind,'ignored');
  assert.equal(m.snapshot().state.screen,3,'old MAIN state cannot replace DEVICES');
});
test('v2 state sequence rollover and reset support new device sessions',()=>{
  const m=v2.create();
  m.feed('UI STATE 2 65535 3 320 240 1 1000 1 2');
  assert.equal(m.feed('UI STATE 2 0 1 320 240 1 1100 0 1').kind,'state');
  assert.equal(m.snapshot().state.screen,1);
  m.reset();
  assert.equal(m.feed('UI STATE 2 2 3 320 240 1 100 1 2').kind,'state');
  assert.equal(m.snapshot().state.privacy,true);
});
test('Windows local router serves decoder before controller, keeping pixel mode primary',()=>{
  const main=read('desktop/main.cjs');
  assert.ok(main.includes("name==='/desktop/native-watch-v2.js'"));
  assert.ok(main.includes('native-watch-v2.js" defer'));
  assert.ok(main.indexOf('native-watch-v2.js" defer')<main.indexOf('controller.js" defer'));
  assert.ok(ctrl.includes('SQEWatchNativeV2'));
  assert.ok(ctrl.includes('PARTIAL v2 TELEMETRY'));
  assert.ok(ctrl.includes('UI HELLO'));
  assert.ok(ctrl.includes('MIRROR FRAME'));
  assert.ok(ctrl.includes('receiverUi.decoder.reset()'));
});
test('v2 decoder and Windows controller are syntactically valid',()=>{
  const vm=require('node:vm');
  assert.doesNotThrow(()=>new vm.Script(ctrl));
  assert.doesNotThrow(()=>new vm.Script(read('desktop/public/native-watch-v2.js')));
});
