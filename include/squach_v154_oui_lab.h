// SquachWatch v1.54.1 maker OUIs and Flock factory-default MACs, newly
// detectable from address/signature blocks merged upstream on 2026-12-13.
// One synthetic fixture per NEW signature: police body-cam makers (AXON),
// plate readers (ALPR), camera OUIs (CAMERA), Snap's Wi-Fi prefix (META),
// police drones (DRONE), the PLAUD recorder OUI (LISTENER), and the two
// Flock QCA9377 factory-default full MACs (FLOCK, matched whole, not by
// prefix). A prefix or address is a spoofable vendor clue, never proof of
// a branded device; these beacons carry NO Remote ID or authentication.
// Read-only source: SquachWatch-CYD v1.54.1 src/signatures.cpp (kOuiTable,
// kFlockDefaultMacs).
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>
namespace SquachV154OuiLab {
// len==3: registered OUI prefix, synthetic suffix retained. len==6: an
// exact full MAC (Flock factory defaults), overwriting the whole address.
struct Entry { const char* id; uint8_t mac[6]; uint8_t len; };
static const Entry kCases[]={
  // Police body / in-car video makers -> AXON
  {"V150-OUI-AXON-0009BC",{0x00,0x09,0xBC,0,0,0},3},
  {"V150-OUI-AXON-0016ED",{0x00,0x16,0xED,0,0,0},3},
  {"V150-OUI-AXON-FC019E",{0xFC,0x01,0x9E,0,0,0},3},
  {"V150-OUI-AXON-9C83BF",{0x9C,0x83,0xBF,0,0,0},3},
  {"V150-OUI-AXON-48468D",{0x48,0x46,0x8D,0,0,0},3},
  {"V150-OUI-AXON-002439",{0x00,0x24,0x39,0,0,0},3},
  // Plate / traffic cameras -> ALPR
  {"V150-OUI-ALPR-10746F",{0x10,0x74,0x6F,0,0,0},3},
  {"V150-OUI-ALPR-9C862B",{0x9C,0x86,0x2B,0,0,0},3},
  {"V150-OUI-ALPR-001D4D",{0x00,0x1D,0x4D,0,0,0},3},
  {"V150-OUI-ALPR-00307E",{0x00,0x30,0x7E,0,0,0},3},
  // Camera OUIs -> CAMERA
  {"V150-OUI-CAMERA-401233",{0x40,0x12,0x33,0,0,0},3},
  {"V150-OUI-CAMERA-0853B1",{0x08,0x53,0xB1,0,0,0},3},
  {"V150-OUI-CAMERA-F05582",{0xF0,0x55,0x82,0,0,0},3},
  // Snap Spectacles Wi-Fi prefix -> META
  {"V150-OUI-META-98A40E",{0x98,0xA4,0x0E,0,0,0},3},
  // Police / military drones -> DRONE (Teal B030C8 already covered by the
  // existing FORK-OUI-DRONE-B030C8 fixture; v1.54.1 only promoted it to
  // mainline, so only Shield AI is new here.)
  {"V150-OUI-DRONE-14DD48",{0x14,0xDD,0x48,0,0,0},3},
  // PLAUD voice recorder OUI -> LISTENER (shown as RECORDER)
  {"V150-OUI-RECORDER-9C06CF",{0x9C,0x06,0xCF,0,0,0},3},
  // Flock QCA9377 factory-default full MACs -> FLOCK (whole address)
  {"WIFI-FLOCK-FACTORY-500001",{0x00,0x03,0x7F,0x50,0x00,0x01},6},
  {"WIFI-FLOCK-FACTORY-4F0016",{0x00,0x03,0x7F,0x4F,0x00,0x16},6},
};
static const size_t kCount=sizeof(kCases)/sizeof(kCases[0]);
inline const Entry* find(const char* id){
  if(!id)return nullptr;
  for(size_t i=0;i<kCount;++i)if(strcmp(kCases[i].id,id)==0)return &kCases[i];
  return nullptr;
}
inline bool apply(const char* id,uint8_t mac[6]){
  const Entry* e=find(id);
  if(!e||!mac)return false;
  memcpy(mac,e->mac,e->len);
  return true;
}
} // namespace SquachV154OuiLab
