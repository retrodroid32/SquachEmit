#include <Arduino.h>
#if defined(SQE_CYD32)
#include <esp_system.h>
#endif
#include <WiFi.h>
#include <esp_wifi.h>
#include <NimBLEDevice.h>
#include <NimBLEScan.h>
#include <esp_random.h>
#include "scenarios.h"
#include "rid_wifi_pack.h"
#include "ap_mac_lifecycle.h"
#include "identity.h"
#include "dji_oui_lab.h"
#include "uav_vendor_oui_lab.h"
#include "squach_v150_oui_lab.h"
#include "squach_v152_oui_lab.h"
#include "squach_v154_oui_lab.h"
#include "squach_v150_oui_extended.h"
#include "squach_fork_oui_lab.h"
#include "squach_ext_oui_lab.h"
#include "sqe_raw_wifi.h"
#include "sqe_build_info.h"
#include "scenario_display.h"
#include "sqe_serial_util.h"
#include "scenario_library.h"
#include "sqe_suite_resume.h"
#include "sqe_stx.h"
#include "sqe_wifi_store.h"
#if SQE_MESH
#include "sqe_mesh.h"
#endif
#include <Preferences.h>
#if defined(SQE_WAVESHARE_C5)
#include "c5_ui.h"
#elif defined(SQE_CYD32)
#include "cyd32_ui.h"
#endif
#include <string.h>

// SquachEmit v0.3.0 LAB: bounded, explicit lab emissions; no unattended RF flood.
// In every test the expected label is a *detector classification*, not a
// claim the actual product named by that classification is present.
static constexpr uint32_t kDefaultMs = 12000;
static constexpr uint32_t kMaxMs = 30000;
static constexpr uint32_t kMinMs = 3000;
static constexpr uint32_t kRemoteRotationMs = 1300;
static constexpr uint32_t kSuiteGapMs = 2400;

static NimBLEAdvertising* g_adv = nullptr;
static bool g_wifiVendorIE = false;
static const char* g_wifiFailureStage = "UNKNOWN";
static esp_err_t g_wifiFailureCode = ESP_OK;
static void wifiFailure(const char* stage, esp_err_t code = ESP_FAIL) {
  g_wifiFailureStage = stage;
  g_wifiFailureCode = code;
  Serial.printf("ERROR,WIFI_STAGE,%s,%d,%s\n",stage,(int)code,esp_err_to_name(code));
}
static bool g_bleInit = false;
static const Scenario* g_active = nullptr;
static uint32_t g_started = 0;
static uint32_t g_duration = 0;
static uint32_t g_lastRotation = 0;
static uint8_t g_remotePart = 0;
static uint32_t g_caseNumber = 0;
static bool g_suite = false;
#if defined(SQE_CYD32)
static bool g_playlist=false,g_playlistPaused=false,g_playlistPauseRequested=false;
static size_t g_playlistNext=0;
static uint32_t g_playlistAt=0;
#endif
static size_t g_suiteNext = 0;
// -1 = whole catalog; otherwise only cases in this DeviceCategory.
static int g_suiteCategory = -1;
static uint8_t g_suiteScope = 0; // SqeSweepScope value for the active run
static unsigned g_suiteDone = 0, g_suiteTotal = 0;
static uint32_t g_suiteAt = 0;

// ---- SquashMesh Test Extension (STX): optional pass/fail handoff ----
// When the operator turns "Report verdicts (SquashMesh)" on, a suite run
// announces each case over BLE (company 0xFFFF, magic SQT1) and scans the
// inter-case gap for SquachWatch's WATCH_VERDICT, computing PASS/FAIL against
// the catalog's expected label. Off by default; the wire format lives in
// include/sqe_stx.h (spec: claude/SquachMesh-Test-Protocol.md).
static bool     g_stxReport   = false;
static uint16_t g_stxSession  = 0;
static uint16_t g_stxCaseIdx  = SqeStx::kNoCase; // case awaiting a verdict
static uint8_t  g_stxExpected = SqeStx::L_NONE;
static volatile bool    g_stxSeen  = false;      // set by the scan callback
static volatile uint8_t g_stxObserved = SqeStx::L_NONE;
static volatile int8_t  g_stxRssi  = -128;
static unsigned g_stxPass = 0, g_stxFail = 0, g_stxMissing = 0;
static const char* kStxNs = "sqestx";

// ---- Wi-Fi network manager (optional station mode for OTA / results) ----
// Saved networks (sqe_wifi_store.h) the operator joins when idle. Station mode
// shares the one radio with the SoftAP/raw-802.11 test emissions, so a join is
// refused while a case or suite is running and is dropped when one starts.
static SqeWifiStore::Store g_wifi{};
static const char* kWifiNs = "sqewifi";
static bool g_wifiSta = false;      // currently associated in station mode
static void wifiPushUi();           // defined with the Wi-Fi runtime below

// ---- Resume an interrupted suite (see sqe_suite_resume.h) ----
// g_resumeSaved: a record is in NVS (so clearing costs a flash write only
// when there is something to clear). g_resumeOffer: a record from the
// previous boot that the user may RESUME or DISCARD; no RF until they do.
static bool g_resumeSaved = false, g_resumeOffered = false;
static SqeResume::Record g_resumeOffer{};
static const char* kResumeNs = "sqesuite";
static void saveResume(size_t next, unsigned done) {
  const SqeResume::Record r = SqeResume::make(g_suiteCategory, next, done, g_suiteTotal,
                                              kScenarioCount, sqeCatalogHash(), g_suiteScope);
  Preferences nvs;
  if (nvs.begin(kResumeNs, false)) {
    g_resumeSaved = nvs.putBytes("rec", &r, sizeof(r)) == sizeof(r);
    nvs.end();
  }
}
static void clearResume() {
  if (!g_resumeSaved) return;
  Preferences nvs;
  if (nvs.begin(kResumeNs, false)) { nvs.remove("rec"); nvs.end(); }
  g_resumeSaved = false;
}
static void dropResumeOffer() {
  if (!g_resumeOffered) return;
  g_resumeOffered = false;
#if defined(SQE_CYD32)
  cyd32UiClearResumeOffer();
#endif
}
static void stxSessionEnd();  // defined with the STX runtime below
// Every way a suite ends while powered goes through here, so only a power
// loss or reset leaves a record behind for the next boot.
static void dropSuite() {
  if (!g_suite) return;
  g_suite = false;
  stxSessionEnd();  // no-op unless verdict reporting was on for this run
  clearResume();
}
static String g_line;
static constexpr unsigned kMaxLine = 100;
static bool g_lineOverflow = false;
static char g_address[18] = "";
static uint32_t g_radioIdentity = 0;

static void truth(const char* event, const Scenario* s, const char* status = "ok") {
  // Existing keys remain stable for the serial truth consumer. 0 = BLE.
#if defined(SQE_CYD32)
  if(s && !strcmp(event,"BEGIN"))cyd32UiRecordIdentity(s->id,g_address);
  cyd32UiRecordTxEvent(event,status,g_duration);
  if(s && (!strcmp(event,"END")||!strcmp(event,"ERROR")))
    cyd32UiRecordResult(s->id,status,millis());
#endif
  const bool wifi = s && (s->kind == Kind::WifiAp || s->kind == Kind::WifiRemoteId);
  const unsigned channel = wifi ? (s->code ? (unsigned)s->code : 1u) : 0u;
  Serial.printf("TRUTH,{\"event\":\"%s\",\"seq\":%lu,\"ms\":%lu,\"id\":\"%s\",\"expected\":\"%s\",\"status\":\"%s\",\"carrier\":\"%s\",\"channel\":%u,\"mac\":\"%s\"}\n",
                event, (unsigned long)g_caseNumber, (unsigned long)millis(),
                s ? s->id : "", s ? s->expected : "NONE", status,
                wifi ? "WIFI" : "BLE", channel, g_address);
}


// Default identity is reproducible per chip and case. The 10 DJI + 27 other
// named OUI-only Wi-Fi cases override the *temporary on-air AP MAC* with a
// registered 24/28/36-bit manufacturer prefix and synthetic suffix. They
// carry NO Remote ID and do not authenticate aircraft or vendor equipment.
// Other cases retain local Wi-Fi or static-random BLE identities; no eFuse
// identity is modified.
static bool deriveIdentity(const Scenario* s, bool wifi, uint8_t out[6]) {
  if (!s) return false;
  size_t index = kScenarioCount;
  for (size_t i=0; i<kScenarioCount; ++i)
    if (&kScenarios[i] == s) { index=i; break; }
  if (index >= kScenarioCount || index >= 65535) return false;
  g_radioIdentity = (uint32_t)index + 1u;
  const uint64_t efuse=ESP.getEfuseMac();
  SquachIdentity::derive(efuse, index,
        wifi ? SquachIdentity::Radio::Wifi : SquachIdentity::Radio::Ble, out);
  const bool vendorPrefix = wifi && (SquachDjiOuiLab::find(s->id) ||
      SquachUavVendorLab::find(s->id) || SquachV150OuiLab::find(s->id) ||
      SquachV150OuiExtended::find(s->id) || SquachForkOuiLab::find(s->id) ||
      SquachExtOuiLab::find(s->id) || SquachV152OuiLab::find(s->id) ||
      SquachV154OuiLab::find(s->id));
  if (vendorPrefix) SquachIdentity::vendorSuffix(efuse, out);
  // The 37 original UAS OUI, 22 v1.50 and 10 fork-only fixtures
  // use source-pinned vendor prefixes; other cases remain LAA/static random.
  // A synthetic prefix is never proof of an actual branded device.
  if (wifi && SquachDjiOuiLab::find(s->id)) {
    if (!SquachDjiOuiLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachUavVendorLab::find(s->id)) {
    if (!SquachUavVendorLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachV150OuiLab::find(s->id)) {
    if (!SquachV150OuiLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachV150OuiExtended::find(s->id)) {
    if (!SquachV150OuiExtended::apply(s->id,out)) return false;
  }
  if (wifi && SquachForkOuiLab::find(s->id)) {
    if (!SquachForkOuiLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachExtOuiLab::find(s->id)) {
    if (!SquachExtOuiLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachV152OuiLab::find(s->id)) {
    if (!SquachV152OuiLab::apply(s->id,out)) return false;
  }
  if (wifi && SquachV154OuiLab::find(s->id)) {
    if (!SquachV154OuiLab::apply(s->id,out)) return false;
  }
  SquachIdentity::text(out, g_address);
  return true;
}

static bool setBleIdentity(const Scenario* s) {
  uint8_t mac[6];
  if (!deriveIdentity(s, false, mac)) return false;
  const NimBLEAddress addr(mac, BLE_ADDR_RANDOM);
  if (!NimBLEDevice::setOwnAddr(addr)) {
    Serial.println("ERROR,BLE_MAC_SET");
    return false;
  }
  if (!NimBLEDevice::setOwnAddrType(BLE_OWN_ADDR_RANDOM)) {
    Serial.println("ERROR,BLE_MAC_TYPE");
    return false;
  }
  if (NimBLEDevice::getAddress() != addr) {
    Serial.println("ERROR,BLE_MAC_READBACK");
    return false;
  }
  return true;
}

// Configure a synthetic AP MAC with the target interface in AP mode but
// disabled. Previous STA-only -> esp_wifi_set_mac(WIFI_IF_AP) caused AP_MAC_SET.
struct WiFiApMacDriver {
  bool startSta() { return WiFi.mode(WIFI_STA); }
  int32_t stop() { return (int32_t)esp_wifi_stop(); }
  int32_t setApMode() { return (int32_t)esp_wifi_set_mode(WIFI_MODE_AP); }
  int32_t setMac(const uint8_t mac[6]) {
    return (int32_t)esp_wifi_set_mac(WIFI_IF_AP, mac);
  }
  int32_t restart() { return (int32_t)esp_wifi_start(); }
  int32_t getMac(uint8_t out[6]) {
    return (int32_t)esp_wifi_get_mac(WIFI_IF_AP, out);
  }
};
static bool beginWifiIdentity(const Scenario* s) {
  uint8_t mac[6];
  if (!deriveIdentity(s,true,mac)) {
    wifiFailure("AP_IDENTITY"); return false;
  }
  WiFiApMacDriver driver;
  const SquachApMac::Result result=SquachApMac::configure(driver,mac);
  if (!result.ok()) {
    wifiFailure(SquachApMac::stageName(result.stage),(esp_err_t)result.code);
    WiFi.mode(WIFI_OFF);
    return false;
  }
  Serial.printf("RADIO,AP_MAC_READY,%s,%s\n",s->id,g_address);
  return true;
}

// Check the active radio's AP MAC, not just the pre-start address.
// SoftAP transitions can reset the BSSID, invalidating an OUI test.
static bool verifyWifiApMac(const Scenario* s) {
  uint8_t expected[6]={}, actual[6]={};
  if (!deriveIdentity(s,true,expected)) {
    wifiFailure("AP_MAC_EXPECTED",ESP_ERR_INVALID_ARG);return false;
  }
  const esp_err_t err=esp_wifi_get_mac(WIFI_IF_AP,actual);
  if (err!=ESP_OK){wifiFailure("AP_MAC_READBACK",err);return false;}
  if (memcmp(actual,expected,6)!=0) {
    char observed[18]={};
    SquachIdentity::text(actual,observed);
    Serial.printf("ERROR,AP_MAC_MISMATCH,%s,expected=%s,actual=%s\n",
                  s->id,g_address,observed);
    wifiFailure("AP_MAC_MISMATCH",ESP_FAIL);
    return false;
  }
  Serial.printf("RADIO,AP_MAC_CONFIRMED,%s,%s\n",s->id,g_address);
  return true;
}

static bool beginBle() {
  if (g_bleInit) return true;
  if (!NimBLEDevice::init("SquachEmit-Lab")) return false;
  g_adv = NimBLEDevice::getAdvertising();
  if (!g_adv) return false;
  g_adv->setMinInterval(160); // 100 ms
  g_adv->setMaxInterval(240); // 150 ms
  g_bleInit = true;
  return true;
}

static void put32(uint8_t* p, int32_t v) {
  const uint32_t u = (uint32_t)v;
  for (uint8_t j = 0; j < 4; ++j) p[j] = (uint8_t)(u >> (j * 8));
}

// Exact 25-byte message layout mirrored by SquachWatch remote_id.cpp and
// test/emitter_roundtrip_test.cpp; all coordinates/IDs are synthetic.
static bool scenarioIs(const Scenario* s, const char* id) {
  return s && strcmp(s->id, id) == 0;
}

// Synthetic ASTM F3411 test geometry, matched to the SquachWatch legacy
// decoder. Each model profile has a distinctly FAKE serial and a Self-ID
// description. This does not clone actual DJI/Autel/Parrot hardware or RF.
static void remoteFrame(uint8_t which, uint8_t* body27, const Scenario* s) {
  memset(body27, 0, 27);
  body27[0] = 0x0D; // OpenDroneID application code
  body27[1] = which + 1;
  uint8_t* m = body27 + 2;
  switch (which) {
    case 0: {
      m[0] = 0x02; m[1] = scenarioIs(s, "RID-BAD-SERIAL") ? 0xF2 : 0x12;
      // Intentionally invalid IDType F is still transport-recognizable.
      // The Wi-Fi model tests use their own clearly synthetic SQE-DJI Basic ID,
      // not the shared generic fallback. Never borrow real aircraft serials.
      const bool wifiModel = s && s->kind == Kind::WifiRemoteId &&
                             strncmp(s->id,"RID-WIFI-DJI-",13)==0;
      const char* serial = (s && s->text && (s->kind == Kind::BleRemoteId || wifiModel))
        ? s->text : "SQUACHEMIT-TEST-0001";
      strncpy(reinterpret_cast<char*>(m + 2), serial, 20);
      break;
    }
    case 1:
      m[0] = 0x12;
      put32(m + 5, 407128000);  // fixed synthetic test aircraft coordinate
      put32(m + 9, -740060000);
      m[15] = 0xC0; m[16] = 0x08; // 120 m, encoded as 2240
      // Location TimeStamp: tenths of seconds after the UTC hour.
      // There is no RTC/GPS in the emitter: use "unknown" except in the
      // explicitly stale fixture (0.1 seconds after the top of an hour).
      if (!scenarioIs(s, "BLE-DRONE")) {
        m[21] = scenarioIs(s, "RID-STALE-LOC") ? 1 : 0xFF;
        m[22] = scenarioIs(s, "RID-STALE-LOC") ? 0 : 0xFF;
      }
      break;
    case 2:
      m[0] = 0x42;
      put32(m + 2, 407580000);  // synthetic operator differs from aircraft
      put32(m + 6, -739855000);
      break;
    case 3: {
      m[0] = 0x32; // Self-ID message, protocol version 2
      m[1] = 0;    // text description
      const char* label = s ? s->id : "GENERIC";
      char description[24] = {0};
      snprintf(description, sizeof(description), "LAB %s", label);
      memcpy(m + 2, description, strnlen(description, 23));
      break;
    }
    case 4:
      m[0] = 0x52; // Operator ID message, protocol version 2
      m[1] = 0;    // operator ID type (synthetic)
      strncpy(reinterpret_cast<char*>(m + 2), "SQE-LAB-OPERATOR", 20);
      break;
    default: break;
  }
}

static bool advertiseRemote(uint8_t part, const Scenario* s) {
  if (!g_adv || !g_bleInit) return false;
  g_adv->stop();
  uint8_t body[27];
  remoteFrame(part, body, s);
  NimBLEAdvertisementData data;
  // Do not add flags or a name: the legacy service data fills all 31 bytes.
  if (!data.setServiceData(NimBLEUUID((uint16_t)0xFFFA), body, sizeof(body)))
    return false;
  if (data.getPayload().size() != 31u) return false;
  if (!g_adv->setAdvertisementData(data)) return false;
  return g_adv->start();
}

static bool advertiseRemoteNegative(const Scenario* s) {
  uint8_t body[27];
  remoteFrame(0, body, s);
  const bool wrongApp = scenarioIs(s, "RID-NEG-APP");
  if (wrongApp) body[0] = 0x0E;
  const size_t length = wrongApp ? sizeof(body) : sizeof(body) - 1u;
  NimBLEAdvertisementData data;
  if (!data.setServiceData(NimBLEUUID((uint16_t)0xFFFA), body, length))
    return false;
  if (!g_adv->setAdvertisementData(data)) return false;
  return g_adv->start();
}

// Standard esp_wifi_set_vendor_ie inserts a self-contained vendor IE into
// ordinary SoftAP beacons. This is not arbitrary management-frame injection.
// Byte-for-byte follows SquachWatch's RemoteId::isWifiBeacon test fixture.
static bool startWifiRemote(const Scenario* s) {
  const uint8_t channel = s->code ? static_cast<uint8_t>(s->code) : 6;
  if (channel < 1 || channel > 11) {
    wifiFailure("CHANNEL",ESP_ERR_INVALID_ARG); return false;
  }
  if (!beginWifiIdentity(s)) return false;
  if (!WiFi.softAP(s->text ? s->text : "SQE-RID-LAB",
                   "SquachLab2026!", channel, false, 1)) {
    wifiFailure("SOFTAP_START"); return false;
  }
  if (!verifyWifiApMac(s)) return false;
  // Synthetic message pack: Basic ID, Location, System, Self-ID, Operator ID.
  // This tests complete receiver parsing but is not flight-compliant broadcast:
  // there is no true GNSS/UTC on the emitter and all identities are fictional.
  uint8_t msgs[SquachRidWifi::kMsgCount][SquachRidWifi::kMsgBytes] = {};
  for(size_t i=0;i<SquachRidWifi::kMsgCount;++i) {
    uint8_t frame[27] = {};
    remoteFrame((uint8_t)i,frame,s);
    memcpy(msgs[i],frame+2,SquachRidWifi::kMsgBytes);
  }
  uint8_t ie[SquachRidWifi::kIeBytes] = {};
  if(!SquachRidWifi::encode(msgs,1,ie,sizeof(ie))) {
    wifiFailure("PACK_ENCODE",ESP_ERR_INVALID_ARG); return false;
  }
  if (scenarioIs(s, "RID-WIFI-PARROT")) {
    ie[2] = 0x90; ie[3] = 0x3A; ie[4] = 0xE6;
  }
  const esp_err_t err = esp_wifi_set_vendor_ie(
      true, WIFI_VND_IE_TYPE_BEACON, WIFI_VND_IE_ID_0, ie);
  g_wifiVendorIE = err == ESP_OK;
  if (!g_wifiVendorIE) wifiFailure("VENDOR_IE",err);
  return g_wifiVendorIE;
}

// ===================== Raw 802.11 management frames =====================
// Detector-validation fixtures only (see include/sqe_raw_wifi.h): probe
// requests, a pwnagotchi beacon, an evil-twin beacon pair and a bounded
// broadcast deauth/disassoc burst. Every frame's transmitter (addr2) is this
// board's synthetic test MAC; deauth targets broadcast (the least-targeted
// form); rates are low and fixed; nothing runs except on an explicit RUN.
// No ieee80211_raw_frame_sanity_check override: on current ESP-IDF that
// symbol is strong and a second definition fails to link across all three
// boards. Instead the STA interface MAC is set to the synthetic transmitter
// (g_rawSrc) in startWifiRaw(), so every frame's addr2 already equals the
// interface MAC and esp_wifi_80211_tx() accepts it unmodified. Only the
// evil-twin pair's second beacon carries a different-vendor address, and it
// carries it in addr3 (the BSSID SquachWatch reads), never addr2.

static bool g_rawReady = false;      // WiFi is up in raw-TX mode
static uint32_t g_rawLastTx = 0;     // last raw frame time
static uint16_t g_rawSeq = 0;        // 802.11 sequence number
static uint8_t g_rawToggle = 0;      // evil-twin / deauth-disassoc alternation
static uint8_t g_rawSrc[6] = {};     // synthetic transmitter (addr2)
static uint8_t g_rawBssid2[6] = {};  // evil-twin second vendor BSSID

static void rawTxOne(const uint8_t* frame, size_t len) {
#if defined(ARDUINO_ARCH_ESP32)
  if (len) esp_wifi_80211_tx(WIFI_IF_STA, frame, len, false);
#else
  (void)frame; (void)len;
#endif
}

static bool startWifiRaw(const Scenario* s) {
  const uint8_t channel = s->code ? static_cast<uint8_t>(s->code) : 6;
  if (channel < 1 || channel > 11) { wifiFailure("CHANNEL",ESP_ERR_INVALID_ARG); return false; }
  // Derive the synthetic transmitter identity (probe cases apply the Flock
  // vendor prefix here; the rest stay locally-administered/synthetic).
  if (!deriveIdentity(s, true, g_rawSrc)) { wifiFailure("RAW_IDENTITY"); return false; }
  // A second, different-vendor synthetic BSSID for the evil-twin pair.
  g_rawBssid2[0] = 0x06;                       // locally administered, other vendor
  g_rawBssid2[1] = (uint8_t)(g_rawSrc[1] ^ 0x55);
  g_rawBssid2[2] = (uint8_t)(g_rawSrc[2] ^ 0xAA);
  g_rawBssid2[3] = g_rawSrc[3]; g_rawBssid2[4] = g_rawSrc[4]; g_rawBssid2[5] = g_rawSrc[5];
#if defined(ARDUINO_ARCH_ESP32)
  WiFi.mode(WIFI_STA);
  // Make addr2 == interface MAC: set the STA MAC to the synthetic
  // transmitter while the interface is stopped, so no raw-frame sanity
  // override is needed. (g_rawSrc is locally administered / unicast.)
  esp_wifi_stop();
  if (esp_wifi_set_mac(WIFI_IF_STA, g_rawSrc) != ESP_OK) {
    wifiFailure("RAW_SET_MAC"); WiFi.mode(WIFI_OFF); return false;
  }
  if (esp_wifi_start() != ESP_OK) { wifiFailure("RAW_WIFI_START"); WiFi.mode(WIFI_OFF); return false; }
  esp_wifi_set_promiscuous(true);              // allow management-frame TX
  if (esp_wifi_set_channel(channel, WIFI_SECOND_CHAN_NONE) != ESP_OK) {
    wifiFailure("RAW_CHANNEL"); esp_wifi_set_promiscuous(false); WiFi.mode(WIFI_OFF); return false;
  }
#endif
  g_rawReady = true;
  g_rawSeq = 0; g_rawToggle = 0; g_rawLastTx = 0;
  SquachIdentity::text(g_rawSrc, g_address);
  return true;
}

// One cadence step for the active raw case. Low, fixed rates: a deauth burst
// here is ~8 frames/s (real tools send hundreds); the detector trips on 6
// broadcast frames in 3 s, so this validates it with margin, not disruption.
static void serviceRawWifi(const Scenario* s) {
  if (!g_rawReady || !s) return;
  const uint32_t now = millis();
  const bool deauth = scenarioIs(s, "WIFI-HACKER-DEAUTH");
  const uint32_t interval = deauth ? 250u : 200u;
  if (g_rawLastTx && now - g_rawLastTx < interval) return;
  g_rawLastTx = now;
  uint8_t frame[160];
  const uint8_t channel = s->code ? static_cast<uint8_t>(s->code) : 6;
  if (deauth) {
    // Two broadcast frames per step (~8/s): alternate deauth and disassoc,
    // which the same tools send and the receiver counts together.
    for (int i = 0; i < 2; ++i) {
      size_t n = (g_rawToggle & 1)
        ? SqeRawWifi::buildDisassoc(frame, sizeof(frame), g_rawSrc, SqeRawWifi::broadcast(), 7, g_rawSeq++)
        : SqeRawWifi::buildDeauth(frame, sizeof(frame), g_rawSrc, SqeRawWifi::broadcast(), 7, g_rawSeq++);
      rawTxOne(frame, n);
      ++g_rawToggle;
    }
  } else if (scenarioIs(s, "WIFI-HACKER-PWNAGOTCHI")) {
    // Beacon whose IEs carry the pwnd_tot + "name" JSON the receiver scans for.
    static const char kJson[] = "{\"name\":\"SQE-PWN-LAB\",\"pwnd_tot\":0,\"pwnd_run\":0}";
    uint8_t vie[64];
    const size_t vlen = SqeRawWifi::buildVendorIe(vie, sizeof(vie),
        (const uint8_t*)kJson, sizeof(kJson) - 1);
    const size_t n = SqeRawWifi::buildBeacon(frame, sizeof(frame), g_rawSrc,
        s->text ? s->text : "SQE-PWN", false, vie, vlen, g_rawSeq++, channel);
    rawTxOne(frame, n);
  } else if (scenarioIs(s, "WIFI-HACKER-EVILTWIN")) {
    // Same SSID from two different-vendor BSSIDs: one Privacy-set, one open.
    const bool enc = (g_rawToggle & 1) == 0;
    const uint8_t* bss = enc ? g_rawSrc : g_rawBssid2;
    // addr3 (BSSID) is the per-posture vendor; addr2 stays the interface MAC.
    const size_t n = SqeRawWifi::buildBeacon(frame, sizeof(frame), bss,
        s->text ? s->text : "SQE-EVILTWIN", enc, nullptr, 0, g_rawSeq++, channel,
        g_rawSrc);
    rawTxOne(frame, n);
    ++g_rawToggle;
  } else {
    // Probe request from the (Flock-prefixed) synthetic transmitter.
    const size_t n = SqeRawWifi::buildProbeReq(frame, sizeof(frame), g_rawSrc,
        s->text, g_rawSeq++);
    rawTxOne(frame, n);
  }
}

static bool advertiseBle(const Scenario* s) {
  if (!beginBle()) return false;
  g_adv->stop();
  if (!setBleIdentity(s)) return false;
  g_adv->clearData();
  if (s->kind == Kind::BleRemoteId) {
    g_remotePart = 0;
    g_lastRotation = millis();
    return advertiseRemote(0, s);
  }
  if (s->kind == Kind::BleRemoteNegative)
    return advertiseRemoteNegative(s);
  NimBLEAdvertisementData data;
  data.setFlags(0x06);
  bool ok = false;
  switch (s->kind) {
    case Kind::BleUuid:
      if (!strcmp(s->id,"V150-BLE-GOOGLE-FMDN40") ||
          !strcmp(s->id,"V150-BLE-GOOGLE-FMDN41")) {
        // Find Hub service data, not merely the ubiquitous Eddystone UUID.
        const uint8_t value[]={ (uint8_t)(!strcmp(s->id,"V150-BLE-GOOGLE-FMDN40")?0x40:0x41),
                                 0x53,0x51,0x45 };
        ok=data.setServiceData(NimBLEUUID((uint16_t)0xFEAA),value,sizeof(value));
      } else if (!strcmp(s->id,"BLE-FLOCK-GATT128")) {
        // Flock accessory 128-bit GATT service, advertised as a full UUID.
        ok=data.setCompleteServices(
            NimBLEUUID("e8ccbb38-9532-46a8-9fe5-1814df172e6f"));
      } else if (!strcmp(s->id,"BLE-FLOCK-GAP-NORDICDFU")) {
        // Nordic legacy DFU service (Penguin battery mid-update). Stock does
        // not key on it; flock-you does.
        ok=data.setCompleteServices(
            NimBLEUUID("00001530-1212-efde-1523-785feabcd123"));
      } else if (!strcmp(s->id,"BLE-META-HEYCYAN")) {
        // HeyCyan camera glasses 128-bit service, new in SquachWatch v1.52.0.
        ok=data.setCompleteServices(
            NimBLEUUID("7905fff0-b5ce-4e99-a40f-4b1e122d00d0"));
      } else if (!strcmp(s->id,"BLE-HACKER-WDBRIDGE-UUID")) {
        // Wardriver phone-bridge 128-bit service (GhostESPBridgeSv), new in
        // SquachWatch v1.54.1. WardriveESP / GhostESP / Piglet all advertise it.
        ok=data.setCompleteServices(
            NimBLEUUID("47686f73-7445-5350-4272-696467655376"));
      } else if (!strcmp(s->id,"BLE-HACKER-WDLINKED-UUID")) {
        // Wardriver linked-mode 128-bit service (name dropped while a phone
        // is attached), new in SquachWatch v1.54.1.
        ok=data.setCompleteServices(
            NimBLEUUID("0547686f-7374-4553-5042-726964675354"));
      } else if (!strcmp(s->id,"BLE-TILE-SVCDATA") ||
                 !strcmp(s->id,"BLE-GOOGLE-SVCDATA") ||
                 !strcmp(s->id,"BLE-SAMSUNG-SVCDATA")) {
        // Tracker ID carried as service DATA (AD 0x16): the transport real
        // trackers use, a different receiver path than a service-UUID list.
        const uint8_t value[]={0x53,0x51,0x45};  // "SQE" placeholder payload
        ok=data.setServiceData(NimBLEUUID(s->code),value,sizeof(value));
      } else ok = data.setCompleteServices(NimBLEUUID(s->code));
      break;
    case Kind::BleName:
      if (!strcmp(s->id,"BLE-HACKER-BISCUIT")) {
        // Biscuit wardriver (CodeHedge): classified only by the PAIR of its
        // name "Biscuit" and the Espressif-example 128-bit service UUID, new
        // in SquachWatch v1.54.1. The UUID alone is on thousands of hobby
        // gadgets, so both must be present.
        ok = data.setName(s->text) &&
             data.setCompleteServices(
                 NimBLEUUID("4fafc201-1fb5-459e-8fcc-c5c9c331914b"));
      } else {
        ok = data.setName(s->text);
      }
      break;
    case Kind::BleAppleNegative: {
      // A truncated iBeacon signature must not be classified as a full iBeacon.
      const uint8_t shortPayload[] = {0x4C, 0x00, 0x02, 0x15, 0x01, 0x02};
      const uint8_t normalPayload[] = {0x4C, 0x00, 0x01, 0x10, 0x00, 0x00};
      const bool shortId = strcmp(s->id, "BLE-NEG-IBEACON-SHORT") == 0;
      ok = shortId ? data.setManufacturerData(shortPayload, sizeof(shortPayload))
                   : data.setManufacturerData(normalPayload, sizeof(normalPayload));
      break;
    }
    case Kind::BleManufacturer: {
      if (strcmp(s->id, "BLE-AIRTAG") == 0) {
        // Detector's current heuristic checks for 4C 00 12 19.
        // Test fixture, not a complete real AirTag state machine.
        const uint8_t payload[] = {0x4C, 0x00, 0x12, 0x19, 0x01, 0x02};
        ok = data.setManufacturerData(payload, sizeof(payload));
      } else if (!strcmp(s->id,"V150-BLE-AIRTAG-NEAR")){
        // Apple's FindMy owner-nearby pattern, not an actual key or identity.
        const uint8_t payload[]={0x4C,0x00,0x12,0x02,0x20,0x53,0x51};
        ok=data.setManufacturerData(payload,sizeof(payload));
      } else if (!strcmp(s->id,"V150-BLE-AIRTAG-UNPAIRED")){
        // Unpaired AirTag model 00 55; neighboring Apple headphone IDs
        // must NOT be misclassified as tracking tags.
        const uint8_t payload[]={0x4C,0x00,0x07,0x19,0x05,0x00,0x55,0x10,0x00};
        ok=data.setManufacturerData(payload,sizeof(payload));
      } else if (!strcmp(s->id,"V150-BLE-AIRPODS-NEG")){
        const uint8_t payload[]={0x4C,0x00,0x07,0x19,0x05,0x00,0x0E,0x20,0x00};
        ok=data.setManufacturerData(payload,sizeof(payload));
      } else if (!strcmp(s->id,"V150-BLE-HOMEPOD-SIRI")){
        // Apple's type 08, length 07 "Hey Siri" continuity event, HomePod
        // class 0x0007. This does not claim a real microphone was activated.
        const uint8_t payload[]={0x4C,0x00,0x08,0x07,0x01,0x02,0x03,
                                 0x04,0x00,0x07,0x00};
        ok=data.setManufacturerData(payload,sizeof(payload));
      } else if (strcmp(s->id, "BLE-IBEACON") == 0 ||
                 strcmp(s->id, "BLE-IBEACON-V2") == 0) {
        // 25-byte mfg data: Apple CID, iBeacon marker, 16-byte UUID,
        // big-endian major/minor and signed measured power.
        uint8_t payload[25] = {
          0x4C, 0x00, 0x02, 0x15,
          0x53, 0x51, 0x55, 0x41, 0x43, 0x48, 0x45, 0x4D,
          0x49, 0x54, 0x2D, 0x54, 0x45, 0x53, 0x54, 0x21,
          0x00, 0x01, 0x00, 0x02, 0xC5
        };
        if (strcmp(s->id, "BLE-IBEACON-V2") == 0) {
          // Same valid iBeacon structure, independent UUID + major/minor.
          payload[19] ^= 0x01; payload[21] = 0x03; payload[23] = 0x04;
        }
        ok = data.setManufacturerData(payload, sizeof(payload));
      } else {
        const uint8_t payload[] = {(uint8_t)(s->code & 0xFF),
                                   (uint8_t)(s->code >> 8), 0x53, 0x51, 0x45};
        ok = data.setManufacturerData(payload, sizeof(payload));
      }
      break;
    }
    default: return false;
  }
  if (!ok || data.getPayload().size() > 31u) return false;
  if (!g_adv->setAdvertisementData(data)) return false;
  return g_adv->start();
}

static void stopTx() {
  if (g_adv && g_bleInit) g_adv->stop();
  if (g_rawReady) {
#if defined(ARDUINO_ARCH_ESP32)
    esp_wifi_set_promiscuous(false);
#endif
    g_rawReady = false;
  }
  if (g_wifiVendorIE) {
    esp_wifi_set_vendor_ie(false, WIFI_VND_IE_TYPE_BEACON,
                           WIFI_VND_IE_ID_0, nullptr);
    g_wifiVendorIE = false;
  }
  if (WiFi.getMode() != WIFI_OFF) {
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_OFF);
  }
}

static void finish(const char* status = "ok") {
  if (g_active) truth("END", g_active, status);
  stopTx();
  g_active = nullptr;
  g_started = 0;
}

static void cancelAll() {
  dropSuite();
#if defined(SQE_CYD32)
  g_playlist=false;g_playlistPaused=false;g_playlistPauseRequested=false;
#endif
  finish("stopped");
  Serial.println("STATE,IDLE");
}

// Sweep Scope is a CYD-only setting; non-CYD boards always run the full scope
// and have no favorites, so the cyd32Ui* symbols are compiled out there.
static uint8_t currentSweepScope() {
#if defined(SQE_CYD32)
  return cyd32UiSweepScope();
#else
  return SqeSweepScope::All;
#endif
}
static bool scopeFavorite(size_t i) {
#if defined(SQE_CYD32)
  return cyd32UiIsFavorite(i);
#else
  (void)i; return false;
#endif
}
static bool suiteIncludes(size_t i) {
  if (!(g_suiteCategory < 0 ||
        static_cast<int>(deviceCategory(kScenarios[i])) == g_suiteCategory)) return false;
  if (!SqeSweepScope::includesScenario(kScenarios[i], g_suiteScope)) return false;
  if (g_suiteScope == SqeSweepScope::Favorites && !scopeFavorite(i)) return false;
  return true;
}

// ---- STX runtime (guarded by g_stxReport) ----

// Scan callback: pick WATCH_VERDICT adverts for the current session + case.
class StxScanCallbacks : public NimBLEScanCallbacks {
  void onResult(const NimBLEAdvertisedDevice* adv) override {
    if (!adv || !adv->haveManufacturerData()) return;
    const std::string md = adv->getManufacturerData(); // includes company ID
    if (md.size() < 2) return;
    const uint16_t cid = (uint16_t)((uint8_t)md[0] | ((uint8_t)md[1] << 8));
    if (cid != SqeStx::kCompanyId) return;
    SqeStx::Verdict v;
    if (!SqeStx::decodeVerdict((const uint8_t*)md.data() + 2, md.size() - 2, &v)) return;
    if (v.session != g_stxSession || v.caseIndex != g_stxCaseIdx) return;
    g_stxObserved = v.observedLabel;
    g_stxRssi = v.rssi;
    g_stxSeen = true; // latest matching verdict wins
  }
};
static StxScanCallbacks g_stxScanCb;

static void stxSavePref() {
  Preferences nvs;
  if (nvs.begin(kStxNs, false)) { nvs.putBool("on", g_stxReport); nvs.end(); }
}
static void stxLoadPref() {
  Preferences nvs;
  if (nvs.begin(kStxNs, true)) { g_stxReport = nvs.getBool("on", false); nvs.end(); }
}
// On the CYD the toggle lives in the touch UI (persisted there, like Sweep
// Scope); headless boards keep it in g_stxReport (serial STX ON/OFF + NVS).
static bool stxReportEnabled() {
#if defined(SQE_CYD32)
  return cyd32UiStxReport();
#else
  return g_stxReport;
#endif
}

// Advertise one EMIT_ANNOUNCE. Leaves the advert running; a BLE case's own
// advertiseBle() stops/replaces it, while a WiFi/raw case leaves it up (the
// spec wants ANNOUNCE repeated through WiFi cases, when the BLE radio is free).
static void stxAnnounce(uint8_t phase, uint16_t caseIndex, uint8_t expected) {
  if (!stxReportEnabled() || !beginBle()) return;
  uint8_t pay[SqeStx::kAnnounceLen];
  SqeStx::encodeAnnounce(pay, g_stxSession, sqeCatalogHash(), caseIndex, phase, expected);
  uint8_t mfg[2 + SqeStx::kAnnounceLen];
  mfg[0] = (uint8_t)(SqeStx::kCompanyId & 0xFF);
  mfg[1] = (uint8_t)(SqeStx::kCompanyId >> 8);
  memcpy(mfg + 2, pay, SqeStx::kAnnounceLen);
  NimBLEAdvertisementData data;
  data.setFlags(0x06);
  data.setManufacturerData(mfg, sizeof(mfg));
  g_adv->stop();
  g_adv->setAdvertisementData(data);
  g_adv->start();
}

// Begin listening for the just-finished case's verdict during the gap.
static void stxBeginGapScan() {
  if (!stxReportEnabled() || g_stxCaseIdx == SqeStx::kNoCase) return;
  g_stxSeen = false;
  NimBLEScan* scan = NimBLEDevice::getScan();
  if (!scan) return;
  scan->setScanCallbacks(&g_stxScanCb, true);
  scan->setActiveScan(false);
  scan->setInterval(100);
  scan->setWindow(75);
  scan->setDuplicateFilter(false);
  scan->start(kSuiteGapMs, false); // non-blocking; onResult fires async
}

// Score the case that was awaiting a verdict, then clear the slot.
static void stxFinalizeCase() {
  if (!stxReportEnabled() || g_stxCaseIdx == SqeStx::kNoCase) return;
  NimBLEScan* scan = NimBLEDevice::getScan();
  if (scan) scan->stop();
  const char* id = (g_stxCaseIdx < kScenarioCount) ? kScenarios[g_stxCaseIdx].id : "?";
  if (g_stxSeen) {
    const bool ok = SqeStx::pass(g_stxExpected, g_stxObserved);
    if (ok) ++g_stxPass; else ++g_stxFail;
    Serial.printf("VERDICT,%u,%s,%s,%s,%s,%d\n", (unsigned)g_stxCaseIdx, id,
                  ok ? "PASS" : "FAIL", SqeStx::labelName(g_stxExpected),
                  SqeStx::labelName(g_stxObserved), (int)g_stxRssi);
  } else {
    ++g_stxMissing;
    Serial.printf("VERDICT,%u,%s,NONE_RECV,%s,,0\n", (unsigned)g_stxCaseIdx, id,
                  SqeStx::labelName(g_stxExpected)); // no verdict != fail
  }
  g_stxCaseIdx = SqeStx::kNoCase;
  g_stxSeen = false;
}

static void stxSessionBegin() {
  if (!stxReportEnabled()) return;
  do { g_stxSession = (uint16_t)esp_random(); } while (g_stxSession == 0);
  g_stxCaseIdx = SqeStx::kNoCase;
  g_stxPass = g_stxFail = g_stxMissing = 0;
  Serial.printf("VERDICT,SESSION_BEGIN,%04X,%08lX\n",
                g_stxSession, (unsigned long)sqeCatalogHash());
  stxAnnounce(SqeStx::PHASE_BEGIN, SqeStx::kNoCase, SqeStx::L_NONE);
}

static void stxSessionEnd() {
  if (!stxReportEnabled() || g_stxSession == 0) return;
  stxFinalizeCase(); // score any case still outstanding
  stxAnnounce(SqeStx::PHASE_END, SqeStx::kNoCase, SqeStx::L_NONE);
  Serial.printf("VERDICT,SESSION_END,%04X,PASS,%u,FAIL,%u,NORECV,%u\n",
                g_stxSession, g_stxPass, g_stxFail, g_stxMissing);
  NimBLEScan* scan = NimBLEDevice::getScan();
  if (scan) scan->stop();
  if (g_adv) g_adv->stop();
  g_stxSession = 0;
}

bool sqeStxReportEnabled() { return stxReportEnabled(); }
void sqeSetStxReport(bool on) {
  if (stxReportEnabled() == on) return;
#if defined(SQE_CYD32)
  cyd32UiSetStxReport(on);   // UI owns the toggle (and persists it) on the CYD
#else
  g_stxReport = on;
  stxSavePref();
#endif
  Serial.printf("VERDICT,REPORT,%s\n", on ? "ON" : "OFF");
}

// ---- SquachMesh presence + peer discovery (idle only) ----
#if SQE_MESH
static SqeMesh::Table<8> g_meshPeers;
static bool     g_meshOn = false;          // headless-board toggle (serial/NVS)
static bool     g_meshAdvUp = false;       // presence advert currently set
static uint8_t  g_meshBody[SquachMesh::LEN_MAX]; // appearance body currently on air
static size_t   g_meshBodyLen = 0;
static uint32_t g_meshNextScan = 0;
static uint32_t g_meshNextPush = 0;
static const char* kMeshNs = "sqemesh";
static const uint32_t kMeshScanMs = 1500, kMeshScanEvery = 4000, kMeshTtlMs = 20000;

static bool meshEnabled() {
#if defined(SQE_CYD32)
  return cyd32UiMeshEnabled();
#else
  return g_meshOn;
#endif
}
static uint8_t meshOutfit() {
#if defined(SQE_CYD32)
  return cyd32UiOutfit();
#else
  return 0;
#endif
}
static uint8_t meshBackground() {
#if defined(SQE_CYD32)
  return cyd32UiBackground();
#else
  return 0;
#endif
}
#if !defined(SQE_CYD32)
static uint8_t g_meshNick = 0;   // headless boards hold the nick here
#endif
static uint8_t meshNickValue() {
#if defined(SQE_CYD32)
  return cyd32UiMeshNick();
#else
  return g_meshNick;
#endif
}

class MeshScanCallbacks : public NimBLEScanCallbacks {
  void onResult(const NimBLEAdvertisedDevice* adv) override {
    if (!adv || !adv->haveManufacturerData()) return;
    const std::string md = adv->getManufacturerData();  // includes company ID
    if (md.size() < 2) return;
    const uint16_t cid = (uint16_t)((uint8_t)md[0] | ((uint8_t)md[1] << 8));
    if (cid != SquachMesh::COMPANY_ID) return;
    SquachMesh::Peer p;
    if (!SquachMesh::decode((const uint8_t*)md.data() + 2, md.size() - 2, p)) return; // rejects SQT1
    const uint8_t* mac = adv->getAddress().getBase()->val;
    g_meshPeers.upsert(mac, p, (int8_t)adv->getRSSI(), millis());
  }
};
static MeshScanCallbacks g_meshScanCb;

// Build this device's current presence body (appearance from the live
// outfit/background + chosen nick). Returns the encoded length.
static size_t meshBuildBody(uint8_t* body) {
  SquachMesh::Peer me = SqeMesh::appearanceFromLook(meshOutfit(), meshBackground());
  me.nick = meshNickValue();
  return SquachMesh::encode(me, body);
}

static void meshBroadcast() {
  if (!beginBle()) return;
  uint8_t body[SquachMesh::LEN_MAX];
  const size_t n = meshBuildBody(body);
  uint8_t mfg[2 + SquachMesh::LEN_MAX];
  mfg[0] = (uint8_t)(SquachMesh::COMPANY_ID & 0xFF);
  mfg[1] = (uint8_t)(SquachMesh::COMPANY_ID >> 8);
  memcpy(mfg + 2, body, n);
  NimBLEAdvertisementData data;
  data.setFlags(0x06);
  data.setManufacturerData(mfg, 2 + n);
  g_adv->stop();
  g_adv->setAdvertisementData(data);
  g_adv->start();
  memcpy(g_meshBody, body, n);  // remember what's on air so we can detect changes
  g_meshBodyLen = n;
  g_meshAdvUp = true;
}

static void meshStop() {
  if (!g_meshAdvUp) return;
  NimBLEScan* scan = NimBLEDevice::getScan();
  if (scan) scan->stop();
  g_adv->stop();
  g_meshAdvUp = false;
}

static void meshPushPeers() {
#if defined(SQE_CYD32)
  Cyd32MeshPeer out[8];
  uint8_t k = 0;
  for (size_t i = 0; i < 8 && k < 8; ++i)
    if (g_meshPeers.e[i].used) {
      out[k].outfit = g_meshPeers.e[i].peer.outfit;
      out[k].shade  = g_meshPeers.e[i].peer.shade;
      out[k].nick   = g_meshPeers.e[i].peer.nick;
      out[k].rssi   = g_meshPeers.e[i].rssi;
      ++k;
    }
  cyd32UiSetMeshPeers(out, k);
#endif
}

// Called every loop. Presence + scanning run ONLY when fully idle, so the
// mesh never contends with a test emission, an STX session, or a Wi-Fi link.
static void meshTick() {
  const bool idle = !g_active && !g_suite && !g_wifiSta;
  if (!meshEnabled() || !idle) { meshStop(); return; }
  const uint32_t now = millis();
  if (!g_meshAdvUp) {
    meshBroadcast(); g_meshNextScan = now;
  } else {
    // Appearance can change (outfit/nick) while presence stays on; re-broadcast
    // so the watch always sees the look shown on screen, not a stale one.
    uint8_t body[SquachMesh::LEN_MAX];
    const size_t n = meshBuildBody(body);
    if (n != g_meshBodyLen || memcmp(body, g_meshBody, n) != 0) meshBroadcast();
  }
  if ((int32_t)(now - g_meshNextScan) >= 0) {
    NimBLEScan* scan = NimBLEDevice::getScan();
    if (scan) {
      scan->setScanCallbacks(&g_meshScanCb, false);
      scan->setActiveScan(false);
      scan->start(kMeshScanMs, false);
    }
    g_meshNextScan = now + kMeshScanEvery;
  }
  g_meshPeers.expire(now, kMeshTtlMs);
  if ((int32_t)(now - g_meshNextPush) >= 0) { meshPushPeers(); g_meshNextPush = now + 1000; }
}

// A test case is about to seize the radio: stand the mesh down until idle.
static void meshPauseForTest() { meshStop(); }

static void meshSerial(const String& cmd) {
  if (cmd.equalsIgnoreCase("MESH ON") || cmd.equalsIgnoreCase("MESH OFF")) {
    const bool on = cmd.endsWith("ON");
#if defined(SQE_CYD32)
    cyd32UiSetMeshEnabled(on);
#else
    g_meshOn = on;
    Preferences nvs; if (nvs.begin(kMeshNs, false)) { nvs.putBool("on", on); nvs.end(); }
#endif
    if (!on) meshStop();
    Serial.printf("MESH,PRESENCE,%s\n", on ? "ON" : "OFF");
  } else if (cmd.startsWith("MESH NICK ") || cmd.startsWith("mesh nick ")) {
    int n = cmd.substring(10).toInt();
    if (n < 0) n = 0;
#if defined(SQE_CYD32)
    cyd32UiSetMeshNick((uint8_t)n);
#else
    g_meshNick = (uint8_t)(n % 10);
    Preferences nvs; if (nvs.begin(kMeshNs, false)) { nvs.putUChar("nick", g_meshNick); nvs.end(); }
#endif
    Serial.printf("MESH,NICK,%u\n", meshNickValue());
  } else if (cmd.equalsIgnoreCase("MESH STATUS")) {
    Serial.printf("MESH,STATUS,%s,NICK,%u,PEERS,%u\n", meshEnabled() ? "ON" : "OFF",
                  meshNickValue(), (unsigned)g_meshPeers.count());
  } else if (cmd.equalsIgnoreCase("MESH PEERS")) {
    for (size_t i = 0; i < 8; ++i) if (g_meshPeers.e[i].used) {
      const uint8_t* a = g_meshPeers.e[i].addr;
      Serial.printf("MESH,PEER,%02X%02X%02X%02X%02X%02X,outfit=%u,shade=%u,%s,%ddBm\n",
                    a[0],a[1],a[2],a[3],a[4],a[5], g_meshPeers.e[i].peer.outfit,
                    g_meshPeers.e[i].peer.shade,
                    g_meshPeers.e[i].peer.custom ? g_meshPeers.e[i].peer.name : "indexed",
                    (int)g_meshPeers.e[i].rssi);
    }
    Serial.printf("MESH,PEERS,%u\n", (unsigned)g_meshPeers.count());
  }
}
static void meshLoadPref() {
#if !defined(SQE_CYD32)
  Preferences nvs; if (nvs.begin(kMeshNs, true)) {
    g_meshOn = nvs.getBool("on", false);
    g_meshNick = nvs.getUChar("nick", 0);
    nvs.end();
  }
#endif
}
#else  // !SQE_MESH
static void meshTick() {}
static void meshPauseForTest() {}
static void meshLoadPref() {}
static void meshSerial(const String&) {}
#endif // SQE_MESH

// ---- Wi-Fi manager runtime ----
static void wifiLoad() {
  Preferences nvs;
  if (nvs.begin(kWifiNs, true)) {
    if (nvs.getBytesLength("store") == sizeof(g_wifi))
      nvs.getBytes("store", &g_wifi, sizeof(g_wifi));
    nvs.end();
  }
  if (g_wifi.count > SqeWifiStore::kMaxNetworks) g_wifi.count = 0; // corrupt blob
  wifiPushUi();
}
static void wifiSave() {
  Preferences nvs;
  if (nvs.begin(kWifiNs, false)) { nvs.putBytes("store", &g_wifi, sizeof(g_wifi)); nvs.end(); }
  else Serial.println("WARN,WIFI_SAVE_UNAVAILABLE");
}
static void wifiList() {
  Serial.printf("WIFI,COUNT,%u\n", (unsigned)g_wifi.count);
  for (uint8_t i = 0; i < g_wifi.count; ++i)
    Serial.printf("WIFI,NET,%u,%s,%s\n", i, g_wifi.nets[i].ssid,
                  g_wifi.nets[i].pass[0] ? "SECURED" : "OPEN");
}
static void wifiStatus() {
  if (g_wifiSta && WiFi.status() == WL_CONNECTED)
    Serial.printf("WIFI,STATUS,CONNECTED,%s,%s,%d\n",
                  WiFi.SSID().c_str(), WiFi.localIP().toString().c_str(),
                  (int)WiFi.RSSI());
  else
    Serial.println("WIFI,STATUS,DISCONNECTED");
}
static void wifiDisconnect() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  g_wifiSta = false;
  Serial.println("WIFI,DISCONNECTED");
  wifiPushUi();
}
// Associate to saved network `index`. Idle only — never clobber a live test
// radio. Bounded blocking wait (the operator issued this by hand at idle).
static bool wifiJoin(int index) {
  if (g_active || g_suite) { Serial.println("ERROR,WIFI_REQUIRES_IDLE"); return false; }
  if (index < 0 || index >= (int)g_wifi.count) { Serial.println("ERROR,WIFI_NO_SUCH_NET"); return false; }
  const SqeWifiStore::Net& n = g_wifi.nets[index];
  Serial.printf("WIFI,JOINING,%s\n", n.ssid);
  WiFi.mode(WIFI_STA);
  WiFi.begin(n.ssid, n.pass[0] ? n.pass : nullptr);
  const uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 8000) delay(100);
  if (WiFi.status() == WL_CONNECTED) {
    g_wifiSta = true;
    Serial.printf("WIFI,CONNECTED,%s,%s\n", n.ssid, WiFi.localIP().toString().c_str());
    wifiPushUi();
    return true;
  }
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  g_wifiSta = false;
  Serial.printf("WIFI,JOIN_FAILED,%s\n", n.ssid);
  wifiPushUi();
  return false;
}
#if defined(SQE_CYD32)
// Push the saved list + connection status to the CYD Wi-Fi manager screen.
static void wifiPushUi() {
  const char* ssids[SqeWifiStore::kMaxNetworks];
  for (uint8_t i = 0; i < g_wifi.count; ++i) ssids[i] = g_wifi.nets[i].ssid;
  int connected = -1;
  if (g_wifiSta && WiFi.status() == WL_CONNECTED) {
    const String s = WiFi.SSID();
    connected = g_wifi.find(s.c_str());
  }
  cyd32UiSetWifiNets(ssids, g_wifi.count, connected);
  char st[48];
  if (connected >= 0 || (g_wifiSta && WiFi.status() == WL_CONNECTED))
    snprintf(st, sizeof(st), "CONNECTED %s", WiFi.localIP().toString().c_str());
  else
    snprintf(st, sizeof(st), "NOT CONNECTED");
  cyd32UiSetWifiStatus(st);
}
#else
static void wifiPushUi() {}
#endif

// A test case is about to seize the radio: the station link (if any) is lost.
static void wifiDropForTest() {
  if (!g_wifiSta) return;
  g_wifiSta = false;
  Serial.println("WIFI,DROPPED_FOR_TEST");
}
// Resolve a serial argument that is either a list index or an SSID.
static int wifiIndexFromArg(const String& arg) {
  String a = arg; a.trim();
  if (!a.length()) return -1;
  bool numeric = true;
  for (size_t i = 0; i < a.length(); ++i) if (!isdigit((unsigned char)a[i])) { numeric = false; break; }
  if (numeric) return a.toInt();
  return g_wifi.find(a.c_str());
}

// One entry point for serial SUITE, the CYD confirm screen and the C5 button.
// scope is a SqeSweepScope value limiting which cases run (ALL by default).
static void startSuite(int category, uint8_t scope) {
  cancelAll();
  dropResumeOffer();
  clearResume();
  if (category >= (int)kDeviceCategoryCount) category = -1;
  g_suiteCategory = category;
  g_suiteScope = scope;
  g_suiteTotal = 0;
  for (size_t i = 0; i < kScenarioCount; ++i) if (suiteIncludes(i)) ++g_suiteTotal;
  if (g_suiteTotal == 0) { // nothing matches this category+scope: do not start
    Serial.printf("SUITE,EMPTY,%s\n", category < 0 ? "ALL" :
                  deviceCategoryName(static_cast<DeviceCategory>(category)));
    return;
  }
  g_suite = true;
  g_suiteNext = 0;
  g_suiteDone = 0;
  g_suiteAt = millis();
  Serial.println("STATE,SUITE_START");
  Serial.printf("SUITE,%s,%u\n", category < 0 ? "ALL" :
                deviceCategoryName(static_cast<DeviceCategory>(category)), g_suiteTotal);
  stxSessionBegin();  // no-op unless verdict reporting is on
}

static unsigned suiteSize(int category, uint8_t scope) {
  unsigned n = 0;
  for (size_t i = 0; i < kScenarioCount; ++i) {
    if (!(category < 0 || static_cast<int>(deviceCategory(kScenarios[i])) == category)) continue;
    if (!SqeSweepScope::includesScenario(kScenarios[i], scope)) continue;
    if (scope == SqeSweepScope::Favorites && !scopeFavorite(i)) continue;
    ++n;
  }
  return n;
}
static const char* suiteName(int category) {
  return category < 0 ? "ALL" : deviceCategoryName(static_cast<DeviceCategory>(category));
}
// Boot: report (never run) a suite the last power-up did not finish.
static void loadResumeOffer() {
  Preferences nvs;
  SqeResume::Record r{};
  bool found = false;
  if (nvs.begin(kResumeNs, true)) {
    found = nvs.getBytesLength("rec") == sizeof(r) && nvs.getBytes("rec", &r, sizeof(r)) == sizeof(r);
    nvs.end();
  }
  if (!found) return;
  g_resumeSaved = true;  // present in NVS; DISCARD or a new suite erases it
  if (!SqeResume::usable(r, kScenarioCount, sqeCatalogHash(), kDeviceCategoryCount,
                         suiteSize(r.category, r.reserved))) {
    Serial.println("SUITE,RESUME_RECORD_STALE,DISCARDED");
    clearResume();
    return;
  }
  g_resumeOffer = r;
  g_resumeOffered = true;
  Serial.printf("SUITE,RESUMABLE,%s,%u,%u\n", suiteName(r.category),
                (unsigned)r.done, (unsigned)r.total);
  Serial.println("SUITE,RESUMABLE_HINT,RESUME continues; RESUME DISCARD forgets it; nothing transmits until then");
#if defined(SQE_CYD32)
  cyd32UiOfferResume(r.category, r.done, r.total);
#endif
}
static void resumeSuite() {
  if (!g_resumeOffered) { Serial.println("ERROR,no_suite_to_resume"); return; }
  if (g_active || g_suite) { Serial.println("ERROR,RESUME_REQUIRES_IDLE"); return; }
  const SqeResume::Record r = g_resumeOffer;
  startSuite(r.category, r.reserved);  // also clears the old record and the offer
  g_suiteNext = r.next;
  g_suiteDone = r.done;
  Serial.printf("STATE,SUITE_RESUMED,%u,%u\n", (unsigned)r.done, (unsigned)r.total);
}
static void discardResume() {
  if (!g_resumeOffered) { Serial.println("ERROR,no_suite_to_resume"); return; }
  dropResumeOffer();
  clearResume();
  Serial.println("STATE,RESUME_DISCARDED");
}

// "AXON", "drones", "cameras" ... -> category index by name prefix, or -2.
static int suiteCategoryFromText(const String& text) {
  for (size_t c = 0; c < kDeviceCategoryCount; ++c) {
    const char* name = deviceCategoryName(static_cast<DeviceCategory>(c));
    size_t i = 0;
    while (i < text.length() && name[i] &&
           tolower((unsigned char)text[i]) == tolower((unsigned char)name[i])) ++i;
    if (i == text.length() && i > 0) return (int)c;
  }
  return -2;
}

static bool isOuiOnly(const Scenario* s) {
  return s && (SquachDjiOuiLab::find(s->id)!=nullptr ||
               SquachUavVendorLab::find(s->id)!=nullptr ||
               SquachV150OuiLab::find(s->id)!=nullptr ||
               SquachForkOuiLab::find(s->id)!=nullptr ||
               SquachV150OuiExtended::find(s->id)!=nullptr ||
               SquachExtOuiLab::find(s->id)!=nullptr ||
               SquachV152OuiLab::find(s->id)!=nullptr ||
               SquachV154OuiLab::find(s->id)!=nullptr);
}
// CYD 3.2 time selection controls touchscreen RUN and every SUITE case.
// Other boards keep their existing 12-second default.
static uint32_t selectedDurationMs(){
#if defined(SQE_CYD32)
  return cyd32UiDurationMs();
#else
  return kDefaultMs;
#endif
}

static bool startScenario(const Scenario* s, uint32_t duration = kDefaultMs) {
  if (!s) return false;
  if (g_active) finish("interrupted");
  stopTx();
  wifiDropForTest();  // a test case seizes the radio; station link (if any) ends
  meshPauseForTest(); // and stand down SquachMesh presence/scan until idle
  ++g_caseNumber;
  g_address[0] = '\0';
  bool ok = false;
  if (s->kind == Kind::WifiAp) {
    const bool ouiTest=isOuiOnly(s);
    // The vendor-OUI fixtures contain NO Remote ID; the BSSID is the
    // selected registry prefix with a generated, synthetic 3-byte suffix.
    // Radio-hardware recovery for every ordinary SoftAP signature case.
    // Only BEGIN after the active AP BSSID matches the requested OUI.
    const uint8_t channel=s->code ? static_cast<uint8_t>(s->code) : 1;
    if(channel<1 || channel>11) wifiFailure("CHANNEL",ESP_ERR_INVALID_ARG);
    else for(unsigned attempt=1;attempt<=2 && !ok;++attempt){
      Serial.printf("RADIO,WIFI_AP_ATTEMPT,%s,%u\n",s->id,attempt);
      g_wifiFailureStage="UNKNOWN";g_wifiFailureCode=ESP_OK;
      if(beginWifiIdentity(s)){
        if(WiFi.softAP(s->text ? s->text : "SQE-LAB-AP",
                       "SquachLab2026!",channel,false,1))
          ok=verifyWifiApMac(s);
        else wifiFailure("SOFTAP_START");
      }
      if(!ok && attempt==1){
        Serial.printf("WARN,WIFI_AP_RETRY,%s,%s\n",s->id,g_wifiFailureStage);
        stopTx();
        delay(120);
      }
    }
    if(ouiTest && !ok)
      Serial.printf("ERROR,WIFI_OUI_CASE,%s,%s,%d\n",
                    s->id,g_wifiFailureStage,(int)g_wifiFailureCode);
  } else if (s->kind == Kind::WifiRemoteId) {
    // One bounded recovery after a failed Wi-Fi mode transition.
    for(unsigned attempt=1; attempt<=2 && !ok; ++attempt){
      Serial.printf("RADIO,WIFI_ATTEMPT,%s,%u\n",s->id,attempt);
      g_wifiFailureStage="UNKNOWN"; g_wifiFailureCode=ESP_OK;
      ok=startWifiRemote(s);
      if(!ok && attempt==1){
        Serial.printf("WARN,WIFI_RETRY,%s,%s\n",s->id,g_wifiFailureStage);
        stopTx();
        delay(120);
      }
    }
  } else if (s->kind == Kind::WifiRaw) {
    ok = startWifiRaw(s);
  } else {
    ok = advertiseBle(s);
  }
  if (!ok) {
    if(s->kind == Kind::WifiRemoteId || isOuiOnly(s))
      Serial.printf("ERROR,WIFI_CASE,%s,%s,%d\n",s->id,g_wifiFailureStage,(int)g_wifiFailureCode);
    truth("ERROR", s, "radio_start_failed");
    stopTx();
#if defined(SQE_CYD32)
    cyd32UiSetRadioError((s->kind == Kind::WifiRemoteId ||
          isOuiOnly(s)) ? g_wifiFailureStage : "RADIO_START");
#endif
    return false;
  }
#if defined(SQE_CYD32)
  cyd32UiSetRadioError(nullptr);
#endif
  g_active = s;
  g_started = millis();
  g_duration = duration;
  truth("BEGIN", s);
  if(isOuiOnly(s))
    Serial.printf("TEST,OUI_ONLY,%s,%s,NO_REMOTE_ID\n",s->id,g_address);
  Serial.printf("INFO,%s,%s,%s\n", s->id, s->expected, s->description);
  Serial.printf("IDENTITY,%s,%s\n", s->id, g_address);
  if (s->kind == Kind::WifiAp || s->kind == Kind::WifiRemoteId)
    Serial.printf("RADIO,CHANNEL,%u\n", s->code ? (unsigned)s->code : 1u);
  if (s->kind == Kind::WifiRaw)
    Serial.printf("RADIO,CHANNEL,%u\n", s->code ? (unsigned)s->code : 6u);
  return true;
}

#if defined(SQE_WAVESHARE_C5)
static const char* const kBoardName = "ESP32-C5-Waveshare-2.8";
#elif defined(SQE_CYD32)
static const char* const kBoardName = "ESP32-2432S032R-ST7798";
#else
static const char* const kBoardName = "ESP32-S3";
#endif

// VERSION,<firmware>,<build sha or local>,<board>,<case count>
static void printVersion() {
  Serial.printf("VERSION,%s,%s,%s,%u\n", SQE_FIRMWARE_VERSION, SQE_BUILD_SHA_TEXT,
                kBoardName, (unsigned)kScenarioCount);
}
// Workbench protocol (shared with the R14 LAB line): exact CI commit, and a
// count + ordered-ID fingerprint so a truncated LIST is never trusted.
static void printBuild() {
  const char* sha = SQE_BUILD_SHA_TEXT;
  Serial.printf("BUILD,SHA,%s\n", strlen(sha) == 40 ? sha : "UNSTAMPED");
}
static void printCatalog() {
  Serial.printf("CATALOG,%u,%08lX\n", (unsigned)kScenarioCount, (unsigned long)sqeCatalogHash());
}

// FIND,<number>,<id>,<name> for each match (number works with RUN <n>).
static void findCases(const String& query) {
  static constexpr unsigned kMaxShown = 40;
  unsigned shown = 0, total = 0;
  for (size_t i = 0; i < kScenarioCount; ++i) {
    char name[64] = {0};
    scenarioDeviceName(kScenarios[i], name, sizeof(name));
    if (!sqeContainsNoCase(kScenarios[i].id, query.c_str()) &&
        !sqeContainsNoCase(name, query.c_str())) continue;
    ++total;
    if (shown < kMaxShown) {
      Serial.printf("FIND,%u,%s,%s\n", (unsigned)(i + 1), kScenarios[i].id, name);
      ++shown;
    }
  }
  if (total > shown) Serial.printf("FIND,MORE,%u (narrow the search)\n", total - shown);
  Serial.printf("FIND,DONE,%u\n", total);
}

static void listCases() {
  for (size_t i = 0; i < kScenarioCount; ++i)
    Serial.printf("CASE,%s,%s,%s,%s\n", kScenarios[i].id,
                  (kScenarios[i].kind == Kind::WifiAp ||
                   kScenarios[i].kind == Kind::WifiRemoteId) ? "WIFI" : "BLE",
                  kScenarios[i].expected, kScenarios[i].description);
  // A complete LIST ends in a count and ordered-ID fingerprint.
  Serial.printf("LIST_END,%u,%08lX\n", (unsigned)kScenarioCount, (unsigned long)sqeCatalogHash());
}

static void help() {
  Serial.printf("SquachEmit LAB | %u cases | 115200 8N1 | all RF tests time-limited\n", (unsigned)kScenarioCount);
  Serial.println("HELP                  commands");
  Serial.println("LIST                  show all supported cases");
  Serial.println("RUN <ID> [seconds]    transmit 3..30s; default is selected TX time (CYD3.2) or 12s");
  Serial.println("RUN <n> [seconds]     same, by catalog number (see FIND)");
  Serial.println("FIND <text>           numbered cases whose ID or name contains text");
  Serial.println("VERSION               firmware version, build commit, board, case count");
  Serial.println("BUILD / CATALOG       build commit / case count + ID fingerprint (Workbench)");
  Serial.println("SUITE                 run each case with 2.4s off-air gaps");
  Serial.println("SUITE <category>      same, one device family only (e.g. SUITE AXON)");
  Serial.println("RESUME                continue a suite the board did not finish (power loss/reset)");
  Serial.println("RESUME DISCARD        forget that unfinished suite");
  Serial.println("STOP                  stop current case/suite immediately");
  Serial.println("STATUS                show current case and time remaining");
  Serial.println("HEALTH                show real heap, largest allocation, uptime, radio and serial status");
  Serial.println("RX RESULT <id> <class> <rssi> <status> - PC-reported receiver observation (not RF verified by transmitter)");
  Serial.println("IDENTITY              current synthetic case MAC");
  Serial.println("Remote ID profiles are synthetic; no genuine vendor serials or flight links.");
  Serial.println("BLE5 extended/coded PHY and Wi-Fi NAN: OFFLINE FIXTURES ONLY.");
  Serial.println("Single 2.4GHz radio: BLE and Wi-Fi scenarios are exclusive.");
#if defined(SQE_CYD32)
  Serial.println("UI ON/OFF/GET, UI TOUCH x y DOWN|MOVE|UP — local software-rendered desktop UI");
  Serial.println("UI STATE transmits only navigation and test state; no LCD pixel readback.");
#endif
#if defined(SQE_CYD32)
  Serial.println("Tap TX TIME on the home screen to set 3..30s for RUN and SUITE.");
  Serial.println("CALTOUCH             reset landscape touchscreen fit (idle only)");
  Serial.println("CALTOUCH PORTRAIT    rerun portrait 5-point touch wizard (portrait+idle)");
  Serial.println("TOUCH STATUS         report saved portrait calibration and edge-rescue count");
  Serial.println("TOUCH TRACE ON|OFF   log physical touch pressure and coordinates (115200)");
  Serial.println("COLORS               show idle-only RED/GREEN/BLUE/WHITE/BLACK test");
  Serial.println("INVERT ON|OFF        save absolute panel inversion state");
  Serial.println("PUSH ON|OFF          optimized FramePush vs stock TFT_eSPI (A/B, reboot resets)");
  Serial.println("PUSH STATUS          report push mode, rows, hash/wire timings and fallback count");
#endif
}

// UI state is opt-in and is not coupled to receiver LOG evidence, RF test
// dispatch, baud switching or any physical TFT readback.
static bool g_uiStreamOn=false;
static bool g_uiStatePending=false;
static void command(String cmd) {
  cmd.trim();
  if (!cmd.length()) return;
  if (cmd.startsWith("UI ") || cmd.startsWith("ui ")) {
#if defined(SQE_CYD32)
    cmd.toUpperCase();
    if(cmd=="UI ON"){
      g_uiStreamOn=true;g_uiStatePending=true;
      cyd32UiSetPcControl(true);
      Serial.println("UI READY 1 320 240 MODEL");
      return;
    }
    if(cmd=="UI OFF"){
      g_uiStreamOn=false;g_uiStatePending=false;
      cyd32UiSetPcControl(false);
      cyd32UiRemoteTouch(0,0,"UP");
      Serial.println("UI OFF OK");
      return;
    }
    if(cmd=="UI GET"){
      g_uiStatePending=true;return;
    }
    unsigned x=0,y=0;char phase[8]={0};char garbage=0;
    if(sscanf(cmd.c_str(),"UI TOUCH %u %u %7s %c",&x,&y,phase,&garbage)==3
       && x<480 && y<480
       && cyd32UiRemoteTouch((uint16_t)x,(uint16_t)y,phase)){
      g_uiStatePending=true;
      Serial.println("UI TOUCH OK");
      return;
    }
    Serial.println("UI ERROR UNSUPPORTED_COMMAND");
#else
    Serial.println("UI ERROR UNSUPPORTED_BOARD");
#endif
    return;
  }
  // Old pixel-capture commands intentionally do nothing in R7. No
  // accidental GRAM readback or 2Mbps handoff is possible from desktop.
  if(cmd.startsWith("MIRROR ")||cmd.startsWith("mirror ")){
    Serial.println("MIRROR ERROR REMOVED_USE_UI_STATE");
    return;
  }
  if(cmd.startsWith("RX RESULT ")){
#if defined(SQE_CYD32)
    char id[60]={0},cls[28]={0},status[16]={0},extra=0;
    int rssi=0;
    if(sscanf(cmd.c_str(),"RX RESULT %59s %27s %d %15s %c",id,cls,&rssi,status,&extra)==4 &&
       rssi>=-127&&rssi<=20 && findScenario(id) &&
       (!strcmp(status,"VERIFIED")||!strcmp(status,"CANDIDATE")||!strcmp(status,"UNVERIFIED"))){
      cyd32UiRecordReceiverEvidence(id,cls,rssi,status);
      Serial.println("RX REPORT ACCEPTED - PC-REPORTED, NOT INDEPENDENT RF EVIDENCE");
    }else Serial.println("RX ERROR INVALID_REPORT");
#else
    Serial.println("RX ERROR UNSUPPORTED_BOARD");
#endif
    return;
  }
  if (cmd.equalsIgnoreCase("HEALTH")) {
    Serial.printf("HEALTH,heap=%lu,largest=%lu,uptime=%lu,tx=%u,serial_free=%u\n",
      (unsigned long)ESP.getFreeHeap(),(unsigned long)ESP.getMaxAllocHeap(),
      (unsigned long)(millis()/1000UL),g_active?1u:0u,
      (unsigned)Serial.availableForWrite());return;
  }
  if (cmd.equalsIgnoreCase("HELP") || cmd == "?") { help(); return; }
  if (cmd.equalsIgnoreCase("LIST")) { listCases(); return; }
  if (cmd.equalsIgnoreCase("VERSION")) { printVersion(); return; }
  if (cmd.equalsIgnoreCase("BUILD")) { printBuild(); return; }
  if (cmd.equalsIgnoreCase("CATALOG")) { printCatalog(); return; }
  if (cmd.startsWith("FIND ") || cmd.startsWith("find ")) {
    String q = cmd.substring(5); q.trim();
    if (!q.length()) { Serial.println("ERROR,find_needs_text"); return; }
    findCases(q); return;
  }
  if (cmd.equalsIgnoreCase("STOP")) { cancelAll(); return; }
#if defined(SQE_CYD32)
  if (cmd.equalsIgnoreCase("STX ON"))  { sqeSetStxReport(true);  return; }
  if (cmd.equalsIgnoreCase("STX OFF")) { sqeSetStxReport(false); return; }
  if (cmd.equalsIgnoreCase("STX STATUS")) {
    Serial.printf("VERDICT,REPORT,%s\n", sqeStxReportEnabled() ? "ON" : "OFF");
    return;
  }
  if (cmd.equalsIgnoreCase("WIFI LIST"))       { wifiList(); return; }
  if (cmd.equalsIgnoreCase("WIFI STATUS"))     { wifiStatus(); return; }
  if (cmd.equalsIgnoreCase("WIFI DISCONNECT")) { wifiDisconnect(); return; }
  if (cmd.startsWith("WIFI ADD ") || cmd.startsWith("wifi add ")) {
    String rest = cmd.substring(9); rest.trim();
    const int sp = rest.indexOf(' ');
    const String ssid = (sp < 0 ? rest : rest.substring(0, sp));
    const String pass = (sp < 0 ? String("") : rest.substring(sp + 1));
    if (g_wifi.add(ssid.c_str(), pass.c_str())) { wifiSave(); wifiPushUi(); Serial.printf("WIFI,ADDED,%s\n", ssid.c_str()); }
    else Serial.println("ERROR,WIFI_ADD (empty/too-long SSID, pass>63, or list full)");
    return;
  }
  if (cmd.startsWith("WIFI REMOVE ") || cmd.startsWith("wifi remove ")) {
    const int idx = wifiIndexFromArg(cmd.substring(12));
    if (idx >= 0 && idx < (int)g_wifi.count) { g_wifi.removeAt(idx); wifiSave(); wifiPushUi(); Serial.println("WIFI,REMOVED"); }
    else Serial.println("ERROR,WIFI_NO_SUCH_NET");
    return;
  }
  if (cmd.startsWith("WIFI JOIN ") || cmd.startsWith("wifi join ")) {
    wifiJoin(wifiIndexFromArg(cmd.substring(10)));
    return;
  }
  if (cmd.startsWith("MESH ") || cmd.startsWith("mesh ")) { meshSerial(cmd); return; }
  if (cmd.equalsIgnoreCase("PUSH ON")) { cyd32UiSetFramePush(true); return; }
  if (cmd.equalsIgnoreCase("PUSH OFF")) { cyd32UiSetFramePush(false); return; }
  if (cmd.equalsIgnoreCase("PUSH STATUS")) { cyd32UiPrintFramePushStatus(); return; }
  if (cmd.equalsIgnoreCase("TOUCH STATUS")) { cyd32UiPrintTouchStatus(); return; }
  if (cmd.equalsIgnoreCase("TOUCH TRACE ON")) { cyd32UiSetTouchTrace(true); return; }
  if (cmd.equalsIgnoreCase("TOUCH TRACE OFF")) { cyd32UiSetTouchTrace(false); return; }
  if (cmd.equalsIgnoreCase("CALTOUCH PORTRAIT")) {
    if(g_active||g_suite||g_playlist){
      Serial.println("ERROR,CALTOUCH_REQUIRES_IDLE");
      return;
    }
    cyd32UiCalibratePortraitTouch(); return;
  }
  // Touch recalibration removes the only local STOP control until the
  // blocking calibration completes. NEVER start it with RF/suite/playlist
  // active, including the off-air gap between suite/playlist cases.
  if (cmd.equalsIgnoreCase("CALTOUCH")) {
    if (g_active || g_suite || g_playlist) {
      Serial.println("ERROR,CALTOUCH_REQUIRES_IDLE");
      return;
    }
    cyd32UiResetCalibration(); return;
  }
  if (cmd.equalsIgnoreCase("INVERT ON")) { cyd32UiSetInversion(true); return; }
  if (cmd.equalsIgnoreCase("INVERT OFF")) { cyd32UiSetInversion(false); return; }
  if (cmd.equalsIgnoreCase("COLORS")) {
    if (g_active || g_suite || g_playlist) {Serial.println("ERROR,COLORS_REQUIRES_IDLE");return;}
    cyd32UiColorBars();return;
  }
#endif
  if (cmd.equalsIgnoreCase("IDENTITY")) {
    Serial.printf("IDENTITY,%s,%s,%lu\n",g_active?g_active->id:"IDLE",
                  g_active?g_address:"",(unsigned long)g_radioIdentity);
    return;
  }
  if (cmd.equalsIgnoreCase("STATUS")) {
    const uint32_t now = millis();
    const uint32_t left = g_active ? (g_duration > now - g_started ? g_duration - (now - g_started) : 0) : 0;
    Serial.printf("STATUS,%s,%lu,%s\n", g_active ? g_active->id : "IDLE",
                  (unsigned long)left, g_suite ? "SUITE" : "MANUAL");
    return;
  }
  if (cmd.equalsIgnoreCase("SUITE")) { startSuite(-1, currentSweepScope()); return; }
  if (cmd.equalsIgnoreCase("RESUME")) { resumeSuite(); return; }
  if (cmd.equalsIgnoreCase("RESUME DISCARD")) { discardResume(); return; }
  if (cmd.startsWith("SUITE ") || cmd.startsWith("suite ")) {
    String which = cmd.substring(6); which.trim();
    const int category = suiteCategoryFromText(which);
    if (category < 0) { Serial.println("ERROR,unknown_category (e.g. SUITE AXON)"); return; }
    startSuite(category, currentSweepScope());
    return;
  }
  if (cmd.startsWith("RUN ") || cmd.startsWith("run ")) {
    cmd = cmd.substring(4);
    cmd.trim();
    const int space = cmd.indexOf(' ');
    String id = (space < 0 ? cmd : cmd.substring(0, space));
    id.toUpperCase();
    // An all-digit token is a 1-based catalog number (as printed by FIND).
    bool number = id.length() > 0;
    for (unsigned i = 0; number && i < id.length(); ++i)
      number = id[i] >= '0' && id[i] <= '9';
    const Scenario* s = number ? sqeScenarioByNumber(sqeParseCaseNumber(id.c_str()))
                               : findScenario(id.c_str());
    if (!s) { Serial.println(number ? "ERROR,unknown_number (use FIND)" : "ERROR,unknown_id (use LIST)"); return; }
    uint32_t duration = selectedDurationMs();
    if (space >= 0) {
      String seconds = cmd.substring(space + 1);
      seconds.trim();
      // Digits only: reject "12abc", "5 7", "+9" or "0x10" instead of
      // letting toInt() silently accept a prefix.
      bool digits = seconds.length() > 0 && seconds.length() <= 2;
      for (unsigned i = 0; digits && i < seconds.length(); ++i)
        digits = seconds[i] >= '0' && seconds[i] <= '9';
      const long sec = digits ? seconds.toInt() : 0;
      if (!digits || sec < 3 || sec > 30) {
        Serial.println("ERROR,seconds_must_be_3_to_30"); return;
      }
      duration = (uint32_t)sec * 1000UL;
    }
    dropSuite();
#if defined(SQE_CYD32)
    g_playlist=false;g_playlistPaused=false;g_playlistPauseRequested=false;
#endif
    startScenario(s, duration);
    return;
  }
  Serial.println("ERROR,unknown_command (use HELP)");
}

void setup() {
  Serial.begin(115200);
  const uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 1800) delay(10);
  WiFi.mode(WIFI_OFF);
  stxLoadPref();  // restore the "Report verdicts (SquashMesh)" toggle
  wifiLoad();     // restore saved station-mode networks
  meshLoadPref(); // restore the SquashMesh presence toggle (headless boards)
  #if defined(SQE_WAVESHARE_C5)
  Serial.printf("BOOT,SquachEmit," SQE_FIRMWARE_VERSION ",ESP32-C5-Waveshare-2.8,%u-CASES\n", (unsigned)kScenarioCount);
  printVersion();
  printBuild();
  printCatalog();
  c5UiBegin();
  loadResumeOffer();
#elif defined(SQE_CYD32)
  Serial.printf("BOOT,SquachEmit," SQE_FIRMWARE_VERSION ",ESP32-2432S032R-ST7798,%u-CASES-TXTIME\n", (unsigned)kScenarioCount);
  printVersion();
  printBuild();
  printCatalog();
  cyd32UiBegin();
  cyd32UiSetResetReason((unsigned)esp_reset_reason());
  loadResumeOffer();
#else
  Serial.printf("BOOT,SquachEmit," SQE_FIRMWARE_VERSION ",ESP32-S3,%u-CASES\n", (unsigned)kScenarioCount);
  printVersion();
  printBuild();
  printCatalog();
  loadResumeOffer();
#endif
  help();
}

void loop() {
  meshTick();  // SquachMesh presence + peer discovery, self-gated to idle
  while (Serial.available() > 0) {
    const int ch = Serial.read();
    if (ch == '\n' || ch == '\r') {
      // Never execute a truncated command: an overlong line could otherwise
      // collapse into a different, valid one.
      if (g_lineOverflow) Serial.println("ERROR,line_too_long (max 100)");
      else if (g_line.length()) command(g_line);
      g_line = ""; g_lineOverflow = false;
    } else if (ch >= 32 && ch <= 126) {
      if (g_line.length() < kMaxLine) g_line += (char)ch;
      else g_lineOverflow = true;
    }
  }
  const uint32_t now = millis();
  if (g_active && g_active->kind == Kind::WifiRaw) serviceRawWifi(g_active);
  if (g_active && g_active->kind == Kind::BleRemoteId && now - g_lastRotation >= kRemoteRotationMs) {
    const uint8_t parts = scenarioIs(g_active, "BLE-DRONE") ? 3 :
                          scenarioIs(g_active, "RID-NO-OPERATOR") ? 2 : 4;
    g_remotePart = (g_remotePart + 1) % parts;
    g_lastRotation = now;
    if (!advertiseRemote(g_remotePart, g_active)) {
      finish("remote_rotation_failed");
      dropSuite();
    }
  }
  if (g_active && now - g_started >= g_duration) {
    finish();
    g_suiteAt = millis() + kSuiteGapMs;
    if (g_suite) stxBeginGapScan();  // listen for this case's verdict in the gap
#if defined(SQE_CYD32)
    g_playlistAt = millis() + 3000UL;
#endif
  }
  if (g_suite && !g_active && (int32_t)(millis() - g_suiteAt) >= 0) {
    stxFinalizeCase();  // score the case whose gap just elapsed (if any)
    while (g_suiteNext < kScenarioCount && !suiteIncludes(g_suiteNext)) ++g_suiteNext;
    if (g_suiteNext >= kScenarioCount) {
      Serial.println("STATE,SUITE_DONE");
      dropSuite();
    } else {
      // Saved before the radio starts: if power drops during this case,
      // RESUME re-sends it rather than skipping it.
      saveResume(g_suiteNext, g_suiteDone);
      ++g_suiteDone;
      // Announce the case before its radio starts so the watch can score it.
      g_stxCaseIdx = (uint16_t)g_suiteNext;
      g_stxExpected = SqeStx::labelCode(kScenarios[g_suiteNext].expected);
      stxAnnounce(SqeStx::PHASE_CASE, (uint16_t)g_suiteNext, g_stxExpected);
      if (!startScenario(&kScenarios[g_suiteNext++],selectedDurationMs())) {
        dropSuite();
        Serial.println("STATE,SUITE_ABORTED");
      }
    }
  }
#if defined(SQE_CYD32)
  if(g_playlist && !g_active){
    if(g_playlistPauseRequested){
      g_playlistPaused=true;g_playlistPauseRequested=false;
      Serial.println("STATE,PLAYLIST_PAUSED");
    }
    if(!g_playlistPaused&&(int32_t)(millis()-g_playlistAt)>=0){
      const Scenario* next=cyd32UiFavoriteAt(g_playlistNext);
      if(!next){g_playlist=false;Serial.println("STATE,PLAYLIST_DONE");}
      else{
        ++g_playlistNext;
        if(!startScenario(next,selectedDurationMs())){
          g_playlist=false;Serial.println("STATE,PLAYLIST_ABORTED");
        }
      }
    }
  }
#endif
#if defined(SQE_WAVESHARE_C5) || defined(SQE_CYD32)
  const uint32_t current = millis();
  const uint32_t remaining = (g_active && g_duration > current-g_started)
    ? g_duration-(current-g_started) : 0;
#if defined(SQE_CYD32)
  cyd32UiSetPlaylistState(g_playlist,g_playlistPaused,(unsigned)g_playlistNext,
                         (unsigned)cyd32UiFavoriteCount());
  if (g_suite) {
    // Rough time left: the cases still to start plus the current one's tail.
    const uint32_t perCase = selectedDurationMs() + kSuiteGapMs;
    const uint32_t left = (g_suiteTotal > g_suiteDone ? g_suiteTotal - g_suiteDone : 0) * perCase
                        + remaining + (g_active ? kSuiteGapMs : 0);
    cyd32UiSetSuiteProgress(g_suiteDone, g_suiteTotal, left / 1000u);
  } else {
    cyd32UiSetSuiteProgress(0, 0, 0);
  }
  const Cyd32UiAction action = cyd32UiTick(
      g_active ? g_active->id : nullptr, remaining, g_suite||g_playlist);
  switch(action) {
    case Cyd32UiAction::Run: {
      const Scenario* chosen = cyd32UiSelection();
      if(chosen)cyd32UiNoteRunAction();
      if(chosen) {
        const bool ouiCase=isOuiOnly(chosen);
        Serial.printf("UI,RUN_TAP,%s,%s\n",chosen->id,
              ouiCase?"WIFI_OUI":chosen->kind==Kind::WifiRemoteId?"WIFI_RID":"OTHER");
        dropSuite();g_playlist=false;g_playlistPaused=false;g_playlistPauseRequested=false;
        if(chosen->kind==Kind::WifiRemoteId || ouiCase) {
          cyd32UiSetRadioStarting(chosen->id);
          // Render the accepted touch before the potentially blocking Wi-Fi
          // init, so an operator sees a response even when startup fails.
          cyd32UiTick(nullptr,0,false);
        }
        Serial.printf("UI,RUN_DISPATCH,%s\n",chosen->id);
        startScenario(chosen,selectedDurationMs());
      } else {
        Serial.println("ERROR,UI_RUN_NO_SELECTION");
        cyd32UiSetRadioError("NO_SELECTION");
      }
      break;
    }
    case Cyd32UiAction::Stop: cancelAll(); break;
    case Cyd32UiAction::PlaylistStart:
      cancelAll();
      if(cyd32UiFavoriteCount()){
        g_playlist=true;g_playlistNext=0;g_playlistAt=millis()+200;
        Serial.println("STATE,PLAYLIST_START");
      }
      break;
    case Cyd32UiAction::PlaylistPause:
      if(g_playlist){
        if(g_active)g_playlistPauseRequested=true;
        else {g_playlistPaused=true;Serial.println("STATE,PLAYLIST_PAUSED");}
      }
      break;
    case Cyd32UiAction::PlaylistResume:
      if(g_playlist&&g_playlistPaused){
        g_playlistPaused=false;g_playlistPauseRequested=false;
        g_playlistAt=millis()+3000UL;
        Serial.println("STATE,PLAYLIST_RESUMED");
      }
      break;
    case Cyd32UiAction::Suite:
      // A touch must never interrupt live RF or restart a running suite
      // (SUITE sits beside STOP). Serial SUITE remains an explicit command.
      if(g_active||g_suite||g_playlist){
        Serial.println("UI,SUITE_IGNORED_WHILE_BUSY");
        break;
      }
      startSuite(cyd32UiSuiteCategory(), cyd32UiSweepScope());
      break;
    case Cyd32UiAction::Resume:
      if(g_active||g_suite||g_playlist){Serial.println("UI,RESUME_IGNORED_WHILE_BUSY");break;}
      resumeSuite();
      break;
    case Cyd32UiAction::ResumeDiscard:
      discardResume();
      break;
    case Cyd32UiAction::WifiJoin:
      wifiJoin(cyd32UiWifiSelection());
      break;
    case Cyd32UiAction::WifiForget: {
      const int i = cyd32UiWifiSelection();
      if (i >= 0 && i < (int)g_wifi.count) { g_wifi.removeAt(i); wifiSave(); wifiPushUi(); }
      break;
    }
    case Cyd32UiAction::WifiAdd:
      if (g_wifi.add(cyd32UiPendingSsid(), cyd32UiPendingPass())) { wifiSave(); wifiPushUi(); }
      else Serial.println("ERROR,WIFI_ADD");
      break;
    default: break;
  }
#else
  switch(c5UiTick(g_active ? g_active->id : nullptr,remaining,g_suite)){
    case C5UiAction::Run: {
      const Scenario* selected=c5UiSelection();
      if(selected){dropSuite();startScenario(selected);}
      break;
    }
    case C5UiAction::Stop: cancelAll(); break;
    case C5UiAction::Suite:
      if(g_active||g_suite){Serial.println("UI,SUITE_IGNORED_WHILE_BUSY");break;}
      startSuite(-1, SqeSweepScope::All);
      break;
    default: break;
  }
#endif
  // The CYD remains authoritative for navigation, selection and RF.
  // Only tiny UI records are sent; no LCD readback or huge pixel streams.
#if defined(SQE_CYD32)
  if(g_uiStreamOn||g_uiStatePending){
    cyd32UiStreamState(g_active?g_active->id:nullptr,remaining,g_suite,g_uiStatePending);
    g_uiStatePending=false;
  }
#endif
#endif
  delay(5);
}
