#pragma once
#include <stdint.h>
#include <stddef.h>
struct Scenario;
enum class Cyd32UiAction : uint8_t { None, Run, Stop, Suite, PlaylistStart, PlaylistPause, PlaylistResume, Resume, ResumeDiscard,
  WifiJoin, WifiForget, WifiAdd };
// TFT_eSPI + on-board XPT2046, separate NVS touch calibration namespace.
// Does not access SquachWatch's own settings, except flashing a shared PCB
// will replace whichever application was installed.
void cyd32UiBegin();
Cyd32UiAction cyd32UiTick(const char* activeId, uint32_t remainingMs, bool suiteRunning);
const Scenario* cyd32UiSelection();
// User-selected 3..30 second duration, persisted in CYD32 NVS.
uint32_t cyd32UiDurationMs();
void cyd32UiResetCalibration();
// Portrait-only touch recalibration (call from the idle-gated serial handler).
void cyd32UiCalibratePortraitTouch();
// Hardware diagnostics for edge pressure and calibrated touch coordinates.
void cyd32UiSetTouchTrace(bool enabled);
void cyd32UiPrintTouchStatus();
void cyd32UiSetInversion(bool enabled);
bool cyd32UiInversion();
void cyd32UiColorBars();
// A/B comparison of SquachWatch overlapped row transfers vs TFT_eSPI.
// PUSH ON (LAB default), PUSH OFF (immediate safe fallback), PUSH STATUS.
void cyd32UiSetFramePush(bool enabled);
void cyd32UiPrintFramePushStatus();

// Show/clear last radio startup stage on the CYD 3.2 home screen.
void cyd32UiSetRadioError(const char* stage);

// Acknowledge a Wi-Fi RUN touch before the radio driver blocks.
void cyd32UiSetRadioStarting(const char* scenarioId);
// Humor-only event notification; never affects RF execution or test results.
void cyd32UiNoteRunAction();

// Stream the device's canonical UI *state*, never a TFT/GRAM screenshot.
void cyd32UiStreamState(const char* activeId,uint32_t remainingMs,
                        bool suiteRunning,bool force=false);
// Inject mouse/pen state into the exact native touchscreen hit-testing path.
bool cyd32UiRemoteTouch(uint16_t x,uint16_t y,const char* phase);
void cyd32UiRecordResult(const char* id,const char* status,uint32_t atMs);

// Attended favorites playlist: manual start, bounded cooldown, physical STOP.
size_t cyd32UiFavoriteCount();
const Scenario* cyd32UiFavoriteAt(size_t rank);
void cyd32UiSetPlaylistState(bool running,bool paused,unsigned index,unsigned total);
// Category chosen on the RUN ALL confirm screen for the latest Suite action
// (-1 = whole catalog; otherwise a DeviceCategory index).
int cyd32UiSuiteCategory();
// Sweep Scope (SqeSweepScope value) chosen in Settings > Testing, and the
// starred-case bit, so main.cpp filters a RUN ALL to the selected scope.
uint8_t cyd32UiSweepScope();
// Equipped Squachy outfit (0..21) and background (0..10), for the SquachMesh
// appearance the emitter broadcasts.
uint8_t cyd32UiOutfit();
uint8_t cyd32UiBackground();
// SquachMesh presence/discovery toggle + discovered-peer list (pushed by main).
bool cyd32UiMeshEnabled();
void cyd32UiSetMeshEnabled(bool on);
// This emitter's broadcast nickname index (0..9 into the shared NICKNAMES).
uint8_t cyd32UiMeshNick();
void cyd32UiSetMeshNick(uint8_t nick);
struct Cyd32MeshPeer { uint8_t outfit; uint8_t shade; uint8_t nick; int8_t rssi; };
void cyd32UiSetMeshPeers(const Cyd32MeshPeer* peers, uint8_t count);
// "Report verdicts (SquashMesh)" toggle (Settings > Testing): main.cpp reads
// it to decide whether a run announces cases and scores SquachWatch verdicts.
bool cyd32UiStxReport();
void cyd32UiSetStxReport(bool on);
// Wi-Fi manager (Settings > System > WIFI NETWORKS). main.cpp owns the saved-
// network store and pushes it here for display; the touch UI returns
// WifiJoin/WifiForget (acting on cyd32UiWifiSelection()) and WifiAdd (reading
// cyd32UiPendingSsid()/cyd32UiPendingPass() from the on-screen keyboard).
void cyd32UiSetWifiNets(const char* const* ssids, uint8_t count, int connectedIndex);
void cyd32UiSetWifiStatus(const char* status);
int  cyd32UiWifiSelection();
const char* cyd32UiPendingSsid();
const char* cyd32UiPendingPass();
bool cyd32UiIsFavorite(size_t index);
// Suite position (1-based case number within the run), run size and a
// rough time-left estimate; total 0 hides the progress display.
void cyd32UiSetSuiteProgress(unsigned position,unsigned total,uint32_t etaSeconds);
// A suite the previous power-up did not finish (category -1 = all cases;
// `done` cases finished out of `total`). The CYD asks RESUME / LATER /
// DISCARD; it never resumes on its own.
void cyd32UiOfferResume(int category,unsigned done,unsigned total);
void cyd32UiClearResumeOffer();

void cyd32UiSetPcControl(bool enabled);
void cyd32UiSetResetReason(unsigned reason);
void cyd32UiRecordIdentity(const char* id,const char* mac);

void cyd32UiRecordTxEvent(const char* event,const char* status,uint32_t duration);
void cyd32UiRecordReceiverEvidence(const char* id,const char* classification,int rssi,const char* quality);
