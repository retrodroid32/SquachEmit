"""802.11 management-frame builders (include/sqe_raw_wifi.h).

Checks the byte layout SquachWatch parses: subtype bits, address order,
the deauth target/transmitter split, the beacon Privacy capability bit, and
that the pwnagotchi JSON lands where the receiver scans for it (after the
fixed 36-byte beacon prefix). These frames are detector fixtures; the test
also asserts the deauth builder keeps the transmitter as our synthetic src
and the target as broadcast.
"""
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CODE = r"""
#include "sqe_raw_wifi.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
using namespace SqeRawWifi;
static const uint8_t SRC[6]={0x02,0x11,0x22,0x33,0x44,0x55};
static const uint8_t BC[6]={0xFF,0xFF,0xFF,0xFF,0xFF,0xFF};
int main(){
  uint8_t f[160];
  // --- probe request: subtype 4, a1/a3 broadcast, a2 = src ---
  size_t n=buildProbeReq(f,sizeof f,SRC,"test_flck",1);
  assert(n>=24);
  assert((f[0]&0x0C)==0x00 && ((f[0]&0xF0)>>4)==0x4);
  assert(memcmp(f+4,BC,6)==0);
  assert(memcmp(f+10,SRC,6)==0);
  assert(memcmp(f+16,BC,6)==0);
  assert(f[24]==0x00 && f[25]==9 && memcmp(f+26,"test_flck",9)==0); // SSID IE
  // wildcard SSID when null
  n=buildProbeReq(f,sizeof f,SRC,nullptr,2);
  assert(f[24]==0x00 && f[25]==0);

  // --- deauth: subtype 12, a1 = broadcast target, a2 = src, reason body ---
  n=buildDeauth(f,sizeof f,SRC,broadcast(),7,3);
  assert(n==26);
  assert(((f[0]&0xF0)>>4)==0xC);
  assert(memcmp(f+4,BC,6)==0);   // target broadcast (least-targeted)
  assert(memcmp(f+10,SRC,6)==0); // transmitter is OUR synthetic src
  assert(f[24]==7 && f[25]==0);  // reason code little-endian
  // disassoc subtype 10
  n=buildDisassoc(f,sizeof f,SRC,broadcast(),7,4);
  assert(((f[0]&0xF0)>>4)==0xA);

  // --- beacon: subtype 8, Privacy bit reflects `encrypted` ---
  n=buildBeacon(f,sizeof f,SRC,"SQE-EVILTWIN",true,nullptr,0,5,6);
  assert(((f[0]&0xF0)>>4)==0x8);
  assert((f[34]&0x10)!=0);       // capability Privacy set => encrypted
  n=buildBeacon(f,sizeof f,SRC,"SQE-EVILTWIN",false,nullptr,0,6,6);
  assert((f[34]&0x10)==0);       // open
  assert(f[36]==0x00);           // SSID IE starts right after the fixed params
  // Evil-twin second beacon: a different-vendor BSSID (addr3) while the
  // transmitter (addr2) stays the interface MAC, so esp_wifi_80211_tx's
  // addr2==interface-MAC rule holds without any sanity-check override.
  { uint8_t BSS2[6]={0x06,0x11,0x22,0x33,0x44,0x55};
    n=buildBeacon(f,sizeof f,BSS2,"SQE-EVILTWIN",false,nullptr,0,7,6,SRC);
    assert(memcmp(f+10,SRC,6)==0);   // addr2 == interface MAC
    assert(memcmp(f+16,BSS2,6)==0);  // addr3 == advertised BSSID (read by watch)
    assert(memcmp(f+4,BC,6)==0); }   // addr1 broadcast

  // --- pwnagotchi: pwnd_tot and "name" appear after byte 36 ---
  const char* json="{\"name\":\"SQE-PWN-LAB\",\"pwnd_tot\":0}";
  uint8_t vie[64]; size_t vlen=buildVendorIe(vie,sizeof vie,(const uint8_t*)json,strlen(json));
  assert(vie[0]==0xDD && vie[1]==(uint8_t)strlen(json));
  n=buildBeacon(f,sizeof f,SRC,"pwn",false,vie,vlen,7,6);
  // The receiver scans body[36..]; both markers must be present there.
  bool tot=false,name=false;
  for(size_t i=36;i+8<=n;i++) if(memcmp(f+i,"pwnd_tot",8)==0){tot=true;break;}
  for(size_t i=36;i+6<=n;i++) if(memcmp(f+i,"\"name\"",6)==0){name=true;break;}
  assert(tot && name);

  // --- capacity guard: a too-small buffer returns 0, never overflows ---
  assert(buildDeauth(f,10,SRC,broadcast(),7,0)==0);
  printf("RAW_OK\n");
}
"""


class RawWifiTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("g++") or shutil.which("clang++"), "C++ compiler needed")
    def test_frame_layout(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp) / "r.cpp"
            src.write_text(CODE)
            exe = pathlib.Path(tmp) / "r"
            subprocess.run([cc, "-std=c++17", "-Wall", "-Wextra", "-Werror",
                            "-I", str(ROOT / "include"), str(src), "-o", str(exe)],
                           check=True, capture_output=True, text=True)
            run = subprocess.run([str(exe)], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn("RAW_OK", run.stdout)

    def test_main_wires_raw_path_and_interface_mac(self):
        main = (ROOT / "src/main.cpp").read_text(encoding="utf-8")
        # The frames go out only through the bounded service loop on an active
        # WifiRaw case, with the synthetic transmitter identity.
        # addr2 == interface MAC is achieved by setting the STA MAC to the
        # synthetic transmitter, NOT by overriding the raw-frame sanity hook
        # (which is a strong symbol on current IDF and fails to link).
        self.assertIn("esp_wifi_set_mac(WIFI_IF_STA, g_rawSrc)", main)
        self.assertNotIn("int ieee80211_raw_frame_sanity_check(", main)
        self.assertIn("ok = startWifiRaw(s);", main)
        self.assertIn("if (g_active && g_active->kind == Kind::WifiRaw) serviceRawWifi", main)
        self.assertIn("esp_wifi_set_promiscuous(false);", main)   # cleaned up in stopTx
        # Deauth cadence is low and bounded (two broadcast frames per 250 ms).
        self.assertIn('deauth ? 250u : 200u', main)


if __name__ == "__main__":
    unittest.main()
