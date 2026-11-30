/* Browser-side installer preflight regression. Node VM + fake DOM, no hardware. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {createHash,webcrypto}=require('node:crypto');
const {setTimeout:pause}=require('node:timers/promises');
const code=fs.readFileSync('web-installer/app.js','utf8');
const ids=['board','build','buildDetails','confirm','notice','channelBadge','enterLab',
  'exitLab','installArea','installLocked','installButton','downloadBin','serialState',
  'connect','disconnect','serialLog','command','commandForm','send','clear','saveLog',
  'baudRate','customBaud','baudHint','runningBuild','updateBoard','choosePort'];
function element(){
  return {
    value:'',textContent:'',className:'',hidden:false,disabled:false,checked:false,
    children:[],style:{},dataset:{},attrs:{},events:{},
    classList:{toggle(){}},
    addEventListener(k,fn){this.events[k]=fn;},
    replaceChildren(...a){this.children=a;this.value=a[0]?.value??'';},
    appendChild(n){this.children.push(n);},
    setAttribute(k,v){this.attrs[k]=v;},
    removeAttribute(k){delete this.attrs[k];},
    getAttribute(k){return this.attrs[k];},
    dispatch(k){assert(this.events[k],k+' listener');this.events[k]();}
  };
}
function firmware(board='cyd32-st7798',channel='lab'){
  const props={
    'cyd32-st7798':['cyd32','ESP32',0x1000],
    'c5-waveshare-28':['c5','ESP32-C5',0x2000],
    's3-devkit':['s3','ESP32-S3',0x0]
  }[board];
  const sha='a'.repeat(40),short=sha.slice(0,8),folder=channel+'/'+props[0]+'-'+short+'/';
  const names=['bootloader.bin','partitions.bin','otadata.bin','application.bin'];
  const offsets=[props[2],0x8000,0xe000,0x10000];
  const binaries={};
  const segments=names.map((name,i)=>{
    const bytes=Buffer.alloc(i===2?8192:i===3?4096:i===1?3072:100,0xa0+i);
    binaries['./'+folder+name]=bytes;
    return {name,path:folder+name,offset:offsets[i],bytes:bytes.length,
            sha256:createHash('sha256').update(bytes).digest('hex')};
  });
  const entry={
    id:channel+'-'+props[0]+'-'+short,board,channel,sha,short_sha:short,
    chipFamily:props[1],manifest:folder+'manifest.json',
    application:segments[3].path,sha256:segments[3].sha256,bytes:segments[3].bytes,
    segments,branch:'lab/preflight',created_at:'2026-11-11T00:00:00Z',
    title:'LAB verification',version_label:'preflight',summary:'Test only'
  };
  const manifest={builds:[{chipFamily:props[1],parts:names.map((name,i)=>
    ({path:name,offset:offsets[i]}))}]};
  return {entry,manifest,binaries};
}
function spawn(fixture,query='?lab=1',extra={}){
  const nodes=Object.fromEntries(ids.map(k=>[k,element()]));
  nodes.baudRate.value='115200';
  const map={'./catalog.json':{builds:[fixture.entry]},
             ['./'+fixture.entry.manifest]:fixture.manifest,...fixture.binaries};
  const doc={
    getElementById(id){assert(nodes[id],id);return nodes[id];},
    querySelectorAll(){return[];},
    createElement(){return element();}
  };
  async function fetch(url){
    const v=map[url];
    if(v===undefined)return {ok:false,status:404};
    return {ok:true,status:200,json:async()=>v,
      arrayBuffer:async()=>Buffer.isBuffer(v)?
        v.buffer.slice(v.byteOffset,v.byteOffset+v.byteLength):
        Buffer.from(JSON.stringify(v)).buffer};
  }
  const context={
    document:doc,window:{isSecureContext:true,addEventListener(){}},
    navigator:{serial:{}},location:{search:query},
    crypto:webcrypto,fetch,URLSearchParams,TextEncoder,TextDecoder,Blob,URL,
    setTimeout,console,...extra
  };
  vm.runInNewContext(code,context,{filename:'web-installer/app.js'});
  async function choose(){
    await pause(10); // catalog has loaded and board options exist
    nodes.build.value=fixture.entry.id;
    nodes.build.dispatch('change');
  }
  return {nodes,map,choose};
}
async function until(predicate,what){
  for(let n=0;n<90;n++){
    if(predicate())return;
    await pause(10);
  }
  throw new Error('timeout waiting for '+what);
}
async function run(){
  for(const [board,channel] of [
    ['cyd32-st7798','lab'],['c5-waveshare-28','lab'],
    ['s3-devkit','lab'],['cyd32-st7798','stable']]){
    const f=firmware(board,channel),t=spawn(f,channel==='lab'?'?lab=1':'');
    await t.choose();
    assert.equal(t.nodes.confirm.disabled,true,'must start locked');
    assert.equal(t.nodes.downloadBin.hidden,true,'download locked during verification');
    await until(()=>!t.nodes.confirm.disabled,board+' integrity success');
    assert.match(t.nodes.buildDetails.textContent,/INTEGRITY: PASS/);
    assert.equal(t.nodes.installArea.hidden,true,'board confirmation still mandatory');
    assert.equal(t.nodes.downloadBin.hidden,false);
    t.nodes.confirm.checked=true;
    t.nodes.confirm.dispatch('change');
    assert.equal(t.nodes.installArea.hidden,false);
    assert.equal(t.nodes.installButton.getAttribute('manifest'),'./'+f.entry.manifest);
  }
  const base=firmware();
  for(const part of base.entry.segments){
    const f=firmware(),path='./'+part.path;
    const buf=Buffer.from(f.binaries[path]);
    buf[0]^=0xff;
    f.binaries[path]=buf;
    const t=spawn(f);await t.choose();
    await until(()=>/INTEGRITY: FAILED/.test(t.nodes.buildDetails.textContent),
                part.name+' tamper blocked');
    assert.equal(t.nodes.confirm.disabled,true);
    assert.equal(t.nodes.downloadBin.hidden,true);
    assert.equal(t.nodes.installArea.hidden,true);
    assert.match(t.nodes.buildDetails.textContent,/SHA-256 mismatch/);
  }
  {
    const f=firmware();
    f.manifest.builds[0].chipFamily='ESP32-S3';
    const t=spawn(f);await t.choose();
    await until(()=>/INTEGRITY: FAILED/.test(t.nodes.buildDetails.textContent),
                'wrong chip blocked');
    assert.equal(t.nodes.confirm.disabled,true);
    assert.match(t.nodes.buildDetails.textContent,/chip family mismatch/);
  }
  {
    const f=firmware();
    f.manifest.builds[0].parts[0].offset=0;
    const t=spawn(f);await t.choose();
    await until(()=>/INTEGRITY: FAILED/.test(t.nodes.buildDetails.textContent),
                'wrong offset blocked');
    assert.equal(t.nodes.confirm.disabled,true);
    assert.match(t.nodes.buildDetails.textContent,/offsets or binary filenames mismatch/);
  }
  {
    const f=firmware();
    f.binaries['./'+f.entry.segments[3].path]=Buffer.alloc(30,0);
    const t=spawn(f);await t.choose();
    await until(()=>/INTEGRITY: FAILED/.test(t.nodes.buildDetails.textContent),
                'truncated binary blocked');
    assert.match(t.nodes.buildDetails.textContent,/size mismatch/);
  }
  console.log('PASS: four board/channel selections and corrupted binary, offset, chip, size preflight rejections');
}
run().catch(error=>{console.error(error);process.exitCode=1;});

// Connected-board check: which build the board runs vs the selected one.
{
  const vc=require('../web-installer/version-check.js');
  const sha='7e17c8ad4f00aa11bb22cc33dd44ee55ff667788';
  const sel={board:'cyd32-st7798',sha,short_sha:'7e17c8ad'};
  const r=vc.parseVersion('VERSION,v1.2.0,'+sha+',ESP32-2432S032R-ST7798,369');
  assert.deepEqual(r,{version:'v1.2.0',sha,board:'ESP32-2432S032R-ST7798',cases:369});
  assert.match(vc.describe(r,sel),/ALREADY RUNNING THE SELECTED BUILD/);
  assert.match(vc.describe(r,{...sel,sha:'b'.repeat(40),short_sha:'bbbbbbbb'}),/DIFFERENT from the selected build \(bbbbbbbb\)/);
  assert.match(vc.describe(r,{...sel,board:'s3-devkit'}),/WARNING: this board reports ESP32-2432S032R-ST7798/);
  assert.match(vc.describe({...r,sha:'local'},sel),/locally built firmware/);
  assert.match(vc.describe('old',sel),/older than v1\.2\.0 /);
  assert.equal(vc.describe(null,sel),'');
  assert.equal(vc.parseVersion('VERSION,<img src=x>,'+sha+',X,1'),null,'no markup-looking fields accepted where IDs are expected');
  assert.equal(vc.parseVersion('BOOT,SquachEmit,v1.2.0'),null);
  const app=fs.readFileSync('web-installer/app.js','utf8');
  assert.ok(app.includes("if (baudRate === 115200) setTimeout(() => { if (port) void send('VERSION'); }, 400);"));
  assert.ok(app.includes('txt(ui.runningBuild, text);'),'rendered as text, never HTML');
  assert.ok(fs.readFileSync('web-installer/index.html','utf8').includes('src="./version-check.js"'));
  assert.ok(fs.readFileSync('tools/build_installer_site.py','utf8').includes("'version-check.js'"));
  console.log('PASS: connected-board version check');
}

// UPDATE THIS BOARD + remembered serial port, end to end in the fake DOM.
(async()=>{
  const vc=require('../web-installer/version-check.js');
  const pm=require('../web-installer/port-memory.js');
  const fixture=firmware('cyd32-st7798','stable');
  // A port that answers VERSION with an older build of the same board.
  function fakePort(vid,pid,reply){
    let push=null;const queue=[];
    const port={opened:0,closed:0,getInfo(){return {usbVendorId:vid,usbProductId:pid};},
      async open(){this.opened++;},async close(){this.closed++;},
      readable:{getReader(){return {
        read(){return queue.length?Promise.resolve(queue.shift()):new Promise(r=>{push=r;});},
        cancel(){if(push)push({done:true});return Promise.resolve();},releaseLock(){}};}},
      writable:{getWriter(){return {async write(bytes){
        if(new TextDecoder().decode(bytes).startsWith('VERSION')){
          const msg={value:new TextEncoder().encode(reply+'\n'),done:false};
          if(push){const p=push;push=null;p(msg);}else queue.push(msg);}
      },releaseLock(){}};}}};
    return port;
  }
  const store=new Map();
  const localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  const old=fakePort(0x1a86,0x7523,'VERSION,v1.2.0,'+'b'.repeat(40)+',ESP32-2432S032R-ST7798,369');
  let chooser=0;
  const serial={async requestPort(){chooser++;return old;},async getPorts(){return [old];}};
  const self={SquachVersionCheck:vc,SquachPortMemory:pm};
  const {nodes}=spawn(fixture,'',{self,navigator:{serial},
    window:{isSecureContext:true,addEventListener(){},localStorage}});
  nodes.updateBoard.hidden=true;nodes.choosePort.hidden=true; // as in index.html
  await pause(20);
  // first connect uses the chooser, then remembers the port
  nodes.connect.dispatch('click');
  await until(()=>nodes.serialState.textContent.startsWith('CONNECTED'),'connect');
  assert.equal(chooser,1);
  await until(()=>!nodes.updateBoard.hidden&&/UPDATE THIS BOARD TO/.test(nodes.updateBoard.textContent),'update button');
  assert.match(nodes.runningBuild.textContent,/CONNECTED BOARD: SquachEmit v1\.2\.0/);
  assert.match(nodes.updateBoard.textContent,/^UPDATE THIS BOARD TO preflight$/);
  // one click: port released, matching board + newest build selected
  nodes.updateBoard.dispatch('click');
  await until(()=>nodes.serialState.textContent==='DISCONNECTED'&&nodes.build.value===fixture.entry.id,'disconnect + build selected');
  assert.equal(nodes.board.value,'cyd32-st7798');
  assert.equal(nodes.build.value,fixture.entry.id);
  assert.equal(nodes.confirm.checked,false,'board confirmation stays manual');
  assert.match(nodes.notice.textContent,/tick the board confirmation, then CONNECT & INSTALL FIRMWARE/);
  await until(()=>/INTEGRITY: PASS/.test(nodes.buildDetails.textContent),'integrity check');
  // second connect: no chooser, same port reopened
  await until(()=>/^RECONNECT \(USB 1A86:7523\)$/.test(nodes.connect.textContent),'reconnect label');
  assert.equal(nodes.choosePort.hidden,false);
  nodes.connect.dispatch('click');
  await until(()=>nodes.serialState.textContent.startsWith('CONNECTED'),'reconnect');
  assert.equal(chooser,1,'remembered port skipped the chooser');
  assert.equal(old.opened,2);
  console.log('PASS: update-this-board flow and remembered serial port');
})().catch(error=>{console.error(error);process.exitCode=1;});

// Pure helpers.
{
  const vc=require('../web-installer/version-check.js');
  const pm=require('../web-installer/port-memory.js');
  const sha='c'.repeat(40);
  const builds=[{board:'cyd32-st7798',id:'stable-cyd32-cccccccc',sha,short_sha:'cccccccc',created_at:'2026-12-01',version_label:'v1.3.0'},
                {board:'cyd32-st7798',id:'old',sha:'d'.repeat(40),created_at:'2026-01-01'},
                {board:'s3-devkit',id:'s3',sha,created_at:'2026-12-01'}];
  const running=v=>({version:'v1.2.0',sha:v,board:'ESP32-2432S032R-ST7798',cases:369});
  assert.deepEqual(vc.updatePlan(running('b'.repeat(40)),builds),
    {board:'cyd32-st7798',buildId:'stable-cyd32-cccccccc',title:'stable-cyd32-cccccccc',version:'v1.3.0'});
  assert.equal(vc.updatePlan(running(sha),builds),null,'already on the newest build');
  assert.equal(vc.updatePlan(running('cccccccc'),builds),null,'short SHA match');
  assert.ok(vc.updatePlan(running('local'),builds),'local builds can be replaced');
  assert.equal(vc.updatePlan('old',builds),null,'unknown board: no automatic pick');
  assert.equal(vc.updatePlan({...running('b'),board:'OTHER'},builds),null);
  assert.equal(vc.updatePlan(running('b'),[]),null);
  const a={getInfo:()=>({usbVendorId:0x1a86,usbProductId:0x7523})};
  const b={getInfo:()=>({usbVendorId:0x1a86,usbProductId:0x7523})};
  const c={getInfo:()=>({usbVendorId:0x303a,usbProductId:0x1001})};
  const saved={usbVendorId:0x1a86,usbProductId:0x7523};
  assert.equal(pm.choose([a,c],saved,[]),a);
  assert.equal(pm.choose([a,b,c],saved,[]),null,'two identical adapters: ask');
  assert.equal(pm.choose([a,b],saved,[b]),a,'skip the port the other role holds');
  assert.equal(pm.choose([c],saved,[]),null);
  assert.equal(pm.choose([a],null,[]),null,'nothing remembered: ask');
  assert.equal(pm.describe(saved),'USB 1A86:7523');
  const mem=new Map();const st={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
  pm.save(st,'k',c);assert.deepEqual(pm.load(st,'k'),{usbVendorId:0x303a,usbProductId:0x1001});
  st.setItem('k','{bad');assert.equal(pm.load(st,'k'),null);
  assert.ok(fs.readFileSync('web-installer/index.html','utf8').includes('src="./port-memory.js"'));
  assert.ok(fs.readFileSync('tools/build_installer_site.py','utf8').includes("'port-memory.js'"));
  console.log('PASS: update plan and port memory helpers');
}
