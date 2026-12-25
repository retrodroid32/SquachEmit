#pragma once
#include <stdint.h>
#include <stddef.h>

// Most cases are ordinary BLE advertisements and ordinary Wi-Fi SoftAP
// beacons. WifiRaw cases (v1.3.0-dev) additionally transmit forged 802.11
// management frames -- probe requests, a pwnagotchi beacon, an evil-twin
// beacon pair and a bounded deauth burst -- so the matching SquachWatch
// recognisers can be validated end to end. Those frames self-identify with
// the synthetic test MAC as transmitter and are low-rate, bounded and
// explicit-start only; they are detector fixtures, not an attack tool. See
// include/sqe_raw_wifi.h. Use only where you are authorised to test.
enum class Kind : uint8_t { BleUuid, BleManufacturer, BleName, BleRemoteId,
                            WifiAp, BleAppleNegative, WifiRemoteId, BleRemoteNegative,
                            WifiRaw };
struct Scenario {
  const char* id;
  Kind kind;
  const char* expected; // SquachWatch DetectionType, or NONE
  const char* description;
  uint16_t code;         // 16-bit UUID or Bluetooth manufacturer company ID
  const char* text;      // BLE name or SoftAP SSID
};

extern const Scenario kScenarios[];
extern const size_t kScenarioCount;
const Scenario* findScenario(const char* id);
