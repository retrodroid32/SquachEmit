#pragma once
// Minimal 802.11 management-frame builders for detector-validation fixtures.
//
// SCOPE AND INTENT. These exist so SquachEmit can transmit the four
// management-frame signals SquachWatch is built to RECOGNISE -- probe
// requests, a pwnagotchi beacon, an evil-twin beacon pair and a deauth
// burst -- so a receiver's recognisers can be verified end to end. They are
// deliberately NOT optimised to disrupt a network:
//   * Every frame's transmitter address (addr2) is the caller's synthetic
//     SquachEmit test MAC: the frames self-identify as the test emitter and
//     never spoof a real AP or client.
//   * The deauth builder's intended target (addr1) is the broadcast address,
//     the least-targeted form -- real stations largely ignore broadcast
//     deauth from a non-AP source. It carries no per-client/AP pairing.
//   * The emitter sends these only on an explicit, bounded RUN at a low,
//     fixed rate (see src/main.cpp), nothing on boot, nothing continuous.
// Use only on a network and spectrum you are authorised to test, ideally in
// a shielded enclosure.
//
// Pure byte builders, no radio calls, so the host tests check the layout.
#include <stdint.h>
#include <stddef.h>
#include <string.h>

namespace SqeRawWifi {

inline const uint8_t* broadcast() {
  static const uint8_t b[6]={0xFF,0xFF,0xFF,0xFF,0xFF,0xFF};
  return b;
}

// 802.11 MAC header: frame control (2), duration (2), addr1, addr2, addr3,
// sequence control (2). Management frames have no addr4.
inline size_t writeMacHeader(uint8_t* f, uint8_t subtype,
                             const uint8_t a1[6], const uint8_t a2[6],
                             const uint8_t a3[6], uint16_t seq) {
  f[0]=(uint8_t)((subtype<<4)&0xF0); // type=0 (management), version 0, subtype
  f[1]=0x00;                         // flags: not to/from DS
  f[2]=0x00; f[3]=0x00;              // duration
  memcpy(f+4,a1,6); memcpy(f+10,a2,6); memcpy(f+16,a3,6);
  f[22]=(uint8_t)((seq<<4)&0xF0);    // fragment 0, low nibble of seq
  f[23]=(uint8_t)(seq>>4);
  return 24;
}

// One information element: tag, length, value.
inline size_t writeIe(uint8_t* f, size_t o, uint8_t tag,
                      const uint8_t* val, uint8_t len) {
  f[o]=tag; f[o+1]=len;
  if(len && val) memcpy(f+o+2,val,len);
  return o+2u+len;
}

// Supported-rates IE (1,2,5.5,11 Mbps) every real frame carries.
inline size_t writeRates(uint8_t* f, size_t o) {
  static const uint8_t rates[]={0x82,0x84,0x8B,0x96};
  return writeIe(f,o,0x01,rates,sizeof(rates));
}

// Probe request: addr1/addr3 broadcast, addr2 = src. Wildcard SSID when
// ssid is null/empty (how a scanning client probes), else the named SSID.
inline size_t buildProbeReq(uint8_t* f, size_t cap, const uint8_t src[6],
                            const char* ssid, uint16_t seq) {
  const uint8_t slen=(uint8_t)(ssid?strnlen(ssid,32):0);
  if(cap < 24u+2u+slen+6u) return 0;
  size_t o=writeMacHeader(f,0x4,broadcast(),src,broadcast(),seq); // subtype 4
  o=writeIe(f,o,0x00,(const uint8_t*)ssid,slen);                  // SSID
  o=writeRates(f,o);
  return o;
}

// Deauthentication: addr1 = dst (broadcast for the least-targeted burst),
// addr2 = src, addr3 = src as BSSID; 2-byte reason code body.
inline size_t buildDeauth(uint8_t* f, size_t cap, const uint8_t src[6],
                          const uint8_t dst[6], uint16_t reason, uint16_t seq) {
  if(cap < 26u) return 0;
  size_t o=writeMacHeader(f,0xC,dst,src,src,seq); // subtype 12
  f[o++]=(uint8_t)(reason&0xFF);
  f[o++]=(uint8_t)(reason>>8);
  return o;
}

// Disassociation: same shape as deauth, subtype 10. The same tools send both,
// and SquachWatch counts them together.
inline size_t buildDisassoc(uint8_t* f, size_t cap, const uint8_t src[6],
                            const uint8_t dst[6], uint16_t reason, uint16_t seq) {
  if(cap < 26u) return 0;
  size_t o=writeMacHeader(f,0xA,dst,src,src,seq); // subtype 10
  f[o++]=(uint8_t)(reason&0xFF);
  f[o++]=(uint8_t)(reason>>8);
  return o;
}

// Beacon: addr1 broadcast, addr3 = bssid. 12-byte fixed params
// (timestamp, interval, capability) then SSID, rates, and any extra IEs.
// `encrypted` sets the Privacy capability bit (0x0010) -- the one bit
// SquachWatch reads to tell an evil twin's two postures apart.
// addr2 (the transmitter) is `xmit` when given, else the bssid. The two
// differ only for the evil-twin pair, whose second beacon advertises a
// different-vendor BSSID (addr3) while addr2 stays this board's interface
// MAC -- so esp_wifi_80211_tx's addr2==interface-MAC rule holds with no
// raw-frame sanity-check override. SquachWatch reads the BSSID from addr3.
inline size_t buildBeacon(uint8_t* f, size_t cap, const uint8_t bssid[6],
                          const char* ssid, bool encrypted,
                          const uint8_t* extraIe, size_t extraLen,
                          uint16_t seq, uint8_t channel,
                          const uint8_t* xmit=nullptr) {
  const uint8_t slen=(uint8_t)(ssid?strnlen(ssid,32):0);
  if(cap < 24u+12u+2u+slen+6u+3u+extraLen) return 0;
  size_t o=writeMacHeader(f,0x8,broadcast(),xmit?xmit:bssid,bssid,seq); // subtype 8
  memset(f+o,0,8); o+=8;                 // timestamp
  f[o++]=0x64; f[o++]=0x00;              // beacon interval 102 TU
  f[o++]=(uint8_t)(encrypted?0x11:0x01); // capability low: ESS(+Privacy)
  f[o++]=0x00;                           // capability high
  o=writeIe(f,o,0x00,(const uint8_t*)ssid,slen); // SSID
  o=writeRates(f,o);
  const uint8_t ch=channel; o=writeIe(f,o,0x03,&ch,1);        // DS param: channel
  if(extraIe && extraLen){ memcpy(f+o,extraIe,extraLen); o+=extraLen; }
  return o;
}

// A vendor-specific IE (tag 0xDD) wrapping arbitrary bytes, used to carry a
// pwnagotchi JSON blob so the receiver's pwnd_tot / "name" scan finds it.
inline size_t buildVendorIe(uint8_t* f, size_t cap, const uint8_t* payload,
                            size_t len) {
  if(len>255 || cap<2u+len) return 0;
  return writeIe(f,0,0xDD,payload,(uint8_t)len);
}

} // namespace SqeRawWifi
