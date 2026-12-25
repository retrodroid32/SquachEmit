// Emit-side SquachMesh glue: turn SquachEmit's own look into a SquachMesh
// appearance, and keep a small table of the peers it hears. Pure (no radio,
// no NimBLE) so the host tests cover it; main.cpp does the BLE broadcast/scan
// and calls in here. The wire codec itself is squachmesh.h/.cpp (copied
// verbatim from SquachWatch).
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include "squachmesh.h"

namespace SqeMesh {

// SquachEmit advertises as a board (never a phone), with no typed name. Its
// outfit is the equipped Squachy outfit (the index lines up 1:1 — both ship 22
// outfits) and its shade comes from the chosen background, folded into the
// four mesh shades. nick has no emit equivalent, so it rides at 0.
inline SquachMesh::Peer appearanceFromLook(uint8_t outfitSel, uint8_t backgroundSel) {
  SquachMesh::Peer p;
  memset(&p, 0, sizeof(p));
  p.nick   = 0;
  p.outfit = (uint8_t)(outfitSel % SquachMesh::OUTFIT_N);
  p.shade  = (uint8_t)(backgroundSel % SquachMesh::SHADE_N);
  p.custom = false;
  p.name[0] = '\0';
  p.aura   = false;
  p.phone  = false;
  return p;
}

// A heard peer: who (BLE address) + what they look like + signal + freshness.
struct Entry {
  uint8_t          addr[6];
  SquachMesh::Peer peer;
  int8_t           rssi;
  uint32_t         lastSeenMs;
  bool             used;
};

template <size_t N>
struct Table {
  Entry e[N];
  Table() { memset(e, 0, sizeof(e)); }

  int find(const uint8_t addr[6]) const {
    for (size_t i = 0; i < N; ++i) if (e[i].used && memcmp(e[i].addr, addr, 6) == 0) return (int)i;
    return -1;
  }

  // Insert or refresh a peer. If the table is full and the address is new, the
  // stalest entry is reused. Returns the slot index, or -1 only on a null addr.
  int upsert(const uint8_t addr[6], const SquachMesh::Peer& p, int8_t rssi, uint32_t now) {
    if (!addr) return -1;
    int at = find(addr);
    if (at < 0) {
      int slot = -1;
      for (size_t i = 0; i < N; ++i) if (!e[i].used) { slot = (int)i; break; }
      if (slot < 0) {                       // full: evict the least-recently-seen
        slot = 0;
        for (size_t i = 1; i < N; ++i) if (e[i].lastSeenMs < e[slot].lastSeenMs) slot = (int)i;
      }
      at = slot;
      memcpy(e[at].addr, addr, 6);
      e[at].used = true;
    }
    e[at].peer = p;
    e[at].rssi = rssi;
    e[at].lastSeenMs = now;
    return at;
  }

  // Drop peers not heard within ttlMs. Returns how many remain.
  size_t expire(uint32_t now, uint32_t ttlMs) {
    size_t live = 0;
    for (size_t i = 0; i < N; ++i) {
      if (!e[i].used) continue;
      if ((uint32_t)(now - e[i].lastSeenMs) > ttlMs) { e[i].used = false; memset(&e[i], 0, sizeof(e[i])); }
      else ++live;
    }
    return live;
  }

  size_t count() const { size_t c = 0; for (size_t i = 0; i < N; ++i) if (e[i].used) ++c; return c; }
};

} // namespace SqeMesh
