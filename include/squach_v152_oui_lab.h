// SquachWatch v1.52.0 camera/glasses maker OUIs, newly detectable from the
// "MaxIntel Scout" address blocks merged upstream on 2026-11-29. One
// representative OUI per NEW brand this catalog did not already represent
// (Hikvision, Luxottica, Vuzix were already covered). Every prefix is an
// IEEE-registered camera-maker block; a prefix is a spoofable vendor clue,
// never proof of a branded device. Read-only source: SquachWatch-CYD v1.52.0
// src/signatures.cpp.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>
namespace SquachV152OuiLab {
struct Entry { const char* id; uint8_t prefix[3]; };
static const Entry kCases[]={
  {"V150-OUI-CAMERA-00651E",{0x00,0x65,0x1E}},
  {"V150-OUI-CAMERA-ACCC8E",{0xAC,0xCC,0x8E}},
  {"V150-OUI-CAMERA-000131",{0x00,0x01,0x31}},
  {"V150-OUI-CAMERA-08EDED",{0x08,0xED,0xED}},
  {"V150-OUI-CAMERA-0CA64C",{0x0C,0xA6,0x4C}},
  {"V150-OUI-CAMERA-001BD8",{0x00,0x1B,0xD8}},
  {"V150-OUI-CAMERA-0013E2",{0x00,0x13,0xE2}},
  {"V150-OUI-CAMERA-044169",{0x04,0x41,0x69}},
  {"V150-OUI-CAMERA-70B9BB",{0x70,0xB9,0xBB}},
  {"V150-OUI-CAMERA-000918",{0x00,0x09,0x18}},
  {"V150-OUI-CAMERA-607EA4",{0x60,0x7E,0xA4}},
  {"V150-OUI-CAMERA-001F54",{0x00,0x1F,0x54}},
  {"V150-OUI-CAMERA-0003C5",{0x00,0x03,0xC5}},
  {"V150-OUI-CAMERA-18B430",{0x18,0xB4,0x30}},
  {"V150-OUI-CAMERA-EC71DB",{0xEC,0x71,0xDB}},
  {"V150-OUI-CAMERA-BC51FE",{0xBC,0x51,0xFE}},
  {"V150-OUI-CAMERA-3CDA6D",{0x3C,0xDA,0x6D}},
  {"V150-OUI-CAMERA-14BA88",{0x14,0xBA,0x88}},
  {"V150-OUI-CAMERA-0002D1",{0x00,0x02,0xD1}},
  {"V150-OUI-CAMERA-5870C6",{0x58,0x70,0xC6}},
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
} // namespace SquachV152OuiLab
