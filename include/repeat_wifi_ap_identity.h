#pragma once
#include <stdint.h>

// Every synthetic Wi-Fi SoftAP test run needs a *new* receiver identity.
// SquachWatch retains previous LOG rows after TX stops. Reusing the exact
// BSSID makes a subsequent genuine AXON/FLOCK/etc. detection indistinguishable
// from that retained history if the hit counter does not increment.
//
// Rotate ONLY the last 12 bits of the AP MAC. All registered OUI fixtures
// have pinned prefixes of at most 36 bits, so even the narrowest permitted
// manufacturer prefix is left unchanged. Local (non-OUI) SoftAP identities
// retain their original locally-administered/unicast first octet.
// Sequence is incremented exactly once per RUN by startScenario(); repeated
// setup/readback within one RUN must use the *same* MAC.
// Do not apply to BLE or Wi-Fi Remote ID, whose payload identity is separate.
namespace SquachRunMac {
inline void rotateWifiApSuffix(uint8_t mac[6], uint32_t sequence) {
  if (!mac) return;
  const uint16_t fixed = (uint16_t(mac[4] & 0x0f) << 8) | mac[5];
  const uint16_t rotated = uint16_t((fixed + (sequence & 0x0fffu)) & 0x0fffu);
  mac[4] = uint8_t((mac[4] & 0xf0u) | (rotated >> 8));
  mac[5] = uint8_t(rotated);
}
}
