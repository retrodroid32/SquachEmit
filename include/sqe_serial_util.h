#pragma once
// Host-testable helpers for the FIND / RUN <n> serial commands.
#include <ctype.h>
#include <stddef.h>
#include <stdint.h>
#include "scenarios.h"

// Case-insensitive substring match (empty needle never matches).
inline bool sqeContainsNoCase(const char* hay, const char* needle) {
  if (!hay || !needle || !*needle) return false;
  for (const char* h = hay; *h; ++h) {
    const char* a = h; const char* b = needle;
    while (*a && *b && tolower((unsigned char)*a) == tolower((unsigned char)*b)) { ++a; ++b; }
    if (!*b) return true;
  }
  return false;
}

// "17" -> 17; anything that is not 1-4 plain digits -> 0 (not a number).
inline unsigned sqeParseCaseNumber(const char* token) {
  if (!token || !*token) return 0;
  unsigned n = 0, len = 0;
  for (const char* p = token; *p; ++p, ++len) {
    if (len >= 4 || *p < '0' || *p > '9') return 0;
    n = n * 10u + (unsigned)(*p - '0');
  }
  return n;
}

// 1-based catalog number -> scenario, or nullptr when out of range.
inline const Scenario* sqeScenarioByNumber(unsigned n) {
  return (n >= 1 && (size_t)n <= kScenarioCount) ? &kScenarios[n - 1] : nullptr;
}

// Ordered-ID catalog fingerprint, identical to workbench/core.js catalogHash():
// FNV-1a over each ASCII case ID followed by LF, in LIST order. A capability
// check for the Workbench, not a cryptographic signature.
inline uint32_t sqeCatalogHash() {
  uint32_t h = 2166136261UL;
  for (size_t i = 0; i < kScenarioCount; ++i) {
    for (const char* p = kScenarios[i].id; *p; ++p) { h ^= (uint8_t)*p; h *= 16777619UL; }
    h ^= 10U; h *= 16777619UL;
  }
  return h;
}
