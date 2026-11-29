'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const core=require('../../workbench/core.js');

const app=fs.readFileSync(path.resolve(__dirname,'../../workbench/app.js'),'utf8');
const start=app.indexOf('  function renderCaseOptions(preferred){');
const end=app.indexOf('  function chooseCase(){',start);
assert.ok(start>0&&end>start,'test the actual scenario selector renderer');
const catalog=JSON.parse(fs.readFileSync(
  path.resolve(__dirname,'../../workbench/catalog-369.json'),'utf8'));

function setup(){
  let chosen=0;
  const select={
    options:[],_value:'',
    replaceChildren(...xs){this.options=xs;this._value=xs[0]?.value||'';},
    appendChild(x){this.options.push(x);},
    get value(){return this._value;},
    set value(v){this._value=this.options.some(o=>o.value===v)?v:'';}
  };
  const ui={caseSearch:{value:''},caseSearchClear:{disabled:true},
    caseSelect:select,caseSearchStatus:{textContent:''}};
  const env={ui,cases:catalog,core,batch:{active:false},preparingBatch:false,
    option:(value,label)=>({value,textContent:label}),
    text:(id,value)=>{ui[id].textContent=value;},
    chooseCase:()=>{chosen++;}};
  vm.runInNewContext(app.slice(start,end)+'\nthis.render=renderCaseOptions;',env);
  return {ui,env,select,getChosen:()=>chosen};
}

test('unfiltered dropdown renders all 369 scenarios alphabetically by device name',()=>{
  const {ui,env,select,getChosen}=setup();
  env.render();
  assert.equal(select.options.length,370,'369 IDs plus one placeholder');
  assert.deepEqual(select.options.slice(1).map(x=>x.value),
    core.searchCases(catalog,'').map(c=>c.id));
  assert.equal(select.value,'','opening the catalog must not choose a transmitter');
  assert.equal(ui.caseSearchClear.disabled,true);
  assert.match(ui.caseSearchStatus.textContent,/369 of 369 scenarios/);
  assert.equal(getChosen(),1,'refresh manual selection details once');
});

test('search immediately narrows scenarios and selects a matching case',()=>{
  const {ui,env,select}=setup();
  env.render();
  ui.caseSearch.value='WIFI-AXON-AB4';
  env.render();
  assert.equal(select.options.length,2);
  assert.equal(select.value,'WIFI-AXON-AB4');
  assert.match(select.options[1].textContent,/Axon/);
  assert.equal(ui.caseSearchClear.disabled,false);
  ui.caseSearch.value='flock supplier';
  env.render();
  assert.ok(select.options.some(x=>x.value==='BLE-FLOCK-MFG'));
  assert.ok(!select.options.some(x=>x.value==='WIFI-AXON-AB4'));
});

test('empty search results clear stale manual transmitter selection',()=>{
  const {ui,env,select}=setup();
  ui.caseSearch.value='WIFI-AXON-AB4';
  env.render();
  assert.equal(select.value,'WIFI-AXON-AB4');
  ui.caseSearch.value='never-a-real-369-case';
  env.render();
  assert.equal(select.options.length,1);
  assert.equal(select.value,'');
  assert.match(select.options[0].textContent,/No matching scenarios/);
  assert.match(ui.caseSearchStatus.textContent,/0 of 369 scenarios/);
});

test('clearing a filter or refreshing receiver library restores all case choices',()=>{
  const {ui,env,select}=setup();
  ui.caseSearch.value='axON';
  env.render();
  assert.ok(select.options.length<370);
  ui.caseSearch.value='';env.render();
  assert.equal(select.options.length,370);
  select.value='BLE-FLOCK-MFG';
  env.render('BLE-FLOCK-MFG');
  assert.equal(select.value,'BLE-FLOCK-MFG','selected ID survives a catalog re-render');
  env.batch.active=true;
  env.render();
  assert.equal(ui.caseSearchClear.disabled,true,'clear/search disabled during automation');
});
