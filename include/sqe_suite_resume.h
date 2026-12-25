#pragma once
// Resume an interrupted suite after a power loss or reset.
//
// main.cpp saves one small record in NVS just before each suite case
// starts and erases it when the suite ends for any reason other than the
// board losing power (done, STOP, aborted, replaced by a manual RUN).
// A record that survives to the next boot therefore means "the run was cut
// short". Nothing transmits on boot: the user must choose RESUME.
//
// Pure helpers only (no NVS, no Serial) so the host tests can check them.
#include <stdint.h>
#include <stddef.h>

namespace SqeResume {

constexpr uint8_t kMagic = 0x5E;
constexpr uint8_t kVersion = 1;

struct Record {
  uint8_t magic;
  uint8_t version;
  int8_t category;       // -1 = whole catalog, else DeviceCategory index
  uint8_t reserved;
  uint16_t next;         // catalog index of the case that was starting
  uint16_t done;         // suite cases finished before it
  uint16_t total;        // suite size when it started
  uint16_t catalogCount; // kScenarioCount of the firmware that saved it
  uint32_t catalogHash;  // sqeCatalogHash(): case IDs + order
};
static_assert(sizeof(Record) == 16, "NVS record layout is fixed");

inline Record make(int category, size_t next, unsigned done, unsigned total,
                   size_t catalogCount, uint32_t catalogHash, uint8_t scope = 0) {
  Record r{};
  r.magic = kMagic;
  r.version = kVersion;
  r.category = (int8_t)(category < 0 ? -1 : category);
  r.reserved = scope;  // Sweep Scope so a resumed run filters identically
  r.next = (uint16_t)next;
  r.done = (uint16_t)done;
  r.total = (uint16_t)total;
  r.catalogCount = (uint16_t)catalogCount;
  r.catalogHash = catalogHash;
  return r;
}

// A record is only usable by the firmware that wrote it (same catalog,
// same order) and only if the suite it describes still has cases left.
// `suiteTotal` is the size main.cpp recomputes for r.category today.
inline bool usable(const Record& r, size_t catalogCount, uint32_t catalogHash,
                   size_t categoryCount, unsigned suiteTotal) {
  if (r.magic != kMagic || r.version != kVersion) return false;
  if (r.catalogCount != catalogCount || r.catalogHash != catalogHash) return false;
  if (r.category < -1 || (r.category >= 0 && (size_t)r.category >= categoryCount)) return false;
  if (r.next >= catalogCount) return false;
  if (r.total == 0 || r.total != suiteTotal || r.done >= r.total) return false;
  return true;
}

// Cases still to send, counting the one that was cut short.
inline unsigned remaining(const Record& r) { return r.total > r.done ? r.total - r.done : 0; }

}  // namespace SqeResume
