'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const read=rel=>fs.readFileSync(path.join(root,rel),'utf8');

test('all desktop JS is syntactically valid',()=>{
  for(const file of ['desktop/main.cjs','desktop/public/controller.js','desktop/public/mirror.js',
    'desktop/public/native-emitter.js',
    'workbench/app.js','workbench/core.js']){
    assert.doesNotThrow(()=>new vm.Script(read(file),{filename:file}),file);
  }
});
test('Windows application is a standalone NSIS and portable EXE bundle',()=>{
  const p=JSON.parse(read('desktop/package.json'));
  assert.match(p.name,/squachemit/);
  assert.match(p.scripts['dist:win'],/--win nsis portable --x64/);
  assert.equal(p.build.asar,true);
  assert.ok(p.build.extraResources.some(x=>x.from==='../workbench'));
  // The packaged Workbench ships the same 399-case catalog and fork
  // profile as Pages; main.cjs serves catalog-399.json as cases.json.
  assert.ok(!p.build.extraResources.some(x=>x.to==='workbench/cases.json'));
  for(const f of ['catalog-399.json','fork_expectations.json','runner-v2.js'])
    assert.ok(fs.existsSync(path.join(__dirname,'..','..','workbench',f)),f);
  assert.ok(p.build.extraResources.some(x=>x.to==='desktop-panel'));
  assert.ok(p.build.files.includes('main.cjs'));
  assert.ok(p.build.files.includes('public/**/*'));
});
test('desktop is local only with restricted renderer and USB chooser',()=>{
  const s=read('desktop/main.cjs');
  for(const required of [
    "server.listen(0,'127.0.0.1'","'select-serial-port'",
    "nodeIntegration:false","contextIsolation:true","sandbox:true",
    "'Content-Security-Policy'","'X-Content-Type-Options'",
    "event.preventDefault()","dialog.showMessageBox",
    "file:path.join(roots.workbench,'index.html')",
    "'/desktop/controller.js'","'/desktop/mirror.js'","'/desktop/native-emitter.js'","'webSecurity'"]){
    if(required==="'webSecurity'")assert.match(s,/webSecurity:true/);
    else assert.ok(s.includes(required),'missing desktop contract: '+required);
  }
  assert.doesNotMatch(s,/disable-web-security|allowRunningInsecureContent:true/);
  assert.doesNotMatch(s,/nodeIntegration:true/);
});
test('every firmware and Workbench case name is compatible with the Workbench',()=>{
  const stable=JSON.parse(read('tests/cases.json'));
  const served=JSON.parse(read('workbench/catalog-399.json'));
  const profile=JSON.parse(read('tools/active_firmware_profile.json'));
  const core=require('../../workbench/core.js');
  assert.equal(stable.length,profile.scenario_count);
  assert.equal(served.length,399); // workbench/app.js loadCases() contract
  const servedIds=new Set(served.map(c=>c.id));
  for(const c of stable)assert.ok(servedIds.has(c.id),'Workbench catalog lacks '+c.id);
  for(const c of served){
    const name=core.signalName(c);
    assert.ok(name.includes(' — ')&&name.length>6,c.id);
  }
  assert.match(core.signalName(served.find(x=>x.id==='BLE-HACKER-NAME')),/^Flipper Zero/);
  assert.match(core.signalName(served.find(x=>x.id==='BLE-HACKER-UUID')),/^Flipper Zero/);
});
test('Software-rendered emitter UI and optional receiver LCD mode use native touch',()=>{
  const ui=read('desktop/public/controller.js');
  const wb=read('workbench/app.js');
  const main=read('desktop/main.cjs');
  for(const key of ['SQEMirrorCodec','sqe:mirror','dc-canvas-','ImageData(',
    'putImageData(','MIRROR ON','MIRROR FRAME','MIRROR OFF','MIRROR TOUCH ',
    "'DOWN'","'MOVE'","'UP'",'pointerdown','pointermove','pointerup',
    'touchPoint(','startMirror(','stopMirror(','requestMirrorFrame(',
    'sqe:serial','sqe:snapshot','sqe:truth'])
    assert.ok(ui.includes(key),'missing real LCD and remote-control feature: '+key);
  for(const command of ['STATUS|IDENTITY|LIST|HELP|COLORS|STOP',
    'RADIO SCAN','SCAN (?:AUTO|ACTIVE|PASSIVE)','CLOCK [01] [0-2] [0-6]',
    'MIRROR (?:ON|OFF|FRAME','UI (?:ON|OFF|GET'])
    assert.ok(wb.includes(command),'missing serial control: '+command);
  assert.match(wb,/if\(batch\.active&&!\//);
  assert.ok(main.includes('/desktop/mirror.js')&&main.indexOf(
    '<script src="/desktop/mirror.js"')<main.indexOf(
    '<script src="/desktop/controller.js"'));
  assert.ok(main.includes('/desktop/native-emitter.js')&&main.indexOf(
    '<script src="/desktop/native-emitter.js"')<main.indexOf(
    '<script src="/desktop/controller.js"'));
  assert.match(ui,/native\.render\(/);
  assert.match(ui,/UI TOUCH /);
  assert.match(wb,/desktopEvent\('native-ui'/);
  assert.doesNotMatch(wb,/MIRROR BAUD 2000000/);
  assert.match(ui,/NO LIVE LCD FRAME/);
  assert.match(ui,/PC-drawn SquachEmit UI/);
  assert.doesNotMatch(ui,/LIVE SERIAL TELEMETRY/);
  assert.doesNotMatch(ui,/dc-screenmetric/);
  assert.doesNotMatch(ui,/getUserMedia|enumerateDevices|mediaDevices|dc-camera|dc-source-|dc-video-|OPTIONAL PHYSICAL CAMERA|startCamera|stopCamera/);
  assert.doesNotMatch(main,/permission==='media'|camera=\(self\)|includes\('video'\)/);
  assert.match(main,/camera=\(\)/);
});
test('real SquachWatch mirror never prevents user-triggered SquachEmit transmission',()=>{
  const wb=read('workbench/app.js'),ui=read('desktop/public/controller.js');
  assert.match(wb,/async function pauseReceiverMirrorForDetection\(/);
  assert.match(wb,/const off=await sendReceiver\(wasNative\?'UI OFF':'MIRROR OFF'\)/);
  assert.match(wb,/receiverMirror=false;receiverNative=false;\s*if\(devices\.receiver\.port\)startWatchPolling\(\)/);
  assert.match(wb,/var receiverLogsReady=noBatchLog\?false:await pauseReceiverMirrorForDetection\(\)/);
  assert.match(wb,/async function startBatch\(\)/);
  assert.match(wb,/snapshot=await Promise\.race\(/);
  assert.match(wb,/desktopEvent\('mirror-paused'/);
  assert.doesNotMatch(wb,/Stop SquachWatch LCD mirror first to restore/);
  assert.match(ui,/sqe:mirror-paused/);
  assert.match(ui,/role==='receiver'&&state\.testActive/);
  assert.match(ui,/role==='emitter'\?65:800/);
});

test('Windows Actions validates contracts and publishes review EXEs, not releases',()=>{
  const workflow=read('.github/workflows/windows-desktop-workbench.yml');
  assert.match(workflow,/windows-latest/);
  assert.match(workflow,/npm test/);
  assert.match(workflow,/npm run dist:win/);
  assert.match(workflow,/upload-artifact@v4/);
  assert.doesNotMatch(workflow,/gh release create|create-release|publish:\s*always/);
});
test('desktop server resolves every file the Workbench page and app.js load',()=>{
  // Evaluate main.cjs with a stub Electron so its real resolveResource() runs.
  const noop=()=>{};
  const electron={app:{isPackaged:false,whenReady:()=>new Promise(noop),on:noop,
    setAppUserModelId:noop,quit:noop},BrowserWindow:function(){},dialog:{},
    session:{},shell:{}};
  const ctx={require:m=>m==='electron'?electron:require(m),__dirname:path.join(root,'desktop'),
    process,console,URL};
  vm.createContext(ctx);
  vm.runInContext(read('desktop/main.cjs'),ctx,{filename:'main.cjs'});
  const roots={workbench:path.join(root,'workbench'),panel:path.join(root,'desktop','public')};
  const html=read('workbench/index.html'),app=read('workbench/app.js');
  const wanted=new Set(['/workbench/']);
  for(const m of html.matchAll(/(?:src|href)="\.\/([^"?]+)/g))wanted.add('/workbench/'+m[1]);
  for(const m of app.matchAll(/fetch\('\.\/([^'?]+)'/g))wanted.add('/workbench/'+m[1]);
  for(const u of ['/desktop/controller.js','/desktop/controller.css','/desktop/mirror.js',
    '/desktop/native-emitter.js'])wanted.add(u);
  for(const u of wanted){
    const r=ctx.resolveResource(u+'?v=test',roots);
    assert.ok(r,'not served: '+u);
    assert.ok(fs.existsSync(r.file),'missing on disk: '+u+' -> '+r.file);
  }
  const cases=JSON.parse(fs.readFileSync(ctx.resolveResource('/workbench/cases.json',roots).file,'utf8'));
  assert.equal(cases.length,399);
  assert.equal(ctx.resolveResource('/workbench/../../etc/passwd',roots),null);
});
