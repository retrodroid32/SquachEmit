#pragma once
// Is the CYD 3.2 (E32R32P) on USB or on its battery?
//
// No charge-status or USB-sense wire reaches the ESP32 on this board (the
// TP4054's CHRG pin only drives an LED), so this is a guess from the
// battery voltage on GPIO34. Evidence, strongest first:
//  - TX sag: on battery a Wi-Fi transmission pulls the cell down tens of
//    mV. On USB the power path runs the board from USB and the cell does
//    not move.
//  - Jump: plugging in lifts the cell at once (charge current through its
//    internal resistance, and the board's load moves to USB); unplugging
//    drops it by the same.
//  - Pinned / rising: a charger holds a full cell flat near 4.20 V, or
//    raises a partly charged one steadily; with the radio idle for minutes
//    a discharging cell never rises.
// Pure logic, no hardware: host tests drive it with recorded voltages.
#include <stdint.h>
#include <stddef.h>

namespace SqePower {

enum class Source : uint8_t { Unknown, Battery, Usb };
inline const char* name(Source s) {
  return s == Source::Usb ? "USB" : s == Source::Battery ? "BATTERY" : "UNKNOWN";
}

constexpr uint16_t kJumpMv = 40;          // plug/unplug step (upstream uses 40)
constexpr uint32_t kJumpSpanMs = 35000;   // ...against windows this recent
constexpr int16_t kSagBatteryMv = 20;     // Wi-Fi TX sag that means battery
constexpr int16_t kFlatSagMv = 6;         // no sag: |dip| at most this
constexpr uint8_t kFlatSagsNeeded = 3;    // ...this many Wi-Fi bursts in a row
constexpr uint16_t kPinnedMv = 4180;      // charger CV is 4.20 V +/- 1%
constexpr uint16_t kPinnedSpreadMv = 10;
constexpr uint16_t kTrendMv = 30;
constexpr uint32_t kTrendSpanMs = 240000;      // 4 minutes...
constexpr uint32_t kTrendRadioIdleMs = 360000; // ...after 6 radio-idle minutes
constexpr uint16_t kNoCellMv = 2500;      // below this no cell is fitted
constexpr uint8_t kHist = 24;

struct Guess {
  Source source = Source::Unknown;
  const char* why = "BOOT";
  uint16_t mv[kHist] = {};
  uint32_t at[kHist] = {};
  uint8_t n = 0, head = 0, flatSags = 0;
  uint32_t lastRadioMs = 0;
  int16_t lastSagMv = 0;
  bool haveSag = false;

  void set(Source s, const char* w) { source = s; why = w; }
  void noteRadio(uint32_t now) { lastRadioMs = now ? now : 1; }
  // k-th most recent stored window, 0 = newest.
  uint8_t slot(uint8_t k) const { return (uint8_t)((head + kHist - 1 - k) % kHist); }

  // A radio-idle battery window, battery-side millivolts.
  void window(uint16_t m, uint32_t now) {
    bool recent = false;
    uint16_t lo = 0xFFFF, hi = 0;
    for (uint8_t k = 0; k < n && k < 2; ++k) {
      const uint8_t i = slot(k);
      if (now - at[i] > kJumpSpanMs) break;
      recent = true;
      if (mv[i] < lo) lo = mv[i];
      if (mv[i] > hi) hi = mv[i];
    }
    mv[head] = m; at[head] = now;
    head = (uint8_t)((head + 1) % kHist);
    if (n < kHist) ++n;
    if (recent) {
      if (m >= lo + kJumpMv) { flatSags = 0; set(Source::Usb, "JUMP_UP"); return; }
      if (m + kJumpMv <= hi) { flatSags = 0; set(Source::Battery, "DROP"); return; }
    }
    // Booted on USB with a full cell: the charger holds it flat at ~4.2 V.
    if (source == Source::Unknown && n >= 4) {
      uint16_t plo = 0xFFFF, phi = 0;
      for (uint8_t k = 0; k < 4; ++k) {
        const uint16_t v = mv[slot(k)];
        if (v < plo) plo = v;
        if (v > phi) phi = v;
      }
      if (plo >= kPinnedMv && phi - plo <= kPinnedSpreadMv) { set(Source::Usb, "PINNED_4V2"); return; }
    }
    // Slow trend with the radio quiet long enough that TX recovery is over.
    if (lastRadioMs && now - lastRadioMs < kTrendRadioIdleMs) return;
    for (uint8_t k = 1; k < n; ++k) {
      const uint8_t i = slot(k);
      if (now - at[i] < kTrendSpanMs) continue;
      bool nearTop = true;  // nothing since then was clearly above m
      for (uint8_t j = 1; j < k; ++j) if (mv[slot(j)] > m + 8) nearTop = false;
      if (m >= mv[i] + kTrendMv && nearTop) set(Source::Usb, "RISING");
      else if (m + kTrendMv <= mv[i]) set(Source::Battery, "FALLING");
      break;
    }
  }

  // A Wi-Fi transmission (loaded) and the radio-idle window after it.
  void loadPair(uint16_t loadedMv, uint16_t quietMv) {
    const int dip = (int)quietMv - (int)loadedMv;
    lastSagMv = (int16_t)dip;
    haveSag = true;
    if (dip >= kSagBatteryMv) { flatSags = 0; set(Source::Battery, "TX_SAG"); }
    else if (dip <= kFlatSagMv && dip >= -kFlatSagMv) {
      if (++flatSags >= kFlatSagsNeeded) set(Source::Usb, "NO_TX_SAG");
    } else flatSags = 0;
  }
};

}  // namespace SqePower
