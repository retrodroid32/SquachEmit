// Saved Wi-Fi networks for SquachEmit's optional station mode (OTA pulls and
// results upload — NOT the SoftAP/raw-802.11 test emissions, and NOT the STX
// verdict transport, which is BLE). Pure and host-testable: the NVS blob is
// just this POD struct written whole, like sqe_suite_resume.h. Passwords live
// here in the clear, same trust model as the rest of the bench config.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>

namespace SqeWifiStore {

static const size_t kMaxNetworks = 8;
static const size_t kSsidMax = 32;   // 802.11 SSID max
static const size_t kPassMax = 63;   // WPA2 passphrase max

struct Net { char ssid[kSsidMax + 1]; char pass[kPassMax + 1]; };

struct Store {
  Net      nets[kMaxNetworks];
  uint8_t  count;

  int find(const char* ssid) const {
    if (!ssid || !ssid[0]) return -1;
    for (uint8_t i = 0; i < count && i < kMaxNetworks; ++i)
      if (strncmp(nets[i].ssid, ssid, kSsidMax + 1) == 0) return (int)i;
    return -1;
  }

  // Add a network, or update the password of one already saved under this
  // SSID. Returns false on empty/oversized SSID, oversized pass, or when the
  // list is full and the SSID is new. An empty pass means an open network.
  bool add(const char* ssid, const char* pass) {
    if (!ssid) return false;
    const size_t sl = strnlen(ssid, kSsidMax + 1);
    if (sl == 0 || sl > kSsidMax) return false;
    const char* p = pass ? pass : "";
    const size_t pl = strnlen(p, kPassMax + 1);
    if (pl > kPassMax) return false;
    const int at = find(ssid);
    if (at >= 0) { memset(nets[at].pass, 0, sizeof(nets[at].pass)); memcpy(nets[at].pass, p, pl); return true; }
    if (count >= kMaxNetworks) return false;
    Net& n = nets[count];
    memset(&n, 0, sizeof(n));
    memcpy(n.ssid, ssid, sl);
    memcpy(n.pass, p, pl);
    ++count;
    return true;
  }

  bool removeAt(size_t i) {
    if (i >= count) return false;
    for (size_t j = i; j + 1 < count; ++j) nets[j] = nets[j + 1];
    --count;
    memset(&nets[count], 0, sizeof(nets[count]));
    return true;
  }

  bool removeSsid(const char* ssid) {
    const int at = find(ssid);
    return at >= 0 && removeAt((size_t)at);
  }
};

} // namespace SqeWifiStore
