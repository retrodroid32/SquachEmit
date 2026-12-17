/* SquachEmit Detection Workbench — pure, dependency-free trial scoring/parsing.
 * TRUTH records describe transmitter intentions, never receiver detections. */
(function (root, factory) {
  var core = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (root) root.SQEWorkbenchCore = core;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';
  var CSV_HEADER = ['run_id','receiver','receiver_sha','emitter_sha','id',
    'emission','window','observed','latency_ms','notes'];
  var LABELS = ['NONE','FLOCK','DRONE','AXON','RAVEN','AIRTAG','TILE',
    'SAMSUNG_TAG','GOOGLE_TAG','META','IBEACON','SKIMMER','HACKER',
    'ALPR','CAMERA','RING','LISTENER','LORAWAN','MINE',
    'DEAUTH','EVILTWIN','UNKNOWN'];
  var HEX_SHA = /^[0-9a-f]{7,40}$/i;
  var CASE_ID = /^[A-Z0-9][A-Z0-9_-]{1,100}$/;
  function trim(x) { return x == null ? '' : String(x).trim(); }
  function parseTruth(line) {
    if (typeof line !== 'string' || !line.startsWith('TRUTH,') ||
        line.length > 16384) return null;
    var data;
    try { data = JSON.parse(line.slice(6)); }
    catch (_) { return null; }
    if (!data || typeof data !== 'object' ||
        !['BEGIN','END','ERROR'].includes(data.event) ||
        !CASE_ID.test(data.id) ||
        !Number.isSafeInteger(data.seq) || data.seq < 0 ||
        !Number.isSafeInteger(data.ms) || data.ms < 0) return null;
    if (data.expected != null && !/^[A-Z_]{1,40}$/.test(data.expected))
      return null;
    return { event:data.event, seq:data.seq, ms:data.ms,
      id:data.id, expected:data.expected || '',
      status:trim(data.status).toLowerCase(),
      carrier:trim(data.carrier).toUpperCase(), mac:trim(data.mac) };
  }
  // SquachWatch (master, 2026-11-11) responds to a serial "LOG" request:
  // [log] N rows, newest first
  // row,type,mac,rssi,hits,state,when
  // 0,DRONE,04:a8:5a:12:34:56,-48,1,here,+0:11
  // This is a *snapshot*, NOT a push stream of individual detections.
  var WATCH_MAC = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i;
  function normalizeMac(value) {
    var mac=trim(value).toUpperCase();
    return WATCH_MAC.test(mac)?mac:'';
  }
  function parseWatchLogCount(line) {
    var m=/^\[log\] (0|[1-9][0-9]{0,2}) rows, newest first$/.exec(trim(line));
    if(!m)return null;
    var n=Number(m[1]);
    return n<=64?n:null;
  }
  function parseWatchLogRow(line) {
    if(typeof line!=='string'||line.length>320)return null;
    var x=line.trim().split(',');
    if(x.length!==7||!/^(0|[1-9]\d{0,2})$/.test(x[0]))return null;
    var type=trim(x[1]).toUpperCase().replace(/ /g,'');
    var mac=normalizeMac(x[2]);
    // UNKNOWN can appear in a real LOG table. Keep the full snapshot
    // intact, but never treat UNKNOWN/NONE as a positive detection.
    if(!mac||!LABELS.includes(type))return null;
    if(!/^-?\d{1,3}$/.test(x[3])||!/^\d{1,6}$/.test(x[4]))return null;
    var rssi=Number(x[3]),hits=Number(x[4]),state=trim(x[5]);
    if(rssi< -127||rssi>0||hits<0||hits>65535||
      !['here','gone','KEPT'].includes(state)||
      x[6].length>50||!x[6].trim())return null;
    return {index:Number(x[0]),type:type,mac:mac,rssi:rssi,hits:hits,
      state:state,when:trim(x[6])};
  }
  function newWatchLogParser() {
    var pending=null;
    return {
      start:function(requestedAt) {
        if(pending)return false;
        pending={requestedAt:requestedAt,expected:null,header:false,rows:[]};
        return true;
      },
      cancel:function(){pending=null;},
      waiting:function(){return !!pending;},
      read:function(line,now) {
        if(!pending)return null;
        // A new banner restarts only a response to our own pending request.
        var count=parseWatchLogCount(line);
        if(count!==null){
          pending.expected=count;
          pending.header=false;
          pending.rows=[];
          return null;
        }
        if(pending.expected===null)return null;
        if(!pending.header){
          if(trim(line)!=='row,type,mac,rssi,hits,state,when')return null;
          pending.header=true;
        }else{
          // Background SquachWatch tasks can print [gps], [frame],
          // [queue], etc. between LOG rows. Such diagnostics are not
          // part of the CSV; discarding the entire snapshot on one was
          // causing repeated baseline timeouts and empty ACTUAL cells.
          // A malformed numbered row still invalidates the snapshot.
          if(/^\[[a-z][a-z0-9_ -]*\]/i.test(trim(line)))return null;
          var row=parseWatchLogRow(line);
          if(!row||row.index!==pending.rows.length){
            pending=null;return null; // malformed LOG row: fail closed
          }
          pending.rows.push(row);
        }
        if(pending.rows.length===pending.expected){
          var completed={requestedAt:pending.requestedAt,finishedAt:now,
            rows:pending.rows};
          pending=null;
          return completed;
        }
        return null;
      }
    };
  }
  // A matching *type* alone is never proof: we require the exact MAC the
  // emitter reported via TRUTH BEGIN, a complete pre-run receiver baseline,
  // a later LOG snapshot, and a genuinely new/reappearing log entry.
  function matchWatchDetection(trial,before,after) {
    if(!trial||!before||!after||!normalizeMac(trial._mac))return null;
    if(!Number.isFinite(trial._startedAt)||
       before.finishedAt>trial._startedAt||
       after.requestedAt<trial._startedAt||
       trial._startedAt-before.finishedAt>5000)return null;
    var mac=normalizeMac(trial._mac);
    var recent=(after.rows||[]).filter(function(x){
      // The LOG ring records detected devices long after the signal stops.
      // A new exact-MAC row marked "gone" is still independent evidence
      // of a real detection. KEPT is restored flash history, never live.
      return x.mac===mac && (x.state==='here'||x.state==='gone') &&
        x.type!=='UNKNOWN' && x.type!=='NONE';
    }).filter(function(x){
      var old=(before.rows||[]).find(function(y){
        return y.mac===x.mac && y.type===x.type;
      });
      // Ignore an unchanged preexisting device; it might have been in the
      // room before the test. Reappearance increments hits.
      return !old || (x.hits>old.hits && old.state!=='KEPT');
    });
    if(!recent.length)return null;
    var types=new Set(recent.map(function(x){return x.type;}));
    if(types.size>1)return {ambiguous:true,mac:mac,types:Array.from(types)};
    var item=recent[0];
    return {observed:item.type,mac:item.mac,rssi:item.rssi,
      hits:item.hits,when:item.when,requestedAt:after.requestedAt,
      finishedAt:after.finishedAt};
  }
  // This is an observed exact-MAC receiver classification, but NOT a
  // verified benchmark match. Use only when no valid pre-transmission LOG
  // baseline exists. It may be an older detection that happens to be in
  // the receiver ring, so never mark the listening window complete.
  function findUnverifiedWatchObservation(trial,after) {
    if(!trial||!after||!normalizeMac(trial._mac)||
       !Number.isFinite(trial._startedAt)||
       !Number.isFinite(after.requestedAt)||
       after.requestedAt<trial._startedAt)return null;
    const mac=normalizeMac(trial._mac);
    const found=(after.rows||[]).filter(function(x){
      return x.mac===mac && (x.state==='here'||x.state==='gone') &&
        LABELS.includes(x.type) && x.type!=='UNKNOWN' && x.type!=='NONE';
    });
    if(!found.length)return null;
    const types=new Set(found.map(function(x){return x.type;}));
    if(types.size!==1)return {ambiguous:true,mac:mac,
      types:Array.from(types)};
    const item=found[0];
    return {observed:item.type,mac:item.mac,rssi:item.rssi,hits:item.hits,
      state:item.state,when:item.when,requestedAt:after.requestedAt,
      finishedAt:after.finishedAt,verified:false};
  }
  function status(row, catalog) {
    var emission = trim(row.emission).toLowerCase();
    var windowState = trim(row.window).toLowerCase();
    var observed = trim(row.observed).toUpperCase();
    if (emission === 'failed' || windowState === 'incomplete') return 'EXCLUDED';
    if (emission !== 'ok' || windowState !== 'complete' ||
        !observed || !HEX_SHA.test(trim(row.receiver_sha)) ||
        !HEX_SHA.test(trim(row.emitter_sha))) return 'UNTESTED';
    var c = catalog[trim(row.id)];
    if (!c || !trim(c.expected)) return 'UNTESTED';
    var expected = trim(c.expected).toUpperCase();
    // A user-entered NONE is not a verified negative by itself. Require
    // separate documented receiver scan continuity for any counted absence.
    if (observed === 'NONE' && !/SCAN-VERIFIED:\s*.{20,}/i.test(trim(row.notes)))
      return 'UNTESTED';
    if (expected === 'NONE') return observed === 'NONE' ? 'TN' : 'FP';
    if (observed === 'NONE') return 'FN';
    return observed === expected ? 'TP' : 'WRONG';
  }
  function pendingReason(row, catalog) {
    var result=status(row,catalog);
    if(result==='EXCLUDED')return 'Excluded: emission failed or listening window incomplete';
    if(result!=='UNTESTED')return '';
    if(trim(row.emission).toLowerCase()!=='ok')return 'Waiting for actual SquachEmit TRUTH END (ok)';
    if(trim(row.window).toLowerCase()!=='complete')return 'Waiting for a verified complete receiver window';
    if(!trim(row.observed))return 'No receiver observation recorded yet';
    if(trim(row.observed).toUpperCase()==='NONE' &&
       !/SCAN-VERIFIED:\s*.{20,}/i.test(trim(row.notes)))
      return 'No independent SCAN-VERIFIED receiver continuity evidence for NONE';
    var receiver=HEX_SHA.test(trim(row.receiver_sha));
    var emitter=HEX_SHA.test(trim(row.emitter_sha));
    if(!receiver && !emitter)return 'Missing/invalid SquachWatch and SquachEmit firmware SHAs';
    if(!receiver)return 'Missing/invalid SquachWatch firmware SHA';
    if(!emitter)return 'Missing/invalid SquachEmit firmware SHA';
    if(!catalog[trim(row.id)])return 'Unknown case ID';
    return 'Incomplete trial evidence';
  }
  function score(rows, catalog) {
    var count={TP:0,TN:0,FP:0,FN:0,WRONG:0,UNTESTED:0,EXCLUDED:0};
    var latency=[];
    (rows||[]).forEach(function (r) {
      var t=status(r,catalog); count[t]++;
      var ms=trim(r.latency_ms);
      if (t==='TP' && ms && isFinite(Number(ms)) && Number(ms)>=0)
        latency.push(Number(ms));
    });
    // A wrong-class alert is both a false negative and a false positive.
    var tp=count.TP, fp=count.FP+count.WRONG, fn=count.FN+count.WRONG,
        tn=count.TN;
    var precision=tp+fp ? tp/(tp+fp) : null;
    var recall=tp+fn ? tp/(tp+fn) : null;
    var specificity=tn+fp ? tn/(tn+fp) : null;
    latency.sort(function(a,b){return a-b;});
    var median=latency.length
      ? (latency[Math.floor((latency.length-1)/2)] +
         latency[Math.floor(latency.length/2)])/2 : null;
    return {count:count,total:rows.length,scored:tp+tn+count.FP+count.FN+count.WRONG,
      precision:precision,recall:recall,specificity:specificity,medianMs:median,
      latencyCount:latency.length};
  }
  function makeTrial(event, opts, catalog) {
    if (!event || event.event!=='BEGIN' || !catalog[event.id])
      throw new Error('A catalog-recognized TRUTH BEGIN record is required.');
    var o=opts||{};
    return {run_id:trim(o.runId),receiver:trim(o.receiver),
      receiver_sha:trim(o.receiverSha),emitter_sha:trim(o.emitterSha),
      id:event.id,emission:'pending',window:'',observed:'',
      latency_ms:'',notes:'Emitter reported BEGIN, seq '+event.seq+
      '; no receiver event has been verified.',seq:event.seq,
      started_ms:event.ms,ended_ms:null};
  }
  function applyEnd(row, event) {
    if (!row || !event || !['END','ERROR'].includes(event.event) ||
        row.id!==event.id || row.seq!==event.seq) return false;
    row.ended_ms=event.ms;
    // "ok" is emitter's own API status, not verification of RF reception.
    row.emission=(event.event==='END' && event.status==='ok')?'ok':'failed';
    row.notes='Emitter '+event.event+' ('+(event.status||'unspecified')+
      ') seq '+event.seq+'; receiver result requires explicit confirmation.';
    return true;
  }
  function csvEscape(value) {
    var s=trim(value);
    // Spreadsheet formula injection protection for user-supplied notes/IDs.
    // Plain negative numbers (RSSI, latency) stay numeric for score_trials.py;
    // anything else starting with -, =, +, @, tab or CR is neutralised
    // ("-1+cmd|..." is a formula, not a number).
    if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(?:\.\d+)?$/.test(s))) s="'"+s;
    return /[",\r\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
  }
  function exportCsv(rows) {
    var lines=[CSV_HEADER.join(',')];
    (rows||[]).forEach(function(r){
      lines.push(CSV_HEADER.map(function(k){
        // Python score_trials.py accepts blank/ok/failed; pending is an
        // internal UI state only, never a valid exported emission token.
        return csvEscape(k==='emission' && trim(r[k]).toLowerCase()==='pending'
          ? '' : r[k]);
      }).join(','));
    });
    return lines.join('\r\n')+'\r\n';
  }
  function parseCsv(data) {
    if (typeof data!=='string'|| data.length>4000000)
      throw new Error('CSV must be under 4 MB.');
    var all=[],row=[],val='',quoted=false,afterQuote=false;
    var src=data.replace(/^\uFEFF/,'');
    for(var i=0;i<src.length;i++){
      var c=src[i];
      if(quoted){
        if(c==='"'&&src[i+1]==='"'){val+='"';i++;}
        else if(c==='"'){quoted=false;afterQuote=true;}
        else val+=c;
      }else if(c==='"'){if(val||afterQuote)throw new Error('Invalid quote position.');quoted=true;}
      else if(c===','){row.push(val);val='';afterQuote=false;}
      else if(c==='\n'||c==='\r'){
        if(c==='\r'&&src[i+1]==='\n')i++;
        row.push(val);val='';afterQuote=false;
        if(row.length>1||row[0])all.push(row);
        row=[];
      }else if(afterQuote)throw new Error('Invalid text after quoted CSV field.');
      else val+=c;
    }
    if(quoted)throw new Error('Unclosed CSV quote.');
    if(row.length||val){row.push(val);all.push(row);}
    if(all.length===0)throw new Error('Empty CSV.');
    var header=all.shift();
    if(new Set(header).size!==header.length)
      throw new Error('Duplicate CSV column.');
    CSV_HEADER.forEach(function(k){if(!header.includes(k))throw new Error('Missing CSV column '+k);});
    if(all.length>5000)throw new Error('Import limited to 5,000 trials.');
    return all.map(function(cells,i){
      if(cells.length!==header.length)throw new Error('CSV field count at row '+(i+2));
      var data={};
      CSV_HEADER.forEach(function(k){data[k]=trim(cells[header.indexOf(k)]);});
      if(data.emission && !['ok','failed'].includes(data.emission))
        throw new Error('Invalid emission at row '+(i+2));
      if(data.window && !['complete','incomplete'].includes(data.window))
        throw new Error('Invalid window at row '+(i+2));
      if(data.latency_ms && (!isFinite(Number(data.latency_ms))||
          Number(data.latency_ms)<0))
        throw new Error('Invalid latency at row '+(i+2));
      return data;
    });
  }

  // Mirror the firmware CATALOG ID-only FNV-1a capability fingerprint.
  // The digest protects against accidental catalog mismatches, not tampering.
  function catalogHash(all) {
    if(!Array.isArray(all))throw Error('Invalid scenario catalog');
    var hash=2166136261;
    all.forEach(function(c){
      if(!c||!CASE_ID.test(c.id))throw Error('Invalid scenario ID');
      for(var i=0;i<c.id.length;i++){
        hash=Math.imul((hash^c.id.charCodeAt(i))>>>0,16777619)>>>0;
      }
      hash=Math.imul((hash^10)>>>0,16777619)>>>0;
    });
    return hash.toString(16).toUpperCase().padStart(8,'0');
  }
  // A verified receiving window may have no detection. Positive evidence
  // requires an attributable exact-MAC hit; no-hit needs independent proof
  // the receiver scanned uninterrupted and every LOG snapshot was complete.
  function receiverRetestPlan(all,rows,identity) {
    if(!Array.isArray(rows))throw Error('Invalid trial ledger');
    // Retest planning must never suppress an unverified Freenove case
    // because a different receiver or firmware build once detected it.
    var proof=identity||null;
    var successful=new Set(rows.filter(function(t){
      if(!t || trim(t.emission).toLowerCase()!=='ok' ||
         trim(t.window).toLowerCase()!=='complete' ||
         !trim(t.observed) || !CASE_ID.test(trim(t.id)))return false;
      if(!proof)return true; // historical caller compatibility
      return !!proof.receiver && !!proof.receiverSha && !!proof.emitterSha &&
        t.receiver===proof.receiver &&
        trim(t.receiver_sha).toLowerCase()===trim(proof.receiverSha).toLowerCase() &&
        trim(t.emitter_sha).toLowerCase()===trim(proof.emitterSha).toLowerCase();
    }).map(function(t){return t.id;}));
    return batchPlan(all,'all').filter(function(c){return !successful.has(c.id);});
  }
  // Friendly labels describe the synthetic fixture, not proof of actual hardware.
  // Technical case IDs and expected receiver classifications never change.
  function signalName(c) {
    if(!c||!c.id)throw Error('Case has no signal ID');
    var id=trim(c.id), desc=trim(c.description), expected=trim(c.expected);
    var device='',method='';
    // Explicit names for ALL fixture families, including negative controls.
    // These are recognizable test labels, never identity/authenticity claims.
    if(id.startsWith('V150-')) {
      // Names come from the reviewed source-pinned fixture description,
      // not an inferred actual device. Unknown IDs still fail closed.
      device=desc.split('|')[0].trim();
      if(!device||!(desc.includes('SYNTHETIC')||desc.includes('synthetic')))
        throw Error('Missing v1.50 fixture label for '+id);
      method='synthetic '+(c.carrier==='WIFI'?'Wi-Fi':'BLE')+
             ' '+(c.kind==='WifiAp'?'beacon':'advertisement')+
             '; v1.50 receiver category '+expected;
    } else if(id.startsWith('FORK-OUI-')) {
      device=desc.split('|')[0].trim();
      method='synthetic fork-only manufacturer Wi-Fi MAC beacon; no Remote ID';
    } else if(id.startsWith('OUI-')) {
      device=desc.split('|')[0].trim();
      method='synthetic manufacturer Wi-Fi MAC beacon; NO Remote ID';
    } else if(id.startsWith('RID-')) {
      if(id.startsWith('RID-NEG-')) {
        device='OpenDroneID';method=desc+' (negative control)';
      } else if(/^RID-(?:WIFI-)?DJI-/.test(id)) {
        device=desc.split('|')[0].trim();
        method='synthetic '+(id.startsWith('RID-WIFI-')?'Wi-Fi':'BLE')+' Remote ID';
      } else if(/^RID-(?:AUTEL|PARROT)-/.test(id)) {
        device=desc.split('|')[0].trim().replace(/^LAB /,'');
        method='synthetic BLE Remote ID';
      } else {
        device=id.startsWith('RID-WIFI-PARROT')?'Parrot ANAFI / OpenDroneID':'OpenDroneID';
        method=desc+' (synthetic '+(c.carrier==='WIFI'?'Wi-Fi':'BLE')+')';
      }
    } else if(id==='BLE-HACKER-BISCUIT') {
      device='Biscuit wardriver';
      method='advertised BLE name "Biscuit" plus ESP-example 128-bit service UUID';
    } else if(/^BLE-HACKER-(WARDRIVE|IOSESP|WDBRIDGE|WDLINKED)/.test(id)) {
      device='WardriveESP / GhostESP';
      method=/NAME$/.test(id)?'advertised BLE scan-response name':
        'wardriver bridge 128-bit service UUID';
    } else if(id.startsWith('BLE-HACKER-')) {
      device='Flipper Zero';
      method=id==='BLE-HACKER-NAME'?'advertised BLE name':
        id==='BLE-HACKER-MFG'?'manufacturer ID':
        'service UUID 0x'+(id==='BLE-HACKER-UUID'?'3081':
          id.slice('BLE-HACKER-'.length));
    } else if(id.startsWith('WIFI-HACKER-')) {
      device=id.startsWith('WIFI-HACKER-PAGER')?'Wi-Fi Pineapple Pager':
        id==='WIFI-HACKER-PINE'?'Wi-Fi Pineapple':
        id==='WIFI-HACKER-PWNAGOTCHI'?'Pwnagotchi':
        id==='WIFI-HACKER-EVILTWIN'?'Evil Twin AP':
        id==='WIFI-HACKER-DEAUTH'?'Deauth Burst':'ESP Deauther';
      method=desc;
    } else if(id.startsWith('BLE-FLOCK-')) {
      device='Flock Safety';method=desc;
    } else if(id.startsWith('WIFI-FLOCK')) {
      device='Flock Safety';method=desc;
    } else if(id==='BLE-RECORDER-PLAUD') {
      device='PLAUD voice recorder';
      method='synthetic BLE manufacturer advertisement; company ID 0x0FB2, no device authentication';
    } else if(id.startsWith('BLE-CAMERA-')) {
      device=/ARLO/.test(id)?'Arlo camera':
        /HIKVISION/.test(id)?'Hikvision camera':
        /VERKADA/.test(id)?'Verkada camera':
        /GOPRO/.test(id)?'GoPro camera':
        /INSTA360/.test(id)?'Insta360 camera':
        /AXIS/.test(id)?'Axis camera':
        /YI/.test(id)?'Yi camera':'Camera';
      method=c.kind==='BleUuid'
        ?'synthetic BLE service-UUID advertisement; no device authentication'
        :'synthetic BLE manufacturer advertisement; company ID only, no device authentication';
    } else if(id.startsWith('BLE-META-')) {
      device=id==='BLE-META-LUXOTTICA'?'Luxottica / Ray-Ban':
        id==='BLE-META-SNAP'?'Snap Spectacles':
        id==='BLE-META-HEYCYAN'?'HeyCyan camera glasses':
        id==='BLE-META-UUID'?'Ray-Ban Meta':'Meta';
      method=desc;
    } else if(id.startsWith('BLE-RAVEN')) {
      device='Raven';method=desc;
    } else if(id.startsWith('BLE-AIRTAG')) {
      device='Apple AirTag';method='synthetic Find My manufacturer payload';
    } else if(id.startsWith('BLE-SAMSUNG')) {
      device='Samsung SmartTag';method=desc;
    } else if(id.startsWith('BLE-TILE')) {
      device='Tile tracker';method=desc;
    } else if(id.startsWith('BLE-TRACK')) {
      device='Pebblebee tracker';method=desc;
    } else if(id.startsWith('BLE-GOOGLE')) {
      device='Google Find My tracker';method='generic Eddystone UUID (negative control; NOT a tracker)';
    } else if(id.startsWith('BLE-IBEACON')) {
      device='Apple iBeacon';method=desc;
    } else if(id.startsWith('BLE-DRONE')) {
      device='OpenDroneID';method='synthetic BLE Remote ID';
    } else if(id.startsWith('BLE-AXON')||id.startsWith('WIFI-AXON')) {
      device='Axon body camera';method=desc;
    } else if(id.startsWith('BLE-SKIM')||id.startsWith('FORK-BLE-SKIM-')||id==='BLE-SKIMMER') {
      device=(c.text||id==='BLE-SKIMMER'&&'HC-05')||'Bluetooth serial module';
      method='generic Bluetooth module; not proof of card skimmer — '+desc;
    } else if(id.startsWith('BLE-NEG-')) {
      var negName={
        'BLE-NEG-APPLE':'Apple Find My / iBeacon',
        'BLE-NEG-UUID':'Unknown BLE device',
        'BLE-NEG-NAME':'Ordinary BLE device',
        'BLE-NEG-IBEACON-SHORT':'Apple iBeacon',
        'BLE-NEG-DRONE-UUID':'OpenDroneID',
        'BLE-NEG-META-ADJ':'Meta',
        'BLE-NEG-SNAP-ADJ':'Snap Spectacles',
        'BLE-NEG-PENGUIN-9':'Flock Penguin',
        'BLE-NEG-BARE9':'Flock Safety',
        'BLE-NEG-RAVEN-3600':'Raven',
        'BLE-NEG-FLIP-MFG':'Flipper Zero',
        'BLE-NEG-JDY16-EXTRA':'JDY-16 Bluetooth module'
      };
      device=negName[id]||'Generic BLE device';
      method=desc+' (negative control)';
    } else if(id.startsWith('WIFI-NEG')) {
      device=id.includes('PAGER')?'Wi-Fi Pineapple Pager':
        id.includes('FLOCK')?'Flock Safety':
        id.includes('AXON')?'Axon body camera':'Ordinary Wi-Fi access point';
      method=desc+' (negative control)';
    } else {
      // Fail closed rather than silently displaying an anonymous case
      // when the firmware catalog grows beyond the reviewed v1.50 fixture names.
      throw Error('No device name mapped for signal '+id);
    }
    return device+' — '+method;
  }
  // Source-pinned receiver expectation overlay. Never alter the actual signal
  // or mutate the upstream v1.50 catalog; fork-only labels affect scoring.
  function receiverCatalog(base, profile, forkRules) {
    if(!Array.isArray(base)||!['fork','upstream'].includes(profile))
      throw Error('Invalid receiver catalog or profile');
    var entries=forkRules && forkRules.overrides;
    if(!entries||typeof entries!=='object'||Array.isArray(entries))
      throw Error('Missing fork receiver expectation table');
    var index=Object.create(null);
    base.forEach(function(c){
      if(!c||typeof c.id!=='string'||index[c.id])
        throw Error('Duplicate or missing scenario ID');
      index[c.id]=true;
    });
    Object.keys(entries).forEach(function(id){
      if(!index[id]||! /^[A-Z_]+$/.test(entries[id]))
        throw Error('Unknown or invalid fork expectation '+id);
    });
    return base.map(function(c){
      return Object.assign({},c,{expected: profile==='fork' && entries[c.id] ?
        entries[c.id] : c.expected});
    });
  }
  // Resume a partially observed hardware campaign without repeating cases
  // whose emitter has already independently reported TRUTH END (ok).
  // Receiver accuracy is deliberately NOT inferred from this selection.
  function remainingEmitterPlan(all,rows) {
    if(!Array.isArray(rows))throw Error('Invalid trial ledger');
    var done=new Set(rows.filter(function(t){
      return t && trim(t.emission).toLowerCase()==='ok' &&
        typeof t.id==='string';
    }).map(function(t){return t.id;}));
    return batchPlan(all,'all').filter(function(c){return !done.has(c.id);});
  }
  // Browsing and filtering never change the firmware catalog or batch order.
  // Search the human-facing label, case ID, description, carrier and expected
  // detection category. Multiple words may match across different fields.
  function searchCases(all,query) {
    var terms=trim(query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return (all||[]).filter(function(c){
      var haystack=[signalName(c),c.id,c.description,c.carrier,c.expected]
        .map(function(x){return trim(x).toLocaleLowerCase();}).join(' ');
      return terms.every(function(term){return haystack.includes(term);});
    }).slice().sort(function(a,b){
      return signalName(a).localeCompare(signalName(b))||a.id.localeCompare(b.id);
    });
  }
  // Device categories: same order and rules as firmware DeviceCategory /
  // deviceCategory() (tests/test_desktop_category_parity.py checks every case).
  const CATEGORIES=['ALPR','AXON','CAMERAS / DASHCAMS','DRONES / REMOTE ID',
    'FLOCK','GENERAL / CONTROLS','HACKER DEVICES','IBEACON',
    'LISTENERS','RAVEN','RING','SERIAL MODULES','SMART GLASSES','TRACKERS',
    'VOICE RECORDERS'];
  const CAT=Object.fromEntries(['ALPR','AXON','CAMERAS','DRONES','FLOCK',
    'GENERAL','HACKER','IBEACON','LISTENERS','RAVEN','RING','SERIAL',
    'GLASSES','TRACKERS','RECORDER'].map((k,i)=>[k,i]));
  function hex565(w){
    w=Number(w)&65535;
    const r=(w>>11)&31,g=(w>>5)&63,b=w&31;
    return '#'+[Math.round(r*255/31),Math.round(g*255/63),
      Math.round(b*255/31)].map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  function parse(line){
    const a=String(line||'').trim().split(/ +/);
    if(a.length!==17||a[0]!=='UI'||a[1]!=='STATE'||a[2]!=='1')
      return null;
    const screens=['HOME','CATEGORIES','LIBRARY','DURATION','DETAILS','DIAGNOSTICS','FAVORITES','HISTORY','SETTINGS','HELP','IDENTITY','RECOVERY','ACTIVITY','EVIDENCE','QUICKFILTER','PORTRAIT','CALIBRATION','COLORS','MENU','OUTFITS','OTA','BACKGROUNDS'];
    if(!screens.includes(a[3]))return null;
    const num=(i,max)=>/^\d+$/.test(a[i])&&Number.isSafeInteger(Number(a[i]))
      &&Number(a[i])<=max?Number(a[i]):null;
    const cat=num(4,CATEGORIES.length-1),page=num(5,100),catPage=num(6,Math.ceil(CATEGORIES.length/4)-1);
    const duration=num(8,30),remaining=num(10,60000);
    const suite=num(11,1),calibrated=num(12,1),petMs=num(15,2000),uptime=num(16,4294967295);
    if([cat,page,catPage,duration,remaining,suite,calibrated,petMs,uptime].some(x=>x===null)
      ||duration<3||!['NONE','IDLE'].includes(a[7])&&!/^[A-Z0-9-]{1,60}$/.test(a[7])
      ||!['IDLE','NONE'].includes(a[9])&&!/^[A-Z0-9-]{1,60}$/.test(a[9])
      ||![13,14].every(i=>/^[A-Z0-9_-]{1,60}$/.test(a[i])))return null;
    return {screen:a[3],category:cat,page,categoryPage:catPage,
      selected:a[7],duration,active:a[9],remaining,suite:!!suite,
      calibrated:!!calibrated,starting:a[13],error:a[14],petMs,uptime};
  }
  function categoryFor(s){
    const id=s.id||'',exp=s.expected||'';
    if(/RECORDER|PLAUD/.test(id))return CAT.RECORDER;
    if(/^V150-|^FORK-OUI-/.test(id)){
      const byLabel={ALPR:CAT.ALPR,CAMERA:CAT.CAMERAS,LISTENER:CAT.LISTENERS,
        RING:CAT.RING,AXON:CAT.AXON,FLOCK:CAT.FLOCK,DRONE:CAT.DRONES,
        RAVEN:CAT.RAVEN,META:CAT.GLASSES,SKIMMER:CAT.SERIAL,HACKER:CAT.HACKER,
        GOOGLE_TAG:CAT.TRACKERS,TILE:CAT.TRACKERS,AIRTAG:CAT.TRACKERS};
      if(Object.prototype.hasOwnProperty.call(byLabel,exp))return byLabel[exp];
      if(id.includes('AIRPODS')||id.includes('GOOGLE-'))return CAT.TRACKERS;
      if(id.includes('CAM-'))return CAT.CAMERAS;
      return CAT.GENERAL;
    }
    if(/^BLE-CAMERA/.test(id))return CAT.CAMERAS;
    if(/^RID-|^OUI-|^BLE-DRONE$|^BLE-NEG-DRONE-UUID$/.test(id))return CAT.DRONES;
    if(/^BLE-AXON|^WIFI-AXON|^WIFI-NEG-AXON-NOHYPHEN$/.test(id))return CAT.AXON;
    if(/^BLE-FLOCK|^WIFI-FLOCK|^BLE-NEG-PENGUIN-9$|^BLE-NEG-BARE9$|^WIFI-NEG-FLOCKHART$/.test(id))return CAT.FLOCK;
    if(/^BLE-META|^BLE-NEG-META-ADJ$|^BLE-NEG-SNAP-ADJ$/.test(id))return CAT.GLASSES;
    if(/^BLE-RAVEN|^BLE-NEG-RAVEN-3600$/.test(id))return CAT.RAVEN;
    if(/^BLE-SKIM|^FORK-BLE-SKIM-|^BLE-NEG-JDY16-EXTRA$/.test(id))return CAT.SERIAL;
    if(/^BLE-HACKER|^WIFI-HACKER|^BLE-NEG-FLIP-MFG$|^WIFI-NEG-PAGER-/.test(id))return CAT.HACKER;
    if(/^BLE-IBEACON|^BLE-NEG-IBEACON-SHORT$/.test(id))return CAT.IBEACON;
    if(/^BLE-AIRTAG|^BLE-TILE|^BLE-TRACK|^BLE-SAMSUNG|^BLE-GOOGLE|^BLE-NEG-APPLE$/.test(id))return CAT.TRACKERS;
    return CAT.GENERAL;
  }
  function batchPlan(all,scope) {
    // 'cat:<n>' runs one device family (DeviceCategory index n).
    var cat=/^cat:([0-9]{1,2})$/.exec(scope||'');
    if(cat&&Number(cat[1])>=CATEGORIES.length)throw Error('Invalid batch scope');
    if(!cat&&!['all','BLE','WIFI'].includes(scope))throw Error('Invalid batch scope');
    return (all||[]).filter(function(c){
        return cat?categoryFor(c)===Number(cat[1]):scope==='all'||c.carrier===scope;})
      .slice().sort(function(a,b){
        return signalName(a).localeCompare(signalName(b))||a.id.localeCompare(b.id);
      });
  }
  // ---- Remembered serial ports (same rules as web-installer/port-memory.js) ----
  // Web Serial only exposes USB vendor/product IDs: reuse a remembered port
  // only when exactly one permitted, free port matches; otherwise ask.
  function portInfo(port) {
    var info={};
    try{info=(port&&typeof port.getInfo==='function'&&port.getInfo())||{};}catch(_){}
    return Number.isInteger(info.usbVendorId)&&Number.isInteger(info.usbProductId)?
      {usbVendorId:info.usbVendorId,usbProductId:info.usbProductId}:null;
  }
  function choosePort(ports,saved,inUse) {
    if(!saved||!Array.isArray(ports))return null;
    var busy=inUse||[];
    var matches=ports.filter(function(p){
      if(busy.indexOf(p)>=0)return false;
      var info=portInfo(p);
      return !!info&&info.usbVendorId===saved.usbVendorId&&info.usbProductId===saved.usbProductId;
    });
    return matches.length===1?matches[0]:null;
  }

  // ---- Self-contained HTML test report (print or share) ----
  function escapeHtml(v) {
    return String(v==null?'':v).replace(/[&<>"']/g,function(ch){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];});
  }
  var RESULT_LABEL={TP:'Detected',TN:'Correctly quiet',FP:'False alarm',FN:'Missed',
    WRONG:'Wrong class',UNTESTED:'Not scored',EXCLUDED:'Excluded'};
  var RESULT_ORDER={FN:0,WRONG:1,FP:2,TP:3,TN:4,UNTESTED:5,EXCLUDED:6};
  function htmlReport(rows, catalog, meta) {
    var m=score(rows,catalog),c=m.count,o=meta||{};
    var pct=function(x){return x==null?'—':(x*100).toFixed(1)+'%';};
    var expected=c.TP+c.FN+c.WRONG;
    var list=(rows||[]).map(function(r,i){return {r:r,s:status(r,catalog),i:i};})
      .sort(function(a,b){return RESULT_ORDER[a.s]-RESULT_ORDER[b.s]||a.i-b.i;});
    var attention=list.filter(function(x){return x.s==='FN'||x.s==='WRONG'||x.s==='FP';});
    function row(x){
      var r=x.r,cs=catalog[trim(r.id)];
      var why=x.s==='UNTESTED'||x.s==='EXCLUDED'?pendingReason(r,catalog):trim(r.notes);
      return '<tr class="'+x.s+'"><td><b>'+escapeHtml(RESULT_LABEL[x.s])+'</b></td>'+
        '<td>'+escapeHtml(cs?signalName(cs):'Unknown device')+'</td>'+
        '<td><code>'+escapeHtml(r.id)+'</code></td>'+
        '<td>'+escapeHtml(cs?cs.expected:'')+'</td>'+
        '<td>'+escapeHtml(trim(r.observed)||'—')+'</td>'+
        '<td>'+escapeHtml(trim(r.emission)||'—')+'</td>'+
        '<td>'+escapeHtml(trim(r.window)||'—')+'</td>'+
        '<td>'+escapeHtml(trim(r.latency_ms)?trim(r.latency_ms)+' ms':'—')+'</td>'+
        '<td class="why">'+escapeHtml(why.length>220?why.slice(0,217)+'...':why)+'</td></tr>';
    }
    var head='<tr><th>Result</th><th>Device</th><th>Case ID</th><th>Expected</th>'+
      '<th>SquachWatch saw</th><th>Transmitter</th><th>Window</th><th>Latency</th><th>Notes</th></tr>';
    var facts=[['Generated',o.generated],['Receiver',o.receiverBoard],
      ['Receiver detection library',o.receiverLibrary],['SquachWatch firmware',o.receiverSha],
      ['SquachEmit firmware',o.emitterSha],['Run ID prefix',o.runId],['Trials',String(m.total)]];
    var tiles=[['Detected',c.TP+' of '+expected,'recall '+pct(m.recall)],
      ['False alarms',String(c.FP),'precision '+pct(m.precision)],
      ['Wrong class',String(c.WRONG),'counts as a miss and a false alarm'],
      ['Correctly quiet',String(c.TN),'specificity '+pct(m.specificity)],
      ['Median latency',m.medianMs==null?'—':Math.round(m.medianMs)+' ms',m.latencyCount+' timed detections'],
      ['Not scored',String(c.UNTESTED+c.EXCLUDED),'need receiver evidence or were excluded']];
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<title>SquachEmit test report '+escapeHtml(o.generated||'')+'</title><style>'+
      'body{font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#13202e;margin:32px auto;max-width:1100px;padding:0 20px}'+
      'h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px}.sub{color:#56677a;margin:0 0 20px}'+
      'dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}dt{color:#56677a}dd{margin:0;font-family:ui-monospace,monospace;overflow-wrap:anywhere}'+
      '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0}'+
      '.tile{border:1px solid #cfd8e3;border-radius:8px;padding:10px 12px}.tile b{display:block;font-size:22px}.tile span{color:#56677a;font-size:12px}'+
      'table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e1e7ee;vertical-align:top}'+
      'th{background:#f3f6f9;position:sticky;top:0}code{font-size:11.5px}.why{color:#56677a;max-width:300px}'+
      'tr.FN td:first-child,tr.WRONG td:first-child{color:#b3261e}tr.FP td:first-child{color:#9a5b00}tr.TP td:first-child,tr.TN td:first-child{color:#1b7a3a}'+
      'tr.UNTESTED td:first-child,tr.EXCLUDED td:first-child{color:#6b7785}.note{color:#56677a;font-size:12px;margin-top:24px}'+
      '@media print{body{margin:0}th{position:static}}</style></head><body>'+
      '<h1>SquachEmit detection test report</h1>'+
      '<p class="sub">Synthetic test signals from SquachEmit, scored against what the SquachWatch receiver reported.</p>'+
      '<dl>'+facts.map(function(f){return '<dt>'+escapeHtml(f[0])+'</dt><dd>'+escapeHtml(f[1]||'—')+'</dd>';}).join('')+'</dl>'+
      '<div class="tiles">'+tiles.map(function(t){return '<div class="tile">'+escapeHtml(t[0])+'<b>'+escapeHtml(t[1])+'</b><span>'+escapeHtml(t[2])+'</span></div>';}).join('')+'</div>'+
      (attention.length?'<h2>Needs attention ('+attention.length+')</h2><table>'+head+attention.map(row).join('')+'</table>':
        '<h2>Needs attention</h2><p>No misses, wrong classes or false alarms among the scored trials.</p>')+
      '<h2>All trials ('+list.length+')</h2><table>'+head+list.map(row).join('')+'</table>'+
      '<p class="note">Scoring follows tools/score_trials.py: only trials with a normal transmitter end, a complete '+
      'listening window, a receiver observation and both firmware SHAs count. A trial reported NONE also needs '+
      'SCAN-VERIFIED notes. Vendor-prefix and model labels are synthetic and can be spoofed.</p>'+
      '</body></html>';
  }
  return {CSV_HEADER:CSV_HEADER,LABELS:LABELS,parseTruth:parseTruth,
    normalizeMac:normalizeMac,parseWatchLogCount:parseWatchLogCount,
    parseWatchLogRow:parseWatchLogRow,newWatchLogParser:newWatchLogParser,
    matchWatchDetection:matchWatchDetection,
    findUnverifiedWatchObservation:findUnverifiedWatchObservation,
    signalName:signalName,searchCases:searchCases,batchPlan:batchPlan,CATEGORIES:CATEGORIES,categoryFor:categoryFor,remainingEmitterPlan:remainingEmitterPlan,receiverRetestPlan:receiverRetestPlan,catalogHash:catalogHash,receiverCatalog:receiverCatalog,
    status:status,pendingReason:pendingReason,score:score,makeTrial:makeTrial,applyEnd:applyEnd,
    exportCsv:exportCsv,parseCsv:parseCsv,htmlReport:htmlReport,escapeHtml:escapeHtml,
    choosePort:choosePort,portInfo:portInfo};
});
