// SquachMesh Test Extension (STX) — pass/fail handoff wire format.
//
// Single source of truth: claude/SquachMesh-Test-Protocol.md (STX draft v1).
// This header is the emit-side codec; the watch side implements the same bytes.
// Pure and host-testable: no Arduino/NimBLE dependency lives here.
//
// NOTE on the ANNOUNCE layout: the spec's prose offset-table and its "16 bytes"
// line are internally inconsistent, but the spec's **test vectors** are declared
// authoritative ("build both sides to it ... both sides unit-test against
// these"). This codec is built to the vectors, which put case_index at offset
// 12 and make EMIT_ANNOUNCE 18 bytes long. Both sides must match the vectors.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>

namespace SqeStx {

static const uint8_t  kMagic[4]   = {0x53, 0x51, 0x54, 0x31}; // "SQT1"
static const uint8_t  kVersion    = 1;
static const uint16_t kCompanyId  = 0xFFFF;   // shares SquachMesh company ID
static const uint16_t kNoCase     = 0xFFFF;   // case_index sentinel
static const size_t   kAnnounceLen = 18;      // per spec test vector
static const size_t   kVerdictLen  = 14;

enum Kind  : uint8_t { KIND_ANNOUNCE = 1, KIND_VERDICT = 2 };
enum Phase : uint8_t { PHASE_BEGIN = 0, PHASE_CASE = 1, PHASE_END = 2 };
enum Flag  : uint8_t { FLAG_FINAL = 0x01 };

// Catalog classification codes. Fixed and append-only — never renumber.
enum Label : uint8_t {
  L_NONE = 0, L_FLOCK = 1, L_AXON = 2, L_DRONE = 3, L_CAMERA = 4,
  L_LISTENER = 5, L_RING = 6, L_META = 7, L_SKIMMER = 8, L_HACKER = 9,
  L_ALPR = 10, L_RAVEN = 11, L_TILE = 12, L_GOOGLE_TAG = 13,
  L_SAMSUNG_TAG = 14, L_AIRTAG = 15, L_IBEACON = 16, L_EVILTWIN = 17,
  L_DEAUTH = 18, L_UNKNOWN = 255
};

struct LabelMap { const char* name; uint8_t code; };
inline const LabelMap* labelTable(size_t& n) {
  static const LabelMap kTable[] = {
    {"NONE",0},{"FLOCK",1},{"AXON",2},{"DRONE",3},{"CAMERA",4},
    {"LISTENER",5},{"RING",6},{"META",7},{"SKIMMER",8},{"HACKER",9},
    {"ALPR",10},{"RAVEN",11},{"TILE",12},{"GOOGLE_TAG",13},
    {"SAMSUNG_TAG",14},{"AIRTAG",15},{"IBEACON",16},{"EVILTWIN",17},
    {"DEAUTH",18}};
  n = sizeof(kTable)/sizeof(kTable[0]);
  return kTable;
}

// Catalog `expected` string -> label code. Unmapped -> L_UNKNOWN (255).
inline uint8_t labelCode(const char* expected) {
  if (!expected) return L_UNKNOWN;
  size_t n; const LabelMap* t = labelTable(n);
  for (size_t i = 0; i < n; ++i) if (strcmp(t[i].name, expected) == 0) return t[i].code;
  return L_UNKNOWN;
}
// Label code -> canonical string. Unknown/unmapped -> "UNKNOWN".
inline const char* labelName(uint8_t code) {
  size_t n; const LabelMap* t = labelTable(n);
  for (size_t i = 0; i < n; ++i) if (t[i].code == code) return t[i].name;
  return "UNKNOWN";
}

// ---- Encoders (payload only; caller prepends the BLE mfg-data AD + company ID) ----

// EMIT_ANNOUNCE -> out[kAnnounceLen]. Returns bytes written.
inline size_t encodeAnnounce(uint8_t* out, uint16_t session, uint32_t catalogHash,
                             uint16_t caseIndex, uint8_t phase, uint8_t expectedLabel) {
  memcpy(out, kMagic, 4);
  out[4]  = kVersion;
  out[5]  = KIND_ANNOUNCE;
  out[6]  = (uint8_t)(session & 0xFF);
  out[7]  = (uint8_t)(session >> 8);
  out[8]  = (uint8_t)(catalogHash & 0xFF);
  out[9]  = (uint8_t)((catalogHash >> 8) & 0xFF);
  out[10] = (uint8_t)((catalogHash >> 16) & 0xFF);
  out[11] = (uint8_t)((catalogHash >> 24) & 0xFF);
  out[12] = (uint8_t)(caseIndex & 0xFF);
  out[13] = (uint8_t)(caseIndex >> 8);
  out[14] = phase;
  out[15] = expectedLabel;
  out[16] = 0x00;
  out[17] = 0x00;
  return kAnnounceLen;
}

// WATCH_VERDICT -> out[kVerdictLen]. Returns bytes written.
inline size_t encodeVerdict(uint8_t* out, uint16_t session, uint16_t caseIndex,
                            uint8_t observedLabel, int8_t rssi, uint8_t flags) {
  memcpy(out, kMagic, 4);
  out[4]  = kVersion;
  out[5]  = KIND_VERDICT;
  out[6]  = (uint8_t)(session & 0xFF);
  out[7]  = (uint8_t)(session >> 8);
  out[8]  = (uint8_t)(caseIndex & 0xFF);
  out[9]  = (uint8_t)(caseIndex >> 8);
  out[10] = observedLabel;
  out[11] = (uint8_t)rssi;
  out[12] = flags;
  out[13] = 0x00;
  return kVerdictLen;
}

// ---- Decoders ----

struct Announce { uint16_t session; uint32_t catalogHash; uint16_t caseIndex;
                  uint8_t phase; uint8_t expectedLabel; };
struct Verdict  { uint16_t session; uint16_t caseIndex; uint8_t observedLabel;
                  int8_t rssi; uint8_t flags; };

// True if buf carries a valid STX header (magic + version). Fills *kind when set.
inline bool header(const uint8_t* buf, size_t len, uint8_t* kind) {
  if (!buf || len < 6) return false;
  if (memcmp(buf, kMagic, 4) != 0) return false;   // rejects SquachMesh "SQM1"
  if (buf[4] != kVersion) return false;
  if (kind) *kind = buf[5];
  return true;
}

inline bool decodeAnnounce(const uint8_t* buf, size_t len, Announce* out) {
  uint8_t kind;
  if (!header(buf, len, &kind) || kind != KIND_ANNOUNCE || len < kAnnounceLen) return false;
  if (!out) return true;
  out->session       = (uint16_t)(buf[6] | (buf[7] << 8));
  out->catalogHash   = (uint32_t)buf[8] | ((uint32_t)buf[9] << 8) |
                       ((uint32_t)buf[10] << 16) | ((uint32_t)buf[11] << 24);
  out->caseIndex     = (uint16_t)(buf[12] | (buf[13] << 8));
  out->phase         = buf[14];
  out->expectedLabel = buf[15];
  return true;
}

inline bool decodeVerdict(const uint8_t* buf, size_t len, Verdict* out) {
  uint8_t kind;
  if (!header(buf, len, &kind) || kind != KIND_VERDICT || len < kVerdictLen) return false;
  if (!out) return true;
  out->session       = (uint16_t)(buf[6] | (buf[7] << 8));
  out->caseIndex     = (uint16_t)(buf[8] | (buf[9] << 8));
  out->observedLabel = buf[10];
  out->rssi          = (int8_t)buf[11];
  out->flags         = buf[12];
  return true;
}

// ---- Verdict computation (emit side authority) ----
// PASS iff the watch's observed label equals the catalog's expected label.
// NONE==NONE is a pass: a negative control correctly stayed silent.
inline bool pass(uint8_t expectedLabel, uint8_t observedLabel) {
  return expectedLabel == observedLabel;
}

} // namespace SqeStx
