// Cross-repo Wi-Fi OUI fixtures that stock SquachWatch v1.51.1 does NOT carry
// in its own signature table, plus the two Flock prefixes it DOES carry which
// real cameras emit as probe requests. Sources (read-only, 2026-12-01):
//   JakeSwiz/flock-you-wifi-recon, colonelpanichacks/flock-you,
//   OffGridPete/GoFlockYourself.
// Every BSSID here is an ordinary temporary Wi-Fi address with a registered
// or community-reported prefix and a synthetic suffix; a prefix is a spoofable
// vendor clue, never proof of a branded device.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>
namespace SquachExtOuiLab {
struct Entry { const char* id; uint8_t prefix[3]; };
static const Entry kCases[]={
  // Flock battery-pack / contract-manufacturer prefixes reported by the
  // flock-you ecosystem but absent from stock SquachWatch -> expected NONE.
  {"WIFI-FLOCK-GAP-040D84",{0x04,0x0D,0x84}},
  {"WIFI-FLOCK-GAP-F082C0",{0xF0,0x82,0xC0}},
  {"WIFI-FLOCK-GAP-1C34F1",{0x1C,0x34,0xF1}},
  {"WIFI-FLOCK-GAP-385B44",{0x38,0x5B,0x44}},
  {"WIFI-FLOCK-GAP-943469",{0x94,0x34,0x69}},
  {"WIFI-FLOCK-GAP-B4E3F9",{0xB4,0xE3,0xF9}},
  {"WIFI-FLOCK-GAP-F8A2D6",{0xF8,0xA2,0xD6}},
  // Prefixes stock DOES flag, emitted the way real cameras appear: as probe
  // requests (addr2), not beacons. B4:1E:52 is Flock Safety's IEEE MA-L;
  // 00:03:7F is the Qualcomm QCA9377 radio's firmware-default prefix.
  {"WIFI-FLOCK-PROBE-B41E52",{0xB4,0x1E,0x52}},
  {"WIFI-FLOCK-PROBE-00037F",{0x00,0x03,0x7F}},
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
  memcpy(mac,e->prefix,3);
  return true;
}
} // namespace SquachExtOuiLab
