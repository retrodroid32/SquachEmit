'use strict';
// v1.3.0-dev device screens and settings stay readable in the desktop mirror.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const native=require('../public/native-emitter.js');
const read=rel=>fs.readFileSync(path.resolve(__dirname,'../..',rel),'utf8');
const cases=JSON.parse(read('tests/cases.json'));
const state=screen=>`UI STATE 1 ${screen} 2 1 0 BLE-FLOCK-MFG 12 IDLE 0 0 1 NONE NONE 0 22000`;
function canvas(){
  const texts=[];
  const ctx={canvas:{width:320,height:240},
    beginPath(){},moveTo(){},lineTo(){},stroke(){},fill(){},closePath(){},
    roundRect(){},rect(){},arc(){},ellipse(){},save(){},restore(){},
    translate(){},clip(){},fillRect(){},strokeRect(){},
    fillText(t){texts.push(String(t));},measureText(str){return {width:String(str).length*6};}};
  return {ctx,texts};
}

test('new device screens are accepted and drawn (a rejected name would freeze the mirror)',()=>{
  const lib=native.prepare(cases);
  for(const screen of ['RESUME','LETTERS','TOUCHSETUP','TOUCHTEST','TOUR']){
    const model=native.parse(state(screen));
    assert.ok(model,screen+' must parse');
    const {ctx,texts}=canvas();
    assert.equal(native.render(ctx,model,lib,23000),true);
    assert.ok(texts.length>2,screen+' draws text');
  }
});

test('library uses the rows the device streamed, in the device order',()=>{
  const lib=native.prepare(cases);
  const model=native.parse(state('LIBRARY'));
  const rows=lib.groups[2].slice(4,8).reverse().map(c=>c.id); // any order but ID order
  model.library={category:2,page:1,count:lib.groups[2].length,rows};
  const {ctx,texts}=canvas();
  native.render(ctx,model,lib,23000);
  const shown=texts.filter(t=>/\|/.test(t)).map(t=>t.split(/\s+\|\s+/)[0].replace(/^NO REMOTE ID$/,''));
  const ids=texts.join('\n');
  rows.forEach(id=>assert.ok(ids.includes(id),id+' shown'));
  // First row drawn is the device's first row, not the ID-sorted one.
  assert.ok(texts.findIndex(t=>t.includes(rows[0]))<texts.findIndex(t=>t.includes(rows[3])));
  assert.ok(shown.length>=1);
  assert.ok(texts.includes('JUMP A-Z'));
});

test('settings parse and show 5 brightness levels and 4 idle-dim times',()=>{
  const controller=read('desktop/public/controller.js');
  assert.match(controller,/UI DEVICE 1 \(\[0-4\]\) \(\[0-2\]\) \(\[0-3\]\)/);
  assert.match(controller,/UI LIBROWS BEGIN/);
  const lib=native.prepare(cases);
  const model=native.parse(state('SETTINGS'));
  // BACKLIGHT and IDLE DIM live in the Display & Power group (settingsGroup 2).
  model.device={brightness:0,animation:1,timeout:3,inverted:false,theme:0,font:1,settingsGroup:2};
  const {ctx,texts}=canvas();
  native.render(ctx,model,lib,23000);
  assert.ok(texts.includes('BACKLIGHT: 20%'));
  assert.ok(texts.includes('IDLE DIM: 5 MINUTES'));
  // SCREEN & TOUCH is in the System group (settingsGroup 4).
  model.device.settingsGroup=4;
  const more=canvas();native.render(more.ctx,model,lib,23000);
  assert.ok(more.texts.includes('SCREEN & TOUCH'));
});

test('firmware streams the same screen names and library rows the mirror reads',()=>{
  const fw=read('src/cyd32_ui.cpp');
  for(const name of ['"RESUME"','"LETTERS"','"TOUCHSETUP"','"TOUCHTEST"','"TOUR"'])assert.ok(fw.includes(name),name);
  assert.match(fw,/UI LIBROWS BEGIN %u %u %u/);
  assert.match(fw,/UI LIBROWS ROW %u %s/);
});
