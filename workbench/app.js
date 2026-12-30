/* SquachEmit Detection Workbench — browser-side observation UI.
 * Hardware is touched ONLY after a user clicks Connect/Run/STOP.
 * Structured receiver LOG snapshots provide correlated, fresh exact-MAC
 * detections; never guess an alert from unrelated debug text or old rows.
 */
(function () {
  'use strict';
  var core=window.SQEWorkbenchCore;
  var runner=window.SQETestSuiteV2;
  if(!core||!runner) throw new Error('Workbench core or runner-v2.js missing');
  function byId(id){var el=document.getElementById(id);if(!el)throw new Error('Missing '+id);return el;}
  var ids=['securityNotice','scoredCount','pendingCount','recall','precision','latency',
    'runId','receiverBoard','receiverLibrary','receiverSha','emitterSha','applyShas','shaNotice',
    'emitState','emitConnect',
    'emitDisconnect','caseSearch','caseSearchClear','caseSearchStatus',
    'caseSelect','caseDetails','duration','authorization','runCase',
    'stopCase','runFeedback','emitLog','recvState','recvConnect','recvDisconnect','receiverBaud',
    'recvLog','copyReceiver','autoLogState','autoDetectionFeed','pollNow',
    'trialSelect','trialDetails','emissionStatus','listenWindow',
    'observed','latencyMs','evidenceNotes','saveObservation','observationNotice',
    'trialRows','importCsv','csvFile','exportCsv','exportHtml','clearTrials','emitChoose','recvChoose',
    'batchScope','batchDuration','batchGap','batchStart','batchPause','batchRestore','batchStop',
    'batchProgress','batchCount','batchCurrent','pauseLiveLogs','exportRawLogs'];
  var ui={};
  ids.forEach(function(id){ui[id]=byId(id);});
  var catalog={},cases=[],baseCases=[],forkProfile=null,trials=[],selectedTrial=-1;
  var devices={emitter:{port:null,reader:null,reading:null,buffer:'',log:'',baud:115200},
               receiver:{port:null,reader:null,reading:null,buffer:'',log:'',baud:2000000,
                 parser:core.newWatchLogParser(),lastSnapshot:null,pending:null,
                 pollTimer:null,preRun:null,autoLog:'',session:0}};
  var opening={emitter:false,receiver:false};
  var epoch=0;
  var startingRun=false;
  var runToken=0; // STOP/disconnect cancels any outstanding LOG preflight
  var runAwaitTimer=null;
  var awaitingBegin=false;
  var transmitting=false;
  var batch={active:false,queue:[],index:0,completed:0,current:null,
    duration:8,gap:5,timer:null,endTimer:null,failures:0,unverified:0,
    receiverLogUnavailable:false,evidenceRetryIndex:-1,
    paused:false,pauseRequested:false,
    message:'Ready to start'};
  var emitterWrites=Promise.resolve();
  var receiverWrites=Promise.resolve();
  var receiverMirror=false;
  var receiverNative=false; // Native v1/v2 UI telemetry excludes independent LOG polling.
  var preparingBatch=false;
  var emitterCatalogIds=null,emitterCatalogProbe=null,emitterBuildSha=null;
  var desktopMode=(new URLSearchParams(window.location.search)).get('desktop')==='1';
  function desktopEvent(type,detail){
    if(desktopMode)window.dispatchEvent(new CustomEvent('sqe:'+type,{detail:detail}));
  }
  function runProgress(message){text('runFeedback',message);}
  function cancelRunAck(){
    if(runAwaitTimer!==null){clearTimeout(runAwaitTimer);runAwaitTimer=null;}
    awaitingBegin=false;
  }
  ui.runId.value=new Date().toISOString().slice(0,10)+'-session-01';
  function text(id,value){var v=String(value);if(ui[id].textContent!==v)ui[id].textContent=v;}
  function notice(message,isError){
    text('securityNotice',message);
    ui.securityNotice.style.borderLeftColor=isError?'#ff7a85':'#ffbc75';
  }
  // Serial evidence is collected immediately; only presentation is throttled.
  // A bounded chunk queue avoids copying the entire log on every serial row.
  var RAW_LOG_LIMIT=1000000, DISPLAY_LOG_LIMIT=60000, LOG_RENDER_MS=200;
  var logRenderTimer=null,liveLogsPaused=false;
  function retainRaw(d,line){
    if(!d.raw)d.raw={chunks:[],head:0,size:0,dropped:0};
    var raw=d.raw;
    if(line.length>RAW_LOG_LIMIT){
      raw.dropped+=line.length-RAW_LOG_LIMIT;
      line=line.slice(-RAW_LOG_LIMIT);
    }
    raw.chunks.push(line);raw.size+=line.length;
    while(raw.size>RAW_LOG_LIMIT && raw.head<raw.chunks.length){
      var old=raw.chunks[raw.head];raw.size-=old.length;
      raw.dropped+=old.length;raw.chunks[raw.head++]='';
    }
    if(raw.head>=1024 && raw.head*2>=raw.chunks.length){
      raw.chunks=raw.chunks.slice(raw.head);raw.head=0;
    }
  }
  function rawText(d,limit){
    if(!d.raw)return '';
    var raw=d.raw,parts=[],size=0;
    for(var i=raw.chunks.length-1;i>=raw.head && size<limit;i--){
      var line=raw.chunks[i];parts.push(line);size+=line.length;
    }
    return parts.reverse().join('').slice(-limit);
  }
  function setLogView(el,value){
    if(el.textContent===value)return;
    var atBottom=el.scrollHeight-el.scrollTop-el.clientHeight<=24;
    el.textContent=value;
    if(atBottom)el.scrollTop=el.scrollHeight;
  }
  function flushLogViews(){
    logRenderTimer=null;
    if(liveLogsPaused)return;
    ['emitter','receiver'].forEach(function(role){
      var d=devices[role];
      if(!d.logDirty)return;
      d.logDirty=false;
      setLogView(role==='emitter'?ui.emitLog:ui.recvLog,rawText(d,DISPLAY_LOG_LIMIT));
    });
    if(devices.receiver.autoDirty){
      devices.receiver.autoDirty=false;
      setLogView(ui.autoDetectionFeed,devices.receiver.autoLog);
    }
  }
  function scheduleLogViews(){
    if(!liveLogsPaused && logRenderTimer===null)
      logRenderTimer=setTimeout(flushLogViews,LOG_RENDER_MS);
  }
  function append(role,line){
    var d=devices[role];
    retainRaw(d,line);d.logDirty=true;scheduleLogViews();
    desktopEvent('serial',{role:role,line:line});
  }
  function option(value,label){var o=document.createElement('option');o.value=value;o.textContent=label;return o;}
  function formatPct(x){return x===null?'—':(x*100).toFixed(1)+'%';}
  function validSha(str){return /^[a-f0-9]{7,40}$/i.test(String(str||'').trim());}
  // The full 459-case source stays untouched for catalog hashing, RF and batch
  // operations. Only the visible manual selector is sorted/searched.
  function renderCaseOptions(preferred){
    var previous=preferred===undefined?ui.caseSelect.value:preferred;
    var query=ui.caseSearch.value.trim();
    var matches=core.searchCases(cases,query);
    ui.caseSelect.replaceChildren(option('',matches.length?
      'Choose a test case…':'No matching scenarios'));
    matches.forEach(function(c){
      ui.caseSelect.appendChild(option(c.id,core.signalName(c)+'  ['+c.id+']'));
    });
    if(matches.some(function(c){return c.id===previous;}))
      ui.caseSelect.value=previous;
    else if(query&&matches.length)ui.caseSelect.value=matches[0].id;
    text('caseSearchStatus',matches.length+' of '+cases.length+
      ' scenarios · A–Z by device name'+(query?' · filter active':''));
    ui.caseSearchClear.disabled=batch.active||preparingBatch||!ui.caseSearch.value;
    chooseCase();
  }
  function chooseCase(){
    var c=catalog[ui.caseSelect.value];
    if(!c){text('caseDetails','Select a catalog case to inspect its expected classification.');}
    else{
      text('caseDetails',core.signalName(c)+'\nID: '+c.id+' · '+c.carrier+
        '\nSQUACHWATCH EXPECTED ('+ui.receiverLibrary.value.toUpperCase()+'): '+c.expected+
        '\n'+c.description+
        (c.id.startsWith('OUI-')?
        '\nCAUTION: selected case transmits a registered vendor MAC prefix; this is NOT proof of a genuine device or Remote ID.':''));
    }
    updateButtons();
  }
  function refreshMetric(){
    var m=core.score(trials,catalog);
    text('scoredCount',m.scored);
    var evidenced=trials.filter(function(t){
      return t.emission==='ok'&&t.window==='complete'&&!!t.observed &&
        core.status(t,catalog)==='UNTESTED';
    }).length;
    text('pendingCount',m.count.UNTESTED+' untested · '+m.count.EXCLUDED+
      ' excluded'+(evidenced?' · '+evidenced+' detections awaiting firmware SHAs':''));
    text('recall',formatPct(m.recall));
    text('precision',formatPct(m.precision));
    text('latency',m.medianMs===null?'—':Math.round(m.medianMs)+' ms');
  }
  function addCell(tr,value){
    var td=document.createElement('td');td.textContent=String(value);tr.appendChild(td);return td;
  }
  // Keep unchanged rows/options mounted. Normal BEGIN appends one row;
  // evidence and END replace only the affected row and option.
  var renderedTrials=[], ledgerInitialized=false;
  function redrawTrials(){
    if(!ledgerInitialized || renderedTrials.length>trials.length){
      ui.trialRows.replaceChildren();
      ui.trialSelect.replaceChildren(option('','Select a trial…'));
      renderedTrials=[];ledgerInitialized=true;
    }
    if(!trials.length){
      if(!ui.trialRows.firstChild){
        var empty=document.createElement('tr'),cell=document.createElement('td');
        cell.colSpan=7;cell.className='empty';
        cell.textContent='No trials yet. Connect an emitter or import a trial CSV.';
        empty.appendChild(cell);ui.trialRows.appendChild(empty);
      }
    }else if(!renderedTrials.length){
      ui.trialRows.replaceChildren();
    }
    trials.forEach(function(t,i){
      var status=core.status(t,catalog),why=core.pendingReason(t,catalog);
      var name=catalog[t.id]?core.signalName(catalog[t.id]):'Unknown device';
      var expected=(catalog[t.id]||{}).expected||'Unknown';
      var signature=JSON.stringify([name,t.id,expected,t.observed,t.emission,t.window,status,why,t.latency_ms]);
      var prior=renderedTrials[i];
      if(prior && prior.signature===signature)return;
      var row=document.createElement('tr');
      row.addEventListener('click',function(){ui.trialSelect.value=String(i);selectTrial();});
      addCell(row,name+'\n'+t.id);
      addCell(row,expected);
      addCell(row,t.observed||'—');addCell(row,t.emission||'—');addCell(row,t.window||'—');
      var td=document.createElement('td'),badge=document.createElement('span');
      badge.className='result '+status;badge.textContent=status;td.appendChild(badge);
      if(why){
        var reason=document.createElement('div');
        reason.className='result-reason';reason.textContent=why;td.appendChild(reason);
        row.title=why;
      }
      row.appendChild(td);
      addCell(row,t.latency_ms?String(t.latency_ms)+' ms':'—');
      var opt=option(String(i),String(i+1)+' · '+(catalog[t.id]?name:t.id)+' ['+t.id+'] · '+status);
      if(prior){
        prior.row.replaceWith(row);
        if(prior.opt.textContent!==opt.textContent)prior.opt.replaceWith(opt);
        else opt=prior.opt;
      }else{
        ui.trialRows.appendChild(row);ui.trialSelect.appendChild(opt);
      }
      renderedTrials[i]={signature:signature,row:row,opt:opt};
    });
    refreshMetric();
    ui.trialSelect.value=selectedTrial>=0 && selectedTrial<trials.length?String(selectedTrial):'';
    updateButtons();
  }
  function selectTrial(){
    var v=ui.trialSelect.value;selectedTrial=v===''?-1:Number(v);
    var t=trials[selectedTrial];
    if(!t){
      text('trialDetails','Select a TRUTH BEGIN trial or import existing CSV records.');
      ui.emissionStatus.value='';ui.emissionStatus.disabled=true;
      ui.listenWindow.value='';ui.observed.value='';
      ui.latencyMs.value='';ui.evidenceNotes.value='';
    }else{
      text('trialDetails',(catalog[t.id]?core.signalName(catalog[t.id]):'Unknown device')+
        '\nCASE: '+t.id+' · expected '+((catalog[t.id]||{}).expected||'UNKNOWN')+
        '\nEmitter sequence: '+(t.seq==null?'Imported':t.seq)+
        '\nEmitter result: '+(t.emission||'pending')+
        '\nReceiver: '+(t._autoHit ? 'AUTO MATCH '+t._autoHit.observed+
            ' at '+t._autoHit.mac+' (new exact-MAC LOG entry)' :
            t._autoCandidate ? 'ACTUAL '+t._autoCandidate.observed+
              ' at '+t._autoCandidate.mac+' (unverified repeat/baseline; NOT SCORED)' :
            t._baseline ? 'Watching for new exact-MAC LOG entry' :
            'No baseline; exact-MAC sightings will be marked unverified')+
        '\nNo automatic NONE is inferred from absent entries.');
      ui.emissionStatus.value=t.emission==='ok'||t.emission==='failed'?t.emission:'';
      // Live serial attempts can only be successful after an actual
      // matched TRUTH END. Manual 'ok' is permitted only for imported CSV.
      ui.emissionStatus.disabled=t.seq!=null;
      ui.listenWindow.value=t.window||'';
      ui.observed.value=t.observed||'';
      ui.latencyMs.value=t.latency_ms||'';
      ui.evidenceNotes.value=t.notes||'';
    }
    if(t && core.status(t,catalog)==='UNTESTED' && t.observed){
      text('observationNotice','Receiver result recorded: '+t.observed+
        '. '+core.pendingReason(t,catalog));
    }
    updateButtons();
  }
  function updateButtons(){
    var connected=!!devices.emitter.port && !opening.emitter;
    var eBusy=opening.emitter;
    ui.emitState.textContent=connected?'CONNECTED · '+devices.emitter.baud.toLocaleString('en-US'):eBusy?'CONNECTING':'DISCONNECTED';
    ui.emitState.classList.toggle('connected',connected);
    ui.emitConnect.disabled=connected||eBusy;
    ui.emitDisconnect.disabled=!connected||eBusy;
    var receiver=!!devices.receiver.port && !opening.receiver;
    ui.recvState.textContent=receiver?'CONNECTED · '+devices.receiver.baud.toLocaleString('en-US'):
      opening.receiver?'CONNECTING':'DISCONNECTED';
    ui.recvState.classList.toggle('connected',receiver);
    ui.recvConnect.disabled=receiver||opening.receiver;
    ui.recvDisconnect.disabled=!receiver||opening.receiver;
    ui.receiverBaud.disabled=receiver||opening.receiver;
    ui.receiverLibrary.disabled=trials.length>0 || batch.active || startingRun || transmitting || preparingBatch;
    ui.pollNow.disabled=!receiver;
    var duration=Number(ui.duration.value);
    ui.runCase.disabled=!connected||batch.active||preparingBatch||startingRun||awaitingBegin||transmitting||
      !catalog[ui.caseSelect.value]||!ui.authorization.checked||
      !Number.isInteger(duration)||duration<3||duration>30;
    ui.runCase.textContent=startingRun?'Preparing receiver…':
      awaitingBegin?'Waiting for emitter…':
      transmitting?'Transmitting…':'Run selected case';
    ui.applyShas.disabled=!(validSha(ui.receiverSha.value)&&validSha(ui.emitterSha.value));
    ui.stopCase.disabled=!connected;
    updateBatchUi();
    ui.saveObservation.disabled=!(selectedTrial>=0 && trials[selectedTrial]);
    ui.clearTrials.disabled=batch.active;
    ui.importCsv.disabled=batch.active;
    ui.exportHtml.disabled=!trials.length;
    desktopEvent('state',{
      emitterConnected:connected,
      receiverConnected:receiver,
      receiverBaud:devices.receiver.baud,batchActive:batch.active,
      testActive:batch.active||preparingBatch||startingRun||awaitingBegin||transmitting,
      transmitting:transmitting
    });
  }
  function updateBatchUi(){
    var ready=!!devices.emitter.port&&!!devices.receiver.port&&
      !opening.emitter&&!opening.receiver&&ui.authorization.checked&&
      !startingRun&&!awaitingBegin&&!transmitting&&cases.length===459;
    var duration=Number(ui.batchDuration.value),gap=Number(ui.batchGap.value);
    var valid=Number.isInteger(duration)&&duration>=3&&duration<=30&&
      Number.isInteger(gap)&&gap>=3&&gap<=30;
    ui.batchStart.disabled=batch.active||preparingBatch||!ready||!valid;
    ui.batchStop.disabled=!batch.active;
    ui.batchPause.disabled=!batch.active;
    ui.batchPause.textContent=batch.paused?'Resume automation':batch.pauseRequested?'Pause requested…':'Pause after current case';
    ui.batchRestore.disabled=batch.active||preparingBatch||!ready||!checkpointAvailable;
    ['batchScope','batchDuration','batchGap','caseSelect','duration','caseSearch'].forEach(function(id){
      ui[id].disabled=batch.active;
    });
    ui.caseSearchClear.disabled=batch.active||preparingBatch||!ui.caseSearch.value;
    ui.batchProgress.max=batch.queue.length||cases.length||459;
    ui.batchProgress.value=batch.completed;
    text('batchCount',batch.completed+' / '+(batch.queue.length||cases.length||459)+
      ' completed · '+batch.failures+' failed attempts · '+
      batch.unverified+' unverified cases'+
      (batch.active?(batch.paused?' · PAUSED':batch.pauseRequested?' · PAUSING':' · RUNNING'):''));
    text('batchCurrent',batch.message);
  }
  function uniqueRunId(){
    // The existing Python scorer requires (run_id, receiver, case ID) unique.
    // Each repeated physical trial therefore receives its own run suffix.
    var base=ui.runId.value.trim()||'workbench-session';
    var index=trials.length+1;
    var id=base+'-trial-'+String(index).padStart(4,'0');
    while(trials.some(function(t){return t.run_id===id;})){
      index++;
      id=base+'-trial-'+String(index).padStart(4,'0');
    }
    return id;
  }
  function trialKey(t){
    return [t.run_id,t.receiver,t.id].join('\u0000');
  }
  function autoStatus(message) {
    text('autoLogState',message);
  }
  function matchedLog(message) {
    var d=devices.receiver;
    d.autoLog=(d.autoLog+message+'\n').slice(-9000);
    d.autoDirty=true;scheduleLogViews();
  }
  function logEvidenceSummary(t) {
    return ' USB LOG snapshots during run: '+(t._logSnapshots||0)+
      '; timeouts: '+(t._logTimeouts||0)+
      '; pre-run baseline: '+(t._baseline?'present':'missing')+'.';
  }
  function finishAutoMatch(t) {
    if(!t._autoHit || t._autoCandidate || t._manual || t.emission!=='ok')return false;
    t.observed=t._autoHit.observed;
    t.window='complete'; // one independently observed hit is enough for a positive
    t.latency_ms=''; // the two device clocks are NOT synchronized
    t.notes='AUTO SquachWatch LOG: fresh exact MAC '+t._autoHit.mac+
      ', class '+t._autoHit.observed+', RSSI '+t._autoHit.rssi+
      ' dBm, hits '+t._autoHit.hits+', receiver snapshot '+new Date(t._autoHit.finishedAt).toISOString()+
      '. Emission END ok reported; receiver snapshot is a host-side '+
      'detection observation, not a synchronized first-hit timestamp. '+
      'Host-observed response bound: '+Math.max(0,t._autoHit.finishedAt-t._startedAt)+
      ' ms (includes BLE/Wi-Fi scan and USB LOG polling delay; NOT true RF latency).'+
      logEvidenceSummary(t);
    return true;
  }
  function onWatchSnapshot(snapshot) {
    var d=devices.receiver;
    d.lastSnapshot=snapshot;
    // LOG completion is evidence of transport availability, not automatic
    // proof that a receiver's Wi-Fi/BLE scanning was healthy.
    for(var j=trials.length-1;j>=0;j--){
      var active=trials[j];
      if(active._epoch===epoch && active._receiverSession===d.session &&
         active._startedAt && snapshot.requestedAt>=active._startedAt &&
         (!active._endedAt||snapshot.requestedAt<=active._endedAt+5000)){
        active._logSnapshots=(active._logSnapshots||0)+1;
        break;
      }
    }
    desktopEvent('snapshot',{rows:snapshot.rows.slice(0,20).map(function(r){
      return {type:r.type,mac:r.mac,rssi:r.rssi,hits:r.hits,state:r.state};
    }),rowCount:snapshot.rows.length,when:snapshot.finishedAt});
    autoStatus('AUTO LOG ACTIVE · '+snapshot.rows.length+' receiver rows · latest snapshot '+
      new Date(snapshot.finishedAt).toLocaleTimeString()+' · polling every 1.5 s');
    if(d.pending){
      var ready=d.pending;d.pending=null;
      clearTimeout(ready.timeout);
      ready.resolve(snapshot);
    }
    var change=false;
    for(var i=trials.length-1;i>=0;i--){
      var t=trials[i];
      if(t._epoch!==epoch || t._receiverSession!==d.session ||
         !t._mac || t._autoHit || t._manual ||
         t.emission==='failed')continue;
      if(t._endedAt && snapshot.requestedAt>t._endedAt+5000)continue;
      // A fresh pre-RUN baseline is mandatory for accuracy scoring, but
      // ACTUAL may show an unverified exact-MAC receiver observation when
      // the pre-test LOG baseline was temporarily unavailable.
      var usableBaseline=t._baseline &&
        t._baseline.finishedAt<=t._startedAt &&
        t._startedAt-t._baseline.finishedAt<=5000;
      var verifiedHit=usableBaseline?
        core.matchWatchDetection(t,t._baseline,snapshot):null;
      // Even a previously seen MAC is an ACTUAL receiver classification;
      // it just cannot prove a *new* detection in this run. Preserve the
      // observation as UNVERIFIED instead of showing a blank ACTUAL cell.
      var hit=verifiedHit||core.findUnverifiedWatchObservation(t,snapshot);
      if(!hit)continue;
      if(hit.ambiguous){
        autoStatus('AMBIGUOUS: '+hit.mac+
          ' appeared under multiple receiver classifications; inspect LOG manually.');
        continue;
      }
      var verified=!!verifiedHit;
      if(verified){
        // A provisional stale-MAC sighting is not terminal evidence. When a
        // later LOG snapshot proves reacquisition (hit count rose relative
        // to a valid pre-RUN baseline), upgrade this same trial to verified.
        // Clear the provisional flag before finishAutoMatch() checks it.
        t._autoCandidate=null;
        // Receiver evidence is reported to the *transmitter* handheld only
        // after exact-MAC fresh-baseline matching; UI labels it PC-reported.
        const classification=String(hit.observed||'UNKNOWN').toUpperCase()
          .replace(/[^A-Z0-9_-]/g,'_').slice(0,27);
        const rssi=Number.isFinite(Number(hit.rssi))?
          Math.max(-127,Math.min(20,Math.round(Number(hit.rssi)))):0;
        if(devices.emitter.port && /^[A-Z0-9_-]{2,59}$/.test(t.id))
          void sendEmitter('RX RESULT '+t.id+' '+classification+' '+rssi+' VERIFIED');
        t._autoHit=hit;
        t.observed=hit.observed;
        t.notes='SquachWatch matched '+hit.mac+' as '+hit.observed+
          ' in a new exact-MAC LOG entry (possibly gone after TX). '+
          'Awaiting successful emitter END for scoring.';
        if(t.emission==='ok')finishAutoMatch(t);
      }else{
        // Preserve the first provisional observation. Continue examining
        // later snapshots for verified reacquisition instead of repeatedly
        // overwriting the trial with the unchanged historical LOG row.
        if(t._autoCandidate)continue;
        // This MAC was classified by the receiver, but without a baseline
        // it might predate RUN. Show ACTUAL without manufacturing a TP.
        t._autoCandidate=hit;
        t.observed=hit.observed;
        t.window=''; // no verified pre-RUN listening baseline
        t.notes='UNVERIFIED SquachWatch LOG: exact MAC '+hit.mac+
          ' classified '+hit.observed+', RSSI '+hit.rssi+
          ' dBm, state '+hit.state+'; '+(usableBaseline?
            'entry already existed in the baseline without proof of a new hit. ':
            'pre-test LOG baseline unavailable. ')+
          'Receiver classification observed, but this run is NOT scored.'+
          logEvidenceSummary(t);
      }
      matchedLog(new Date(hit.finishedAt).toLocaleTimeString()+
        '  '+t.id+'  ACTUAL '+hit.observed+'  MAC '+hit.mac+
        '  '+hit.rssi+' dBm  '+(verified?
          (t.emission==='ok'?core.status(t,catalog):'WAIT END'):
          'UNVERIFIED — NOT SCORED'));
      change=true;
      break; // one exact-MAC receiver sighting belongs to one active test
    }
    if(change){
      redrawTrials();selectTrial();
      notice('SquachWatch LOG classification populated ACTUAL. '+
        'Only a verified baseline plus emitter END allows accuracy scoring.',false);
    }else if(trials.length){
      // Distinguish a parser/polling issue from SquachWatch correctly
      // identifying some OTHER device in the same category. Never turn
      // category-only correlation into an automatic benchmark result.
      var current=trials[trials.length-1];
      if(current._epoch===epoch && current._receiverSession===d.session &&
         current._mac && !current._autoHit && !current._autoCandidate &&
         snapshot.requestedAt>=current._startedAt &&
         (!current._endedAt||snapshot.requestedAt<=current._endedAt+5000)){
        var expected=(catalog[current.id]||{}).expected;
        var other=(snapshot.rows||[]).filter(function(r){
          return expected && expected!=='NONE' && r.type===expected &&
            r.mac!==current._mac && r.state!=='KEPT';
        });
        if(other.length){
          autoStatus('SquachWatch LOG has '+expected+' detections, but none '+
            'matched this test MAC '+current._mac+'. ACTUAL stays blank '+
            'until an attributable receiver entry is received. '+
            'Review LOG MACs and SquachEmit TRUTH.');
        }else{
          autoStatus('SquachWatch LOG received ('+snapshot.rows.length+
            ' rows); waiting for test MAC '+current._mac+
            '. ACTUAL is not inferred from a category counter or screen alert.');
        }
      }
    }
  }
  function onWatchLine(line) {
    var d=devices.receiver;
    var snapshot=d.parser.read(line,Date.now());
    if(snapshot)onWatchSnapshot(snapshot);
  }
  function stopWatchPolling() {
    var d=devices.receiver;
    if(d.pollTimer!==null){clearInterval(d.pollTimer);d.pollTimer=null;}
    d.parser.cancel();
    if(d.pending){
      var pending=d.pending;d.pending=null;
      if(pending.timeout!==null)clearTimeout(pending.timeout);
      if(pending.queueTimeout!==null)clearTimeout(pending.queueTimeout);
      pending.resolve(null);
    }
    d.lastSnapshot=null;
    d.preRun=null;
    autoStatus('Receiver LOG polling stopped. Reconnect SquachWatch to resume automatic matching.');
  }
  function sendReceiver(command,beforeWrite){
    // A single write queue is shared by 1.5s LOG polling and desktop controls.
    // A LOG parser must begin only when the command REACHES this queue, not
    // when it is requested; otherwise an older response can be misattributed
    // to a later RF test while a USB write is still queued.
    var d=devices.receiver,port=d.port;
    var task=receiverWrites.then(async function(){
      if(!port||d.port!==port||!port.writable)return false;
      var writer=null;
      try{
        writer=port.writable.getWriter();
        if(beforeWrite&&!beforeWrite())return false;
        await writer.write(new TextEncoder().encode(command+'\n'));
        if(command!=='LOG')append('receiver','> '+command+'\n');
        return true;
      }catch(e){
        autoStatus('SquachWatch command failed: '+e.message);
        return false;
      }finally{if(writer)try{writer.releaseLock();}catch(_){}}
    });
    receiverWrites=task.then(function(){},function(){});
    return task;
  }
  async function requestWatchSnapshot() {
    var d=devices.receiver,port=d.port,session=d.session;
    if(!port||!port.writable||receiverMirror||receiverNative)return null;
    if(d.pending)return d.pending.promise;
    // Reserve this poll now, but leave the parser idle until the LOG command
    // is about to enter the serial writer. Any old rows in the queue are not
    // evidence from this request.
    var pending={promise:null,resolve:null,timeout:null,queueTimeout:null};
    pending.promise=new Promise(function(resolve){pending.resolve=resolve;});
    d.pending=pending;
    // A blocked USB writer must not leave LOG preflight pending forever.
    // A cancelled poll will not transmit when the queue eventually advances.
    pending.queueTimeout=setTimeout(function(){
      if(d.pending===pending){
        d.pending=null;d.parser.cancel();
        // Prevent a permanently blocked USB writer from accumulating another
        // abandoned LOG task every polling interval.
        if(d.pollTimer!==null){clearInterval(d.pollTimer);d.pollTimer=null;}
        autoStatus('LOG USB write queue timed out. Polling paused; reconnect receiver USB before scoring.');
        pending.resolve(null);
      }
    },3800);
    function failLogRequest(e){
      if(d.pending!==pending)return; // already cancelled or superseded
      d.pending=null;d.parser.cancel();
      if(pending.timeout!==null)clearTimeout(pending.timeout);
      if(pending.queueTimeout!==null)clearTimeout(pending.queueTimeout);
      pending.resolve(null);
      autoStatus('Cannot request LOG from SquachWatch: '+e.message);
    }
    // Never await the writer queue before returning the pending promise:
    // the independent queue watchdog must resolve callers even if a previous
    // USB writer hangs and does not release the serial port.
    try{
      void sendReceiver('LOG',function(){
        if(d.pending!==pending||d.port!==port||d.session!==session||
           receiverMirror||receiverNative)return false;
        if(pending.queueTimeout!==null){
          clearTimeout(pending.queueTimeout);pending.queueTimeout=null;
        }
        var requestedAt=Date.now();
        if(!d.parser.start(requestedAt))return false;
        pending.timeout=setTimeout(function(){
          if(d.pending===pending){
            d.pending=null;d.parser.cancel();
            autoStatus('LOG response timed out. Confirm SquachWatch serial baud and connection.');
            for(var n=trials.length-1;n>=0;n--){
              var t=trials[n];
              if(t._epoch===epoch && t._receiverSession===d.session &&
                 t._startedAt && Date.now()>=t._startedAt &&
                 (!t._endedAt||Date.now()<=t._endedAt+5000)){
                t._logTimeouts=(t._logTimeouts||0)+1;
                break;
              }
            }
            pending.resolve(null);
          }
        },3800);
        return true;
      }).then(function(sent){
        if(!sent)failLogRequest(new Error('USB LOG write did not complete'));
      },failLogRequest);
    }catch(e){failLogRequest(e);}
    return pending.promise;
  }
  function startWatchPolling() {
    var d=devices.receiver;
    stopWatchPolling();
    // Explicitly connected port is the only trigger. No radio commands here.
    autoStatus('Connected. Requesting the initial SquachWatch LOG baseline…');
    if(!receiverMirror&&!receiverNative)void requestWatchSnapshot();
    d.pollTimer=setInterval(function(){
      if(d.port && !d.pending && !receiverMirror && !receiverNative)void requestWatchSnapshot();
    },1500);
  }

  // SquachWatch LCD and structured detection LOG share one receiver USB pipe.
  // When a user starts RF testing, switch to genuine LOG automatically.
  // SquachEmit's independent USB LCD remains untouched.
  async function pauseReceiverMirrorForDetection(){
    if(!receiverMirror&&!receiverNative)return true;
    const wasMirror=receiverMirror,wasNative=receiverNative;
    desktopEvent('mirror-paused',{role:'receiver',
      reason:'SquachWatch USB display/telemetry paused for exact-MAC LOG evidence. '+
        'The independent SquachEmit view remains available.'});
    autoStatus('Pausing SquachWatch USB UI to restore exact-MAC LOG evidence...');
    // UI v2 (including STATE/COUNTS/LIST) shares the receiver serial link
    // with LOG. Never use a telemetry session as independent detection proof.
    const off=await sendReceiver(wasNative?'UI OFF':'MIRROR OFF');
    if(!off){
      autoStatus('Receiver UI stop command failed: RF may run unverified, '+
        'but detection scoring requires a verified LOG baseline.');
      return false;
    }
    receiverMirror=false;receiverNative=false;
    if(devices.receiver.port)startWatchPolling();
    autoStatus('Receiver USB UI paused; structured LOG polling restored.');
    return true;
  }

  var checkpointAvailable=false;
  function readBatchCheckpoint(){try{return runner.read(localStorage,cases.map(c=>c.id));}catch(_){return null;}}
  function refreshCheckpointAvailability(){checkpointAvailable=!!readBatchCheckpoint();}
  // Safe queue-only checkpoint; never stores radio consent or receiver observations.
  function saveBatchCheckpoint(){if(!batch.queue.length||batch.index>=batch.queue.length)return;
    try{runner.save(localStorage,batch);refreshCheckpointAvailability();}catch(_){checkpointAvailable=false;batch.message+='\nCheckpoint storage unavailable.';}}
  // All RF actions remain locally user initiated and are strictly serial.
  function clearBatchTimers(){
    if(batch.timer!==null){clearTimeout(batch.timer);batch.timer=null;}
    if(batch.endTimer!==null){clearTimeout(batch.endTimer);batch.endTimer=null;}
  }
  // Plain-language results for the trials this batch produced, misses first.
  function batchSummary(){
    var start=Number.isInteger(batch.trialStart)?batch.trialStart:trials.length;
    var queued=new Set((batch.queue||[]).map(function(c){return c&&c.id;}));
    var rows=trials.slice(start).filter(function(r){return queued.has(r.id);});
    if(!rows.length)return '';
    var m=core.score(rows,catalog),c=m.count;
    var expected=c.TP+c.FN+c.WRONG;
    var missed=rows.filter(function(r){var st=core.status(r,catalog);return st==='FN'||st==='WRONG';})
      .map(function(r){return r.id;});
    var falseAlarms=rows.filter(function(r){return core.status(r,catalog)==='FP';})
      .map(function(r){return r.id;});
    var text='\nRESULTS: detected '+c.TP+' of '+expected+' expected'+
      ' · '+c.FP+' false alarm'+(c.FP===1?'':'s')+
      ' · '+c.WRONG+' wrong class · '+c.TN+' correctly quiet'+
      ' · '+(c.UNTESTED+c.EXCLUDED)+' not scored (need receiver evidence).';
    if(missed.length)text+='\nMissed / wrong: '+missed.slice(0,12).join(', ')+
      (missed.length>12?' (+'+(missed.length-12)+' more)':'');
    if(falseAlarms.length)text+='\nFalse alarms: '+falseAlarms.slice(0,12).join(', ')+
      (falseAlarms.length>12?' (+'+(falseAlarms.length-12)+' more)':'');
    return text;
  }
  function endBatch(message,sendStop){
    if(!batch.active)return;
    message+=batchSummary();
    clearBatchTimers();
    if(batch.index>=batch.queue.length){runner.clear(localStorage);refreshCheckpointAvailability();}
    else saveBatchCheckpoint();
    batch.active=false;batch.paused=false;batch.pauseRequested=false;
    batch.current=null;batch.message=message;
    runToken++;devices.receiver.preRun=null;
    cancelRunAck();transmitting=false;
    if(sendStop&&devices.emitter.port)void sendEmitter('STOP');
    updateButtons();
    runProgress(message);
  }
  function startBatchStep(){
    if(!batch.active||batch.paused||batch.pauseRequested)return;
    if(!devices.emitter.port||!devices.receiver.port){
      endBatch('Automation stopped: device disconnected.',true);return;
    }
    if(batch.index>=batch.queue.length){
      endBatch('Automation complete: '+batch.completed+' / '+batch.queue.length+
        ' cases with confirmed SquachEmit TRUTH END; '+
        batch.failures+' failed attempts (including earlier retries); '+batch.unverified+
        ' unverified cases. Review receiver evidence and export CSV.',false);
      return;
    }
    var c=batch.queue[batch.index];
    // Automation can select every case irrespective of an earlier manual
    // search filter. Clear it once before stepping through the full queue.
    if(ui.caseSearch.value){ui.caseSearch.value='';renderCaseOptions();}
    batch.current={id:c.id,seq:null,begun:false,finished:false,noBaseline:false};
    saveBatchCheckpoint();
    ui.caseSelect.value=c.id;ui.duration.value=String(batch.duration);
    chooseCase();
    batch.message='CASE '+(batch.index+1)+' / '+batch.queue.length+
      '\n'+core.signalName(c)+'\n'+c.id+
      '\nSquachWatch expected: '+c.expected+'\n'+
      (batch.receiverLogUnavailable?'UNVERIFIED MODE: receiver LOG unsupported/unavailable':
        'Preparing receiver baseline…');
    updateBatchUi();
    void run(true);
  }
  function advanceBatch(reason,failed,requestStop){
    if(!batch.active||!batch.current)return;
    runToken++; // cancel stale asynchronous preflight before any next case
    var last=batch.current;
    if(last.finished)return;
    // Do not silently skip a test when the transmitter never confirms RUN,
    // reports an error, or fails to finish. The CSV is created from actual
    // TRUTH records, whereas the queue index represents attempted cases.
    // Advancing on failure previously made "459 complete" possible with
    // substantially fewer transmitted trials in the exported CSV.
    if(failed){
      batch.failures++;
      endBatch('AUTOMATION HALTED at case '+(batch.index+1)+' / '+
        batch.queue.length+' ('+last.id+'): '+reason+
        '. This signal is NOT counted as complete. The checkpoint retains '+
        'this case for an explicit retry after checking the transmitter. '+
        'Export the trial CSV before resuming.',true);
      return;
    }
    last.finished=true;
    if(batch.endTimer!==null){clearTimeout(batch.endTimer);batch.endTimer=null;}
    if(!last.verifiedReceiver)batch.unverified++;
    batch.evidenceRetryIndex=-1;
    batch.completed++;batch.index++;batch.current=null;
    saveBatchCheckpoint();
    // Missing BEGIN/END is not evidence that RF was never on. Request an
    // explicit STOP and allow a longer cool-off before moving on.
    if(requestStop && devices.emitter.port)void sendEmitter('STOP');
    transmitting=false;cancelRunAck();devices.receiver.preRun=null;
    batch.message='CASE '+batch.completed+' / '+batch.queue.length+
      '\n'+core.signalName(catalog[last.id])+'\n'+last.id+
      '\n'+reason+'; continuing after safe cooldown. No receiver result inferred.';
    updateButtons();
    if(batch.pauseRequested){
      batch.paused=true;batch.pauseRequested=false;
      batch.message+='\\nPaused safely between cases. Resume requires a click.';
      updateBatchUi();return;
    }
    batch.timer=setTimeout(function(){
      batch.timer=null;
      if(!batch.active)return;
      if(!devices.emitter.port||!devices.receiver.port){
        endBatch('Automation stopped: a USB device disconnected.',false);return;
      }
      // A stale in-flight preflight is invalidated before starting next.
      runToken++;startingRun=false;awaitingBegin=false;transmitting=false;
      startBatchStep();
    },Math.max(batch.gap,requestStop?8:3)*1000);
  }
  function onBatchTruth(event){
    if(!batch.active||!batch.current||event.id!==batch.current.id)return;
    var current=batch.current;
    if(event.event==='BEGIN'){
      if(current.begun)return;
      current.begun=true;current.seq=event.seq;
      batch.message='CASE '+(batch.index+1)+' / '+batch.queue.length+
        '\n'+core.signalName(catalog[event.id])+'\n'+event.id+
        '\nTRUTH BEGIN confirmed. Waiting for TRUTH END.';
      if(batch.endTimer!==null)clearTimeout(batch.endTimer);
      batch.endTimer=setTimeout(function(){
        if(batch.active&&batch.current===current&&!current.finished)
          advanceBatch('No transmitter TRUTH END (timed out)',true,true);
      },(batch.duration+20)*1000);
      updateBatchUi();return;
    }
    if(event.event!=='END'&&event.event!=='ERROR')return;
    if(current.finished||current.settling||(current.begun&&current.seq!==event.seq)||
       (!current.begun&&event.event!=='ERROR'))return;
    if(event.event!=='END'||event.status!=='ok'){
      advanceBatch('Transmitter '+event.event+' '+(event.status||'unknown'),true,false);return;
    }
    current.settling=true;
    if(batch.endTimer!==null){clearTimeout(batch.endTimer);batch.endTimer=null;}
    const trial=trials.slice().reverse().find(t=>t._epoch===epoch&&
      t.id===event.id&&t.seq===event.seq&&t.emission==='ok');
    function finishEvidence(){
      if(!batch.active||batch.current!==current)return;
      current.verifiedReceiver=!!(trial&&core.status(trial,catalog)!=='UNTESTED'&&
        core.status(trial,catalog)!=='EXCLUDED');
      // Retry incomplete LOG transport or a positive case without a verified
      // exact-MAC hit, even when LOG snapshots arrived normally. Never infer
      // NONE from silence and never replace the original trial in the ledger.
      const missingTransport=!!(trial&&(!trial._baseline||!trial._logSnapshots));
      const expected=(catalog[current.id]||{}).expected;
      const missingPositive=!!(expected&&expected!=='NONE'&&(!trial||!trial._autoHit));
      if(!batch.receiverLogUnavailable&&!current.verifiedReceiver&&(missingTransport||missingPositive)&&
         batch.evidenceRetryIndex!==batch.index&&!batch.pauseRequested&&
         devices.emitter.port&&devices.receiver.port&&ui.authorization.checked){
        batch.evidenceRetryIndex=batch.index;
        batch.current=null;devices.receiver.preRun=null;
        batch.message=(missingTransport?'Incomplete receiver LOG for ':'No verified exact-MAC detection for ')+current.id+
          '; retrying once after cooldown. Original trial retained.';
        updateButtons();
        batch.timer=setTimeout(function(){
          batch.timer=null;
          if(batch.active&&!batch.paused)startBatchStep();
        },Math.max(batch.gap,3)*1000);
        return;
      }
      advanceBatch('Transmitter END ok'+(current.verifiedReceiver?
        '; receiver verified':'; receiver UNTESTED'),false,false);
    }
    if(batch.receiverLogUnavailable||(trial&&trial._autoHit)){
      finishEvidence();return;
    }
    batch.message='Transmitter END ok; collecting final receiver LOG evidence…';
    updateBatchUi();
    // Keep the current case open through the existing five-second evidence
    // window. Do not start another case while an old response can arrive.
    batch.endTimer=setTimeout(function(){
      batch.endTimer=null;finishEvidence();
    },5000);
  }
  async function startBatch(){
    if(preparingBatch||batch.active||startingRun||awaitingBegin||transmitting||
       !devices.emitter.port||!devices.receiver.port||!ui.authorization.checked)return;
    const duration=Number(ui.batchDuration.value),gap=Number(ui.batchGap.value);
    if(!Number.isInteger(duration)||duration<3||duration>30||
       !Number.isInteger(gap)||gap<3||gap>30)return;
    if(ui.batchScope.value==='unverified' &&
       (!validSha(ui.receiverSha.value)||!validSha(ui.emitterSha.value))){
      batch.message='Receiver-unverified retest requires both firmware SHAs, so results '+
        'from a different receiver or firmware are not silently excluded.';
      updateBatchUi();return;
    }
    if((ui.batchScope.value==='missing'||ui.batchScope.value==='unverified') && !trials.length){
      batch.message='Import your previous trial CSV first. Remaining cases '+
        'are calculated only from observed successful transmitter END events.';
      updateBatchUi();return;
    }
    const queue=ui.batchScope.value==='missing' ?
      core.remainingEmitterPlan(cases,trials):
      ui.batchScope.value==='unverified' ? core.receiverRetestPlan(cases,trials,{receiver:ui.receiverBoard.value,
        receiverSha:ui.receiverSha.value.trim(),emitterSha:ui.emitterSha.value.trim()}) :
      core.batchPlan(cases,ui.batchScope.value);
    if(!queue.length){
      batch.message='No remaining cases in the selected scope. Check imported CSV.';
      updateBatchUi();return;
    }
    if(ui.batchScope.value==='unverified' && !window.confirm(
      'Retest '+queue.length+' cases without a prior complete verified receiver observation. '+
      'This includes cases with successful emission but missing receiver proof.'))return;
    if(ui.batchScope.value==='missing' && !window.confirm(
      'Run '+queue.length+' remaining transmitter cases out of '+cases.length+
      '? This omits case IDs with recorded TRUTH END ok from the current/imported '+
      'ledger, regardless of the receiver label. Confirm the imported CSV was '+
      'captured with the intended SquachEmit firmware and hardware. Receiver '+
      'detection results are not inferred.'))return;
    preparingBatch=true;
    batch.receiverLogUnavailable=false;
    const token=runToken;
    updateBatchUi();
    try{
      const supported=await probeEmitterCatalog();
      if(!supported){batch.message='Connected emitter LIST unavailable; no RF sent.';updateBatchUi();return;}
      if(emitterBuildSha && ui.emitterSha.value.trim() &&
          ui.emitterSha.value.trim().toLowerCase()!==emitterBuildSha){
        batch.message='Emitter SHA does not match connected firmware; no RF started.';
        notice(batch.message,true);updateBatchUi();return;
      }
      const missing=queue.filter(c=>!supported.has(c.id));
      if(missing.length){
        batch.message='Firmware catalog mismatch: connected transmitter supports '+supported.size+
          ' IDs; unsupported selected cases: '+missing.map(c=>c.id).join(', ')+
          '. Flash matching LAB firmware before running this scope.';
        notice(batch.message,true);updateBatchUi();return;
      }
      var mirrorReady=await pauseReceiverMirrorForDetection();
      if(!mirrorReady){
        if(!window.confirm('SquachWatch mirror could not be paused. '+
          'Its LOG data cannot be independently verified. Run the selected '+
          'transmitter test sequence UNVERIFIED instead? No receiver PASS/FAIL '+
          'will be inferred. Click Cancel to leave all RF transmissions off.'))return;
        batch.receiverLogUnavailable=true;
        stopWatchPolling();
      }
      if(token!==runToken||!devices.emitter.port||!devices.receiver.port)return;
      let snapshot=batch.receiverLogUnavailable?null:devices.receiver.lastSnapshot;
      if(!batch.receiverLogUnavailable && (!snapshot||Date.now()-snapshot.finishedAt>5000)){
        batch.message='Requesting a fresh receiver LOG baseline after mirror pause...';
        updateBatchUi();
        let timer=null;
        try{
          snapshot=await Promise.race([
            requestWatchSnapshot(),
            new Promise(function(resolve){timer=setTimeout(function(){resolve(null);},4200);})
          ]);
        }finally{if(timer!==null)clearTimeout(timer);}
        if(!snapshot){
          batch.message='SquachWatch USB is connected but no valid structured LOG '+
            'snapshot arrived. Check baud and receiver firmware LOG command support.';
          updateBatchUi();
          if(!window.confirm(batch.message+' Continue as TRANSMITTER-ONLY / '+
            'UNVERIFIED batch? RF signals will transmit but receiver PASS/FAIL '+
            'cannot be scored. Click Cancel to leave all transmitters idle.'))return;
          batch.receiverLogUnavailable=true;
          stopWatchPolling();
        }
      }
      if(token!==runToken||!devices.emitter.port||!devices.receiver.port)return;
      if(queue.some(function(c){return c.id.startsWith('OUI-');}) &&
         !window.confirm('This queue contains synthetic manufacturer Wi-Fi MAC/OUI tests.'+
           ' These are NOT genuine drones or Remote ID. Confirm controlled, authorized RF testing?'))return;
      if(!window.confirm('Run '+queue.length+' signals sequentially while attended?'+
        ' STOP cancels the remaining tests. Export the CSV to save results.'))return;
      clearBatchTimers();
      batch.queue=queue;batch.index=0;batch.completed=0;batch.failures=0;batch.unverified=0;batch.evidenceRetryIndex=-1;
      batch.duration=duration;batch.gap=gap;batch.active=true;batch.current=null;
      batch.trialStart=trials.length; // summary covers this run's trials only
      batch.paused=false;batch.pauseRequested=false;saveBatchCheckpoint();
      if(batch.receiverLogUnavailable){
        batch.message='UNVERIFIED TRANSMITTER-ONLY MODE. Receiver LOG is unavailable. '+
          'Check each detection on SquachWatch manually; exported trials remain UNTESTED.';
        autoStatus(batch.message);
      }
      startBatchStep();
    }finally{preparingBatch=false;updateBatchUi();}
  }
  function recordEmitter(line){
    var event=core.parseTruth(line);
    if(!event || !catalog[event.id])return;
    desktopEvent('truth',{event:event.event,id:event.id,expected:event.expected,
      name:core.signalName(catalog[event.id]),status:event.status,seq:event.seq});
    if(event.event==='BEGIN'){
      if(trials.some(function(t){return t.seq===event.seq&&t.id===event.id&&
        t._epoch===epoch;}))return;
      var t=core.makeTrial(event,{
        runId:uniqueRunId(),receiver:ui.receiverBoard.value,
        receiverSha:ui.receiverSha.value,emitterSha:ui.emitterSha.value
      },catalog);
      cancelRunAck();
      transmitting=true;
      t._epoch=epoch;
      t._receiverSession=devices.receiver.port?devices.receiver.session:-1;
      t._mac=core.normalizeMac(event.mac);
      t._startedAt=Date.now();
      t._logSnapshots=0;t._logTimeouts=0;
      var receiver=devices.receiver;
      // UI-controlled runs have a dedicated LOG preflight baseline.
      // Externally started tests can use a recently completed poll.
      var ready=receiver.preRun;
      // A UI RUN with an explicitly missing baseline must NOT fall back to
      // an unrelated older snapshot, which could fabricate a match.
      t._baseline=(ready && ready.id===event.id &&
        ready.expiresAt>=t._startedAt ? ready.snapshot :
        !ready && receiver.lastSnapshot &&
        receiver.lastSnapshot.finishedAt<=t._startedAt &&
        t._startedAt-receiver.lastSnapshot.finishedAt<=5000 ?
        receiver.lastSnapshot : null);
      receiver.preRun=null;
      runProgress('TRANSMITTING confirmed by SquachEmit TRUTH BEGIN · '+event.id);
      trials.push(t);
      selectedTrial=trials.length-1;
      redrawTrials();selectTrial();
      notice('Emitter BEGIN '+event.id+' ('+(t._mac||'no MAC')+'). '+
        (t._baseline?'Automatic SquachWatch LOG correlation active.':
        'No fresh pre-test LOG baseline; verify any receiver detection manually.'),false);
    }else{
      var found=false;
      for(var i=trials.length-1;i>=0;i--){
        if(trials[i]._epoch!==epoch)continue;
        var provisionalNotes=trials[i]._autoCandidate?trials[i].notes:null;
        if(core.applyEnd(trials[i],event)){
          found=true;
          if(provisionalNotes){
            // A transmitter END is not proof that the receiver baseline
            // existed. Preserve the source and uncertainty in exported CSV.
            trials[i].notes=provisionalNotes+
              ' Emitter '+event.event+' '+(event.status||'unspecified')+'.';
          }
          trials[i]._endedAt=Date.now();
          if(trials[i].emission==='failed')trials[i].window='incomplete';
          if(finishAutoMatch(trials[i])){
            matchedLog(new Date().toLocaleTimeString()+'  '+trials[i].id+
              '  FINAL '+core.status(trials[i],catalog)+
              '  receiver '+trials[i].observed+' · emitter END ok');
          }else if(!provisionalNotes){
            trials[i].notes+=logEvidenceSummary(trials[i]);
          }
          break;
        }
      }
      if(event.event==='END'||event.event==='ERROR'){
        cancelRunAck();transmitting=false;
        runProgress('Emitter '+event.event+' ('+(event.status||'unknown')+
          '). '+(found?'Trial updated.':'No matching BEGIN record.'));
      }
      if(!found && event.event==='ERROR'){
        // Error without BEGIN is an actual recorded emission failure,
        // not an invented received detection.
        var row=core.makeTrial({event:'BEGIN',id:event.id,seq:event.seq,ms:event.ms},
          {runId:uniqueRunId(),receiver:ui.receiverBoard.value,
           receiverSha:ui.receiverSha.value,emitterSha:ui.emitterSha.value},catalog);
        row.emission='failed';row.window='incomplete';row._epoch=epoch;
        row.notes='Emitter reported ERROR before TRUTH BEGIN; exclude from RF accuracy.';
        trials.push(row);
        selectedTrial=trials.length-1;
      }
      redrawTrials();selectTrial();
      if(event.event==='END'&&event.status==='ok'&&
         devices.receiver.port&&!receiverMirror&&
         !(batch.active&&batch.receiverLogUnavailable)){
        // Explicit post-transmit snapshot: an RF hit may only reach the
        // receiver LOG near the end of an 8-second test. A row marked
        // "gone" is still useful evidence when it appeared after baseline.
        void requestWatchSnapshot();
      }
      notice('Emitter '+event.event+' ('+(event.status||'unspecified')+
        '). '+(trials[selectedTrial]&&trials[selectedTrial]._autoHit ?
        'SquachWatch exact-MAC detection also recorded.' :
        'Waiting for independent SquachWatch LOG detection; no automatic NONE.'),false);
    }
    onBatchTruth(event);
  }
  function consume(role,chunk){
    var d=devices[role];
    // A complete TFT screenshot can be more than 200 KB of serial data.
    // Split complete lines FIRST: trimming the aggregate chunk before
    // splitting discarded authentic MIRROR BEGIN/ROW lines on fast COM
    // ports and made the Windows screen remain blank.
    d.buffer+=chunk;
    var lines=d.buffer.split(/\r?\n/);
    d.buffer=lines.pop();
    if(d.buffer.length>20000){
      d.buffer='';
      append(role,'[serial line too long; discarded incomplete row]\n');
    }
    lines.forEach(function(line){
      if(role==='emitter'){
        const build=/^BUILD,SHA,([a-fA-F0-9]{40}|UNSTAMPED)$/.exec(line.trim());
        if(build){
          emitterBuildSha=build[1]==='UNSTAMPED'?null:build[1].toLowerCase();
          if(emitterBuildSha){
            if(!ui.emitterSha.value.trim())ui.emitterSha.value=emitterBuildSha;
            else if(ui.emitterSha.value.trim().toLowerCase()!==emitterBuildSha)
              notice('Emitter SHA mismatch: entered '+ui.emitterSha.value.trim()+
                ' but connected hardware reports '+emitterBuildSha+'. Correct SHA before scoring.',true);
          }
        }
      }
      if(role==='emitter' && emitterCatalogProbe){
        const footer=/^LIST_END,([0-9]{1,5}),([A-Fa-f0-9]{8})$/.exec(line.trim());
        if(footer){
          emitterCatalogProbe.footerCount=Number(footer[1]);
          emitterCatalogProbe.footerHash=footer[2].toUpperCase();
          emitterCatalogProbe.newProtocol=true;
        }
        if(/^CATALOG,[0-9]{1,5},[A-Fa-f0-9]{8}$/.test(line.trim()))
          emitterCatalogProbe.newProtocol=true;
        if(/^BUILD,SHA,/.test(line.trim()))
          emitterCatalogProbe.newProtocol=true;
        const match=/^CASE,([A-Z0-9_-]+),/.exec(line);
        if(match){
          emitterCatalogProbe.ids.add(match[1]);
          emitterCatalogProbe.lastLineAt=Date.now();
        }
      }
      if(desktopMode&&role==='receiver'&&line.startsWith('UI ')){
        // PR #233 receiver state telemetry is separate from LOG evidence.
        desktopEvent('receiver-ui',{role:role,line:line});
        return;
      }
      if(desktopMode&&role==='emitter'&&line.startsWith('UI ')){
        // Tiny canonical view-model records; PC does all drawing locally.
        desktopEvent('native-ui',{role:role,line:line});
        return;
      }
      if(desktopMode&&line.startsWith('MIRROR ')){
        // SquachWatch receiver still uses its legacy framebuffer mode.
        desktopEvent('mirror',{role:role,line:line});
        return;
      }
      append(role,line+'\n');
      if(role==='emitter')recordEmitter(line.trim());
      else onWatchLine(line.trim());
    });
  }
  async function readPort(role,port){
    var d=devices[role];
    var decoder=new TextDecoder('utf-8'),sliceStarted=performance.now();
    try{
      while(port.readable){
        var rd=port.readable.getReader();
        d.reader=rd;
        try{
          for(;;){
            var result=await rd.read();
            if(result.done)break;
            if(result.value)consume(role,decoder.decode(result.value,{stream:true}));
            // Yield to input/timers during sustained buffered serial reads.
            // All complete lines in each chunk have already been parsed in order.
            if(performance.now()-sliceStarted>=8){
              await new Promise(function(resolve){setTimeout(resolve,0);});
              sliceStarted=performance.now();
              if(d.port!==port)break;
            }
          }
        }finally{
          try{rd.releaseLock();}catch(_){}
          if(d.reader===rd)d.reader=null;
        }
        if(d.port!==port)break;
      }
    }catch(e){append(role,'\n[serial read stopped: '+e.message+']\n');}
    finally{
      if(d.port===port){
        if(batch.active)endBatch('Automation stopped: '+role+' serial read closed.',role==='receiver');
        if(role==='receiver'){receiverMirror=false;receiverNative=false;stopWatchPolling();}
        d.port=null;
        try{await port.close();}catch(_){}
        updateButtons();
      }
    }
  }
  // ---- Remembered ports: Connect reopens the last board without the
  // chooser when exactly one permitted, free port matches (core.choosePort).
  function portKey(role){return 'squachemit.workbench.port.'+role;}
  function savedPort(role){
    try{var v=JSON.parse(localStorage.getItem(portKey(role))||'null');
      return v&&Number.isInteger(v.usbVendorId)&&Number.isInteger(v.usbProductId)?v:null;}catch(_){return null;}
  }
  async function rememberedPort(role){
    if(!navigator.serial||!navigator.serial.getPorts)return null;
    var other=devices[role==='emitter'?'receiver':'emitter'].port;
    try{return core.choosePort(await navigator.serial.getPorts(),savedPort(role),other?[other]:[]);}
    catch(_){return null;}
  }
  async function refreshPortHints(){
    for(var role of ['emitter','receiver']){
      var known=!devices[role].port&&!!(await rememberedPort(role));
      var connectButton=role==='emitter'?ui.emitConnect:ui.recvConnect;
      var chooseButton=role==='emitter'?ui.emitChoose:ui.recvChoose;
      connectButton.textContent=known?'Reconnect':'Connect';
      chooseButton.hidden=!known;
    }
  }
  async function connect(role,forceChooser){
    if(opening[role]||devices[role].port)return;
    if(!window.isSecureContext || !navigator.serial){
      notice('Web Serial requires HTTPS/localhost and desktop Chrome or Edge.',true);return;
    }
    opening[role]=true;updateButtons();
    var port=null;
    try{
      port=forceChooser?null:await rememberedPort(role);
      if(!port)port=await navigator.serial.requestPort();
      var baud=role==='emitter'?devices.emitter.baud:Number(ui.receiverBaud.value);
      if(!Number.isSafeInteger(baud)||baud<300||baud>4000000)
        throw new Error('Unsupported baud rate.');
      await port.open({baudRate:baud});
      try{var info=core.portInfo(port);if(info)localStorage.setItem(portKey(role),JSON.stringify(info));}catch(_){}
      var d=devices[role];d.port=port;d.baud=baud;d.buffer='';
      if(role==='emitter'){
         epoch++;transmitting=false;cancelRunAck();
         emitterCatalogIds=null;emitterCatalogProbe=null;emitterBuildSha=null;
       }
      else d.session++;
      opening[role]=false;updateButtons();
      append(role,'\n[connected at '+baud+' baud; '+
        (role==='receiver'?'automatic LOG polling enabled':'no commands sent')+']\n');
      d.reading=readPort(role,port);
      if(role==='receiver')startWatchPolling();
    }catch(e){
      opening[role]=false;
      if(port)try{await port.close();}catch(_){}
      notice(role+' connection failed: '+e.message,true);
      updateButtons();
    }
    void refreshPortHints();
  }
  async function disconnect(role){
    var d=devices[role],p=d.port;
    if(!p)return;
    d.port=null;
    if(role==='receiver'){receiverMirror=false;receiverNative=false;}
    if(batch.active)endBatch('Automation stopped: '+role+' disconnected.',role==='receiver');
    if(role==='receiver')stopWatchPolling();
    if(role==='emitter'){
      emitterCatalogIds=null;emitterCatalogProbe=null;emitterBuildSha=null;
      runToken++;devices.receiver.preRun=null;
      transmitting=false;cancelRunAck();
      runProgress('Transmitter disconnected. Connect again to run a case.');
    }
    updateButtons();
    try{if(d.reader)await d.reader.cancel();}catch(_){}
    try{if(d.reading)await d.reading;}catch(_){}
    try{await p.close();}catch(_){}
    d.reader=null;d.reading=null;
    append(role,'\n[disconnected]\n');updateButtons();
    void refreshPortHints();
  }
  function sendEmitter(command){
    // Serialize STOP behind a pending RUN to avoid colliding writable locks.
    var port=devices.emitter.port;
    var pending=emitterWrites.then(async function(){
      if(!port||devices.emitter.port!==port||!port.writable){
        notice('Emitter disconnected; command not sent.',true);return false;
      }
      var writer=null;
      try{
        writer=port.writable.getWriter();
        await writer.write(new TextEncoder().encode(command+'\n'));
        append('emitter','> '+command+'\n');
        return true;
      }catch(e){notice('Serial write failed: '+e.message,true);return false;}
      finally{if(writer)try{writer.releaseLock();}catch(_){}}
    });
    emitterWrites=pending.then(function(){},function(){});
    return pending;
  }
  async function probeEmitterCatalog(){
    if(emitterCatalogIds)return emitterCatalogIds;
    if(!devices.emitter.port)return null;
    if(emitterCatalogProbe)return emitterCatalogProbe.promise;
    // Legacy and new firmware both provide LIST; never trust an entered SHA
    // as a substitute for real connected transmitter case capabilities.
    const probe={ids:new Set(),lastLineAt:0,promise:null,
      footerCount:null,footerHash:null,newProtocol:!!emitterBuildSha};
    emitterCatalogProbe=probe;
    probe.promise=(async function(){
      // New firmware reports its actual CI source SHA. Older versions will
      // ignore BUILD; LIST remains compatible with both catalog sizes.
      await sendEmitter('BUILD');
      await sendEmitter('CATALOG');
      if(!(await sendEmitter('LIST')))return null;
      const begun=Date.now();
      while(Date.now()-begun<8000){
        await new Promise(resolve=>setTimeout(resolve,125));
        if(emitterCatalogProbe!==probe||!devices.emitter.port)return null;
        if(probe.footerCount!==null){
          const hash=core.catalogHash(Array.from(probe.ids).map(id=>({id:id})));
          if(probe.ids.size!==probe.footerCount ||
             hash!==probe.footerHash){
            notice('Emitter LIST was incomplete/corrupt (count or hash mismatch); no RF sent.',true);
            return null;
          }
          emitterCatalogIds=new Set(probe.ids);
          return emitterCatalogIds;
        }
        if(!probe.newProtocol && probe.ids.size &&
           Date.now()-probe.lastLineAt>=800){
          // Previous SquachEmit firmware has no LIST_END trailer.
          emitterCatalogIds=new Set(probe.ids);
          return emitterCatalogIds;
        }
      }
      return null;
    })();
    try{return await probe.promise;}
    finally{if(emitterCatalogProbe===probe)emitterCatalogProbe=null;}
  }
  async function run(fromBatch){
    if((batch.active||preparingBatch)&&!fromBatch)return;
    if(fromBatch&&(!batch.active||!batch.current||batch.current.id!==ui.caseSelect.value))return;
    var c=catalog[ui.caseSelect.value],duration=Number(ui.duration.value);
    if(startingRun||awaitingBegin||transmitting||!c||!ui.authorization.checked||
       !Number.isInteger(duration)||duration<3||duration>30||!devices.emitter.port)return;
    startingRun=true;
    var token=++runToken;
    updateButtons();
    runProgress('Preparing to transmit '+c.id+'…');
    try{
      const supported=await probeEmitterCatalog();
      if(token!==runToken||!devices.emitter.port)return;
      if(emitterBuildSha && ui.emitterSha.value.trim() &&
          ui.emitterSha.value.trim().toLowerCase()!==emitterBuildSha){
        runProgress('Entered emitter SHA differs from connected firmware; no RF sent.');
        if(fromBatch)advanceBatch('Emitter SHA mismatch',true,true);
        return;
      }
      if(!supported||!supported.has(c.id)){
        runProgress(!supported?'Emitter LIST unavailable; no RF sent.':
          'Selected case is unsupported by connected emitter; no RF sent.');
        if(fromBatch)advanceBatch('Firmware catalog unsupported or unavailable',true,true);
        return;
      }
      var receiver=devices.receiver,baseline=null;
      // A receiver firmware lacking structured LOG cannot verify RF hits.
      // A user-approved transmitter-only batch skips repeated 3.8s LOG
      // timeouts, and explicitly denies any stale snapshot as a baseline.
      var noBatchLog=!!(fromBatch&&batch.receiverLogUnavailable);
      var receiverLogsReady=noBatchLog?false:await pauseReceiverMirrorForDetection();
      if(token!==runToken||!devices.emitter.port)return;
      if(receiver.port&&receiverLogsReady){
        var now=Date.now();
        // Reuse a complete fresh receiver poll if available; waiting for a
        // second LOG response was causing unnecessary delay and missed runs.
        if(receiver.lastSnapshot && receiver.lastSnapshot.finishedAt<=now &&
           now-receiver.lastSnapshot.finishedAt<=1800){
          baseline=receiver.lastSnapshot;
          runProgress('Using fresh SquachWatch baseline; sending RUN…');
        }else{
          runProgress('Refreshing SquachWatch LOG baseline (1.2s manual / 7.8s batch)…');
          var timer;
          try{
            baseline=await Promise.race([
              requestWatchSnapshot(),
              new Promise(function(resolve){
                timer=setTimeout(function(){resolve(null);},fromBatch?7800:1200);
              })
            ]);
          }finally{if(timer)clearTimeout(timer);}
          // One bounded recovery before giving up on this case's baseline.
          // This improves scoreability when the Freenove LOG response was
          // delayed by scanning/UI work. A retry never creates evidence.
          if(fromBatch && !baseline && token===runToken && receiver.port){
            runProgress('Receiver LOG baseline late; retrying once (max 3.8 seconds)…');
            baseline=await requestWatchSnapshot();
          }
        }
        if(token!==runToken || !devices.emitter.port)return;
        // An intermittent LOG timeout cannot halt a 459-signal suite.
        // The individual case remains UNTESTED unless independent receiver
        // evidence is subsequently captured with a complete baseline.
        if(fromBatch&&!baseline){
          if(batch.current)batch.current.noBaseline=true;
          batch.message='Receiver LOG temporarily unavailable for '+c.id+
            '. Sending test, but automatic scoring is disabled for this case.';
          updateBatchUi();
        }
        // Explicit null means auto-matching is disabled for this run. Never
        // prevent a valid user-requested RUN just because receiver LOG is late.
        receiver.preRun={id:c.id,snapshot:baseline,expiresAt:Date.now()+5000};
        if(!baseline){
          autoStatus('Receiver LOG baseline unavailable: RUN will be sent, but '+
            'its detection cannot be auto-scored without a fresh baseline.');
        }
      }else{
        receiver.preRun=noBatchLog?{id:c.id,snapshot:null,expiresAt:Date.now()+5000}:
          {id:c.id,snapshot:null,expiresAt:Date.now()+5000};
        if(fromBatch && batch.current)batch.current.noBaseline=true;
        if(receiver.port&&!receiverLogsReady)
          autoStatus('RUN permitted without verified LOG: receiver classification '+
            'remains UNTESTED without independent detection evidence.');
      }
      if(token!==runToken || !devices.emitter.port)return;
      runProgress('Sending RUN '+c.id+' '+duration+' to SquachEmit…');
      // Only TRUTH BEGIN establishes actual emitter acceptance, not a click.
      awaitingBegin=true;updateButtons();
      var sent=await sendEmitter('RUN '+c.id+' '+duration);
      if(token!==runToken)return;
      if(!sent){
        awaitingBegin=false;receiver.preRun=null;
        runProgress('RUN write failed. Check the emitter connection.');
        if(fromBatch)advanceBatch('RUN serial write failed',true,true);
        return;
      }
      // TRUTH BEGIN may already arrive while awaiting the serial write.
      if(awaitingBegin){
        runProgress('RUN sent to emitter. Waiting for TRUTH BEGIN confirmation…');
        runAwaitTimer=setTimeout(function(){
          if(token!==runToken || !awaitingBegin)return;
          awaitingBegin=false;
          runAwaitTimer=null;
          runProgress('RUN was sent but no TRUTH BEGIN arrived within 7 seconds. '+
            'Check SquachEmit serial log or try again; no transmission was confirmed.');
          if(fromBatch)advanceBatch('No TRUTH BEGIN within seven seconds',true,true);
          updateButtons();
        },7000);
      }
      notice('RUN command sent. '+(baseline?'Automatic receiver detection is armed.':
        'Receiver baseline unavailable: use manual detection verification.'),!baseline&&!!receiver.port);
    }finally{startingRun=false;updateButtons();}
  }
  function saveObservation(){
    var old=trials[selectedTrial];if(!old)return;
    var result=Object.assign({},old,{
      // Preserve the unique per-trial run ID rather than replacing it with
      // the session prefix when saving an observation.
      run_id:old.run_id,
      // Never relabel imported Freenove/CYD evidence or replace a
      // recorded firmware identity when the current form uses a different
      // board or SHA. Cross-device edits previously corrupted provenance.
      receiver:old.receiver||ui.receiverBoard.value,
      receiver_sha:old.receiver_sha||
        (old.receiver===ui.receiverBoard.value?ui.receiverSha.value.trim():''),
      emitter_sha:old.emitter_sha||ui.emitterSha.value.trim(),
      emission:old.seq==null?(ui.emissionStatus.value||old.emission):old.emission,
      window:ui.listenWindow.value||'',
      observed:ui.observed.value,latency_ms:ui.latencyMs.value.trim(),
      notes:ui.evidenceNotes.value.trim()
    });
    if(result.window==='complete'&&result.emission==='ok'&&
       result.observed==='NONE'){
      if(old._autoHit){
        text('observationNotice','Cannot set NONE: an attributable verified '+
          'exact-MAC receiver detection already exists for this trial.');
        return;
      }
      // Emitter-generated notes are NOT manual scan-health evidence.
      if(!/SCAN-VERIFIED:\s*.{20,}/i.test(result.notes)){
        text('observationNotice','To score NONE, append SCAN-VERIFIED: followed '+
          'by at least 20 characters of independent uninterrupted scan-window '+
          'evidence. An empty LOG alone does not qualify.');
        return;
      }
    }
    if(result.window==='complete'&&result.emission==='ok'&&!result.observed){
      text('observationNotice','Choose a receiver classification or NONE for a complete listening window.');return;
    }
    if(result.latency_ms){
      var ms=Number(result.latency_ms);
      if(!isFinite(ms)||ms<0||core.status(result,catalog)!=='TP'){
        text('observationNotice','Latency must be a nonnegative number on a true-positive trial with both firmware SHAs.');return;
      }
    }
    var key=trialKey(result);
    if(trials.some(function(t,i){return i!==selectedTrial&&trialKey(t)===key;})){
      text('observationNotice','Duplicate run ID / receiver / case: this CSV would be rejected by score_trials.py.');return;
    }
    result._manual=true; // future automated polling cannot overwrite a reviewed record
    trials[selectedTrial]=result;
    redrawTrials();selectTrial();
    var status=core.status(result,catalog);
    text('observationNotice',status+' — '+(status==='UNTESTED'?'Needs complete verified window, observation, successful emission and both SHAs.':status==='EXCLUDED'?'Excluded from detection accuracy.':'Recorded from your explicit receiver observation; not inferred from transmitter log.'));
  }
  function download(name,contents,mime){
    var blob=new Blob([contents],{type:mime||'text/csv;charset=utf-8'});
    var url=URL.createObjectURL(blob);
    var anchor=document.createElement('a');anchor.href=url;anchor.download=name;
    document.body.appendChild(anchor);anchor.click();anchor.remove();
    setTimeout(function(){URL.revokeObjectURL(url);},1000);
  }
  function applyReceiverLibrary(){
    if(trials.length || batch.active)throw Error('Export and clear the existing trial ledger before switching receiver libraries');
    if(!forkProfile || baseCases.length!==459)throw Error('Receiver catalog is not available');
    cases=core.receiverCatalog(baseCases,ui.receiverLibrary.value,forkProfile);
    cases.sort(function(a,b){return a.id.localeCompare(b.id);});
    catalog={};
    cases.forEach(function(c){catalog[c.id]=c;});
    addCategoryScopes();
    refreshCheckpointAvailability();
  }
  // "One device family" batch scopes, with live case counts.
  function addCategoryScopes(){
    var select=ui.batchScope;
    if(!select)return;
    var old=select.querySelector('optgroup[data-categories]');
    if(old)old.remove();
    var group=document.createElement('optgroup');
    group.label='One device family';
    group.setAttribute('data-categories','1');
    core.CATEGORIES.forEach(function(name,i){
      var n=core.batchPlan(cases,'cat:'+i).length;
      if(!n)return;
      var opt=document.createElement('option');
      opt.value='cat:'+i;opt.textContent=name+' ('+n+' cases)';
      group.appendChild(opt);
    });
    select.appendChild(group);
  }
  async function loadCases(){
    try{
      var response=await fetch('./cases.json',{cache:'no-store'});
      if(!response.ok)throw new Error('HTTP '+response.status);
      var data=await response.json();
      var forkResponse=await fetch('./fork_expectations.json',{cache:'no-store'});
      if(!forkResponse.ok)throw new Error('Missing source-pinned fork expectations (HTTP '+forkResponse.status+')');
      forkProfile=await forkResponse.json();
      if(forkProfile.schema!==1 || forkProfile.baseline_expected_source!=='tests/cases.json' ||
         !forkProfile.signature_blob_sha || Object.keys(forkProfile.overrides||{}).length!==19)
        throw new Error('Unexpected receiver fork expectation profile');
      if(!Array.isArray(data)||data.length!==459)
        throw new Error('Expected exactly 459 current firmware catalog cases');
      var ids=new Set();
      data.forEach(function(c){
        if(!c||typeof c.id!=='string'||ids.has(c.id)||
           !/^[A-Z0-9][A-Z0-9_-]{1,100}$/.test(c.id)||!c.expected)
          throw new Error('Invalid or duplicated case in catalog');
        core.signalName(c); // fail closed if device name is missing
        ids.add(c.id);
      });
      baseCases=data;
      applyReceiverLibrary();
      desktopEvent('catalog',{cases:cases});
      renderCaseOptions();
      var values=Array.from(new Set(cases.map(function(c){return c.expected;})
        .concat(['NONE','ALPR','CAMERA','DEAUTH','EVILTWIN','RING','AXON']))).sort();
      ui.observed.replaceChildren(option('','Not evaluated'));
      values.forEach(function(s){ui.observed.appendChild(option(s,s));});
      chooseCase();redrawTrials();updateBatchUi();
      notice('Loaded 459 synthetic test cases for '+ui.receiverLibrary.options[ui.receiverLibrary.selectedIndex].text+'. Nothing is transmitting.',false);
    }catch(e){
      notice('Catalog could not load: '+e.message+'. Run the published workbench site or the build-installer static output.',true);
      ui.caseSelect.replaceChildren(option('','Case catalog unavailable'));
      ui.caseSearch.disabled=true;
      ui.caseSearchClear.disabled=true;
      text('caseSearchStatus','Scenario search unavailable until catalog loads.');
    }
  }
  function applySessionShas(){
    var receiverSha=ui.receiverSha.value.trim();
    var emitterSha=ui.emitterSha.value.trim();
    if([receiverSha,emitterSha].some(function(v){return /^[a-f0-9]{64}$/i.test(v);})){
      text('shaNotice','Application SHA-256 checksum detected. Copy COMMIT from the firmware installer, not SHA256 (application).');return;
    }
    if(emitterBuildSha && emitterSha.toLowerCase()!==emitterBuildSha){
      text('shaNotice','Connected emitter reports '+emitterBuildSha+
        ', not '+emitterSha+'. Do not overwrite trial provenance.');return;
    }
    if(!validSha(receiverSha)||!validSha(emitterSha)){
      text('shaNotice','Enter real 7–40-character hexadecimal commit SHAs for both boards first.');
      return;
    }
    // Never rewrite existing valid firmware identities or another board.
    // CSV imports and previous connections may belong to OTHER firmware
    // builds; require an explicit user confirmation before backfilling them.
    var candidates=trials.filter(function(t){
      return t.receiver===ui.receiverBoard.value &&
        (!validSha(t.receiver_sha)||!validSha(t.emitter_sha));
    });
    var historical=candidates.filter(function(t){
      return t.seq==null||t._epoch!==epoch;
    });
    if(historical.length && !window.confirm(
      'You have '+historical.length+' imported/earlier-connection trials for '+
      ui.receiverBoard.value+'. Apply these firmware SHAs to them ONLY if '+
      'both devices were running exactly these builds for every affected '+
      'trial? Existing valid SHAs are never overwritten.'))return;
    candidates.forEach(function(t){
      if(!validSha(t.receiver_sha))t.receiver_sha=receiverSha;
      if(!validSha(t.emitter_sha))t.emitter_sha=emitterSha;
    });
    redrawTrials();selectTrial();
    text('shaNotice',candidates.length+' trial(s) for '+ui.receiverBoard.value+
      ' updated with the specified firmware identities. Imported/historical '+
      'trials were only modified with explicit confirmation.');
    notice('Verified firmware SHAs recorded for '+candidates.length+
      ' trial(s). Receiver results were preserved; no detections were invented.',false);
  }
  // Fork's Freenove ESP32-S3 and T-Deck Plus targets are built with
  // SERIAL_BAUD=115200; the CYD targets run at 2000000.
  // Preserve a connected receiver port's selected speed until disconnected.
  ui.receiverBoard.addEventListener('change',function(){
    if(devices.receiver.port || opening.receiver)return;
    ui.receiverBaud.value=/^(FREENOVE-S3|TDECK)/.test(ui.receiverBoard.value)?'115200':'2000000';
    notice('Receiver selected: '+ui.receiverBoard.value+
      ' · suggested serial baud '+ui.receiverBaud.value+
      '. Confirm the receiver firmware settings before connecting.',false);
    updateButtons();
  });
  ui.receiverLibrary.addEventListener('change',function(){
    if(trials.length || batch.active || preparingBatch || transmitting){
      notice('Export and clear trial ledger before switching receiver library.',true);
      return;
    }
    if(!baseCases.length || !forkProfile)return;
    var old=ui.caseSelect.value;
    applyReceiverLibrary();
    renderCaseOptions(old);
    redrawTrials();updateBatchUi();
    notice('Receiver expectations set to '+ui.receiverLibrary.value+
      '. Transmitted RF patterns and case IDs are unchanged.',false);
  });
  ui.applyShas.addEventListener('click',applySessionShas);
  ['receiverSha','emitterSha'].forEach(function(id){
    ui[id].addEventListener('input',function(){
      updateButtons();
      if([ui.receiverSha.value.trim(),ui.emitterSha.value.trim()].some(function(v){return /^[a-f0-9]{64}$/i.test(v);})){
        text('shaNotice','Application SHA-256 checksum detected. Use the installer COMMIT value, not SHA256 (application).');
      }else if(validSha(ui.receiverSha.value)&&validSha(ui.emitterSha.value)){
        text('shaNotice','Both commit SHAs look valid. Click Apply to score '+
          'current or imported trials; new trials capture them automatically.');
      }else{
        text('shaNotice','Both firmware commit SHAs are required for scoring. '+
          'Detected cases are preserved but marked UNTESTED until then.');
      }
    });
  });
  ui.caseSelect.addEventListener('change',chooseCase);
  ui.caseSearch.addEventListener('input',function(){renderCaseOptions();});
  ui.caseSearchClear.addEventListener('click',function(){
    ui.caseSearch.value='';
    renderCaseOptions();
    ui.caseSearch.focus();
  });
  ui.authorization.addEventListener('change',updateButtons);
  ui.duration.addEventListener('input',updateButtons);
  ui.emitConnect.addEventListener('click',function(){void connect('emitter',false);});
  ui.recvConnect.addEventListener('click',function(){void connect('receiver',false);});
  ui.emitChoose.addEventListener('click',function(){void connect('emitter',true);});
  ui.recvChoose.addEventListener('click',function(){void connect('receiver',true);});
  void refreshPortHints();
  ui.emitDisconnect.addEventListener('click',function(){void disconnect('emitter');});
  ui.recvDisconnect.addEventListener('click',function(){void disconnect('receiver');});
  ui.runCase.addEventListener('click',function(){void run(false);});
  ui.batchStart.addEventListener('click',function(){void startBatch();});
  ui.batchPause.addEventListener('click',function(){
    if(!batch.active)return;
    if(batch.paused){
      if(!devices.emitter.port||!devices.receiver.port)return;
      batch.paused=false;batch.pauseRequested=false;
      batch.message='Resuming after cooldown';
      batch.timer=setTimeout(function(){batch.timer=null;startBatchStep();},Math.max(3,batch.gap)*1000);
    }else if(batch.current){batch.pauseRequested=true;batch.message+='\nWill pause after current case.';}
    else{clearBatchTimers();batch.paused=true;batch.pauseRequested=false;batch.message+='\nPaused between cases.';}
    saveBatchCheckpoint();updateBatchUi();
  });
  ui.batchRestore.addEventListener('click',function(){
    if(batch.active||preparingBatch||startingRun||awaitingBegin||transmitting||
       !devices.emitter.port||!devices.receiver.port||!ui.authorization.checked)return;
    const cp=readBatchCheckpoint();if(!cp)return;
    if(!window.confirm('Resume '+(cp.ids.length-cp.index)+' cases? Previous receiver observations are not restored. Confirm authorized attended testing.'))return;
    batch.queue=cp.ids.map(id=>catalog[id]);batch.index=cp.index;batch.completed=cp.completed;
    batch.duration=cp.duration;batch.gap=cp.gap;batch.failures=cp.failures;batch.unverified=cp.unverified;batch.evidenceRetryIndex=-1;
    batch.receiverLogUnavailable=!devices.receiver.lastSnapshot;
    if(batch.receiverLogUnavailable && !window.confirm('Receiver LOG is unavailable. ' +
      'Resume this checkpoint as TRANSMITTER-ONLY / UNVERIFIED?'))return;
    batch.active=true;batch.paused=false;batch.pauseRequested=false;batch.current=null;
    batch.trialStart=trials.length;
    batch.message='Manual checkpoint resume; new receiver baseline required';
    saveBatchCheckpoint();startBatchStep();
  });
  ui.batchStop.addEventListener('click',function(){
    endBatch('Automation stopped by operator after '+batch.completed+' completed cases.',true);
  });
  ['batchScope','batchDuration','batchGap'].forEach(function(id){
    ui[id].addEventListener('change',updateBatchUi);
    ui[id].addEventListener('input',updateBatchUi);
  });
  ui.stopCase.addEventListener('click',function(){
    if(batch.active){endBatch('Automation stopped by operator. No additional signals will run.',true);return;}
    runToken++;devices.receiver.preRun=null;
    cancelRunAck();transmitting=false;
    runProgress('STOP requested. Waiting for emitter to stop.');
    void sendEmitter('STOP');
    updateButtons();
  });
  ui.pollNow.addEventListener('click',function(){void requestWatchSnapshot();});
  ui.trialSelect.addEventListener('change',selectTrial);
  ui.saveObservation.addEventListener('click',saveObservation);
  ui.copyReceiver.addEventListener('click',function(){
    if(!navigator.clipboard){notice('Clipboard unavailable.',true);return;}
    navigator.clipboard.writeText(rawText(devices.receiver,RAW_LOG_LIMIT)).then(function(){
      notice('Receiver raw log copied. It remains unclassified until manually verified.',false);
    }).catch(function(e){notice('Could not copy: '+e.message,true);});
  });
  ui.pauseLiveLogs.addEventListener('click',function(){
    liveLogsPaused=!liveLogsPaused;
    text('pauseLiveLogs',liveLogsPaused?'Resume live log display':'Pause live log display');
    ui.pauseLiveLogs.setAttribute('aria-pressed',String(liveLogsPaused));
    if(!liveLogsPaused)scheduleLogViews();
  });
  ui.exportRawLogs.addEventListener('click',function(){
    var out=['SquachEmit Workbench R14.57 raw serial logs · '+new Date().toISOString()];
    ['emitter','receiver'].forEach(function(role){
      var d=devices[role];
      out.push('\n--- '+role.toUpperCase()+' (earlier characters discarded: '+(d.raw?d.raw.dropped:0)+') ---\n'+rawText(d,RAW_LOG_LIMIT));
    });
    download('squachemit-serial-'+new Date().toISOString().slice(0,10)+'.txt',out.join('\n'),'text/plain;charset=utf-8');
  });
  window.addEventListener('storage',function(event){
    if(event.key===runner.KEY||event.key===null){refreshCheckpointAvailability();updateBatchUi();}
  });
  ui.exportCsv.addEventListener('click',function(){
    download('squachemit-trials-'+new Date().toISOString().slice(0,10)+'.csv',
      core.exportCsv(trials));
    notice('Exported '+trials.length+' trials. Run tools/score_trials.py on the CSV to reproduce statistics.',false);
  });
  ui.exportHtml.addEventListener('click',function(){
    var stamp=new Date().toISOString();
    download('squachemit-report-'+stamp.slice(0,10)+'.html',
      core.htmlReport(trials,catalog,{generated:stamp.replace('T',' ').slice(0,19)+' UTC',
        receiverBoard:ui.receiverBoard.value,
        receiverLibrary:ui.receiverLibrary.options&&ui.receiverLibrary.selectedIndex>=0?
          ui.receiverLibrary.options[ui.receiverLibrary.selectedIndex].text:ui.receiverLibrary.value,
        receiverSha:ui.receiverSha.value.trim(),emitterSha:ui.emitterSha.value.trim(),
        runId:ui.runId.value.trim()}),'text/html;charset=utf-8');
    notice('Exported an HTML report of '+trials.length+' trials. Open it in a browser to read, print or share.',false);
  });
  ui.importCsv.addEventListener('click',function(){ui.csvFile.click();});
  ui.csvFile.addEventListener('change',async function(){
    var f=ui.csvFile.files[0];
    ui.csvFile.value='';
    if(!f)return;
    try{
      if(f.size>4000000)throw new Error('File exceeds 4 MB.');
      var imported=core.parseCsv(await f.text());
      var seen=new Set(trials.map(trialKey));
      var labels=new Set(cases.map(function(c){return c.expected;})
        .concat(['NONE','ALPR','CAMERA','DEAUTH','EVILTWIN','RING','AXON']));
      if(ui.receiverLibrary.value==='fork' && imported.length &&
         !window.confirm('Import '+imported.length+
           ' records using fork-specific expectations? CSV files do not store receiver-library version. Only proceed if these records were captured against your fork.'))return;
      imported.forEach(function(row){
        if(!catalog[row.id])throw new Error('Unknown case: '+row.id);
        if(!['CYD-ST7789','CYD-ILI9341','CYD-3.2-ST7798','FREENOVE-S3-2.8','FREENOVE-S3-3.5','TDECK-PLUS'].includes(row.receiver))
          throw new Error('Unknown receiver board');
        if(!row.run_id)throw new Error('A run ID is required');
        if(row.observed&&!labels.has(row.observed))
          throw new Error('Unknown observed classification: '+row.observed);
        if(row.latency_ms&&core.status(row,catalog)!=='TP')
          throw new Error('Latency is allowed only on complete true-positive trials');
        var key=trialKey(row);
        if(seen.has(key))throw new Error('Duplicate (run_id, receiver, case): '+row.id);
        seen.add(key);
      });
      if(imported.length+trials.length>5000)throw new Error('Maximum 5,000 trials.');
      trials.push.apply(trials,imported);
      selectedTrial=-1;redrawTrials();selectTrial();
      notice('Imported '+imported.length+' trial records. Unverified or incomplete data remains unscored.',false);
    }catch(e){notice('CSV import failed: '+e.message,true);}
  });
  ui.clearTrials.addEventListener('click',function(){
    if(!trials.length||batch.active)return;
    if(!window.confirm('Permanently clear all '+trials.length+' local trials? Export CSV first.'))return;
    trials=[];selectedTrial=-1;redrawTrials();selectTrial();
    notice('Local trial ledger cleared.',false);
  });
  window.addEventListener('beforeunload',function(){
    if(batch.active)endBatch('Automation stopped: browser is unloading.',true);
    stopWatchPolling();
    Object.keys(devices).forEach(function(role){var r=devices[role].reader;if(r)r.cancel().catch(function(){});});
  });

  if(desktopMode){
    // Narrow public API for the local Windows control rail. No raw serial port
    // objects, no automatic transmission and no unrestricted firmware commands.
    function desktopSend(role,cmd){
      var value=String(cmd||'').trim().toUpperCase();
      if(role==='receiver'){
        if(!/^(LOG|RADIO|RADIO SCAN|MEM|WIFI|BLACKBOX|ROT|SCAN (?:AUTO|ACTIVE|PASSIVE)|CLOCK [01] [0-2] [0-6]|BG (?:[0-9]|1[0-9])|MIRROR (?:ON|OFF|FRAME(?: [0-9]{1,5})?|TOUCH [0-9]{1,3} [0-9]{1,3} (?:DOWN|MOVE|UP))|UI (?:ON|OFF|GET|TOUCH [0-9]{1,3} [0-9]{1,3} (?:DOWN|MOVE|UP)|HELLO|COUNTS|LIST [0-9]{1,3} [0-9]{1,2}))$/.test(value))
          return Promise.resolve(false);
        if((batch.active||preparingBatch||startingRun||awaitingBegin||transmitting)&&
           /^(?:MIRROR (?:ON|FRAME|TOUCH)|UI (?:ON|HELLO|GET|COUNTS|LIST|TOUCH))/.test(value))return Promise.resolve(false);
        if(batch.active&&!/^(?:RADIO|MEM|MIRROR OFF|UI OFF)$/.test(value))
          return Promise.resolve(false);
        // Keep sequence and touchscreen inputs within the protocol bounds.
        const frame=value.match(/^MIRROR FRAME ([0-9]{1,5})$/);
        if(frame&&(+frame[1]<1||+frame[1]>65535))return Promise.resolve(false);
        const page=value.match(/^UI LIST ([0-9]{1,3}) ([0-9]{1,2})$/);
        if(page&&(+page[1]>255||+page[2]>8))return Promise.resolve(false);
        if(value==='UI ON'){
          if(receiverMirror)return Promise.resolve(false);
          if(receiverNative)return Promise.resolve(true);
          receiverNative=true;stopWatchPolling();
          return sendReceiver(value).then(function(ok){
            if(!ok){receiverNative=false;if(devices.receiver.port)startWatchPolling();}
            return ok;
          });
        }
        if(value==='UI OFF'){
          return sendReceiver(value).then(function(ok){
            // A failed serial write cannot prove that native streaming stopped.
            if(ok){
              receiverNative=false;
              if(devices.receiver.port&&!receiverMirror)startWatchPolling();
            }
            return ok;
          });
        }
        if(value==='MIRROR ON'){
          if(receiverMirror)return Promise.resolve(true);
          if(receiverNative)return Promise.resolve(false);
          receiverMirror=true;
          // Prevent the structured LOG poller and binary image transport
          // competing for the same serial channel. The caller explicitly
          // chose LCD mirroring, not automated signal scoring.
          stopWatchPolling();
          return sendReceiver(value).then(function(ok){
            if(!ok){receiverMirror=false;startWatchPolling();}
            return ok;
          });
        }
        if(value==='MIRROR OFF'){
          return sendReceiver(value).then(function(ok){
            if(ok){
              receiverMirror=false;
              if(devices.receiver.port&&!receiverNative)startWatchPolling();
            }
            return ok;
          });
        }
        if(value==='LOG'){
          if(receiverMirror||receiverNative)return Promise.resolve(false);
          return requestWatchSnapshot().then(function(r){return !!r;});
        }
        if(/^UI (?:HELLO|GET|COUNTS|LIST|TOUCH)/.test(value)&&
           (receiverMirror|| (value!=='UI HELLO'&&!receiverNative)))
          return Promise.resolve(false);
        return sendReceiver(value);
      }
      if(role==='emitter'){
        if(!/^(STATUS|IDENTITY|LIST|HELP|COLORS|STOP|UI (?:ON|OFF|GET|TOUCH [0-9]{1,3} [0-9]{1,3} (?:DOWN|MOVE|UP)))$/.test(value))
          return Promise.resolve(false);
        // Screen pixels may still stream from the independent emitter USB.
        // Touch commands are blocked during unattended batches.
        if(batch.active&&value!=='STATUS'&&value!=='STOP'&&
           !/^UI (?:ON|OFF|GET)$/.test(value))
          return Promise.resolve(false);
        if(value==='STOP'){ui.stopCase.click();return Promise.resolve(true);}
        return sendEmitter(value);
      }
      return Promise.resolve(false);
    }
    window.SQEWorkbenchDesktop=Object.freeze({
      connect:function(role){return ['receiver','emitter'].includes(role)?connect(role):Promise.resolve();},
      disconnect:function(role){return ['receiver','emitter'].includes(role)?disconnect(role):Promise.resolve();},
      send:desktopSend,
      setEmitterBaud:function(baud){
        var n=Number(baud);
        if(devices.emitter.port||opening.emitter||![115200,2000000].includes(n))return false;
        devices.emitter.baud=n;updateButtons();return true;
      },
      runSelected:function(){return run(false);},
      startBatch:function(){ui.batchStart.click();},
      stopBatch:function(){ui.batchStop.click();},
      exportCsv:function(){ui.exportCsv.click();},
      getState:function(){
        return {
          emitterConnected:!!devices.emitter.port,
          receiverConnected:!!devices.receiver.port,
          receiverBaud:devices.receiver.baud,
          emitterBaud:devices.emitter.baud,
          batchActive:batch.active,
          testActive:batch.active||preparingBatch||startingRun||awaitingBegin||transmitting,
          transmitting:transmitting,
          selectedCase:catalog[ui.caseSelect.value] ?
            core.signalName(catalog[ui.caseSelect.value]):'No signal selected',
          latestSnapshotRows:devices.receiver.lastSnapshot ?
            devices.receiver.lastSnapshot.rows.length:null,
          catalogCount:cases.length
        };
      }
    });
  }
  redrawTrials();updateButtons();void loadCases();
})();
