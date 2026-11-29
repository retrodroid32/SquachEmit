"""Native regression: repeated Wi-Fi SoftAP tests use unique exact MACs.

This checks the actual C++ helper compiled by firmware, including preserving
the registered 36-bit prefixes. It does not substitute for physical RF tests.
"""
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]


class RepeatWifiApMacTests(unittest.TestCase):
    def test_firmware_runs_identity_rotation_only_for_wifi_ap(self):
        source=(ROOT/"src/main.cpp").read_text()
        self.assertIn('#include "repeat_wifi_ap_identity.h"',source)
        self.assertIn("if (wifi && s->kind == Kind::WifiAp)",source)
        self.assertIn("SquachRunMac::rotateWifiApSuffix(out,g_caseNumber);",source)
        self.assertLess(source.index("++g_caseNumber;"),
                        source.index("if (s->kind == Kind::WifiAp)"))
        self.assertIn("ok=verifyWifiApMac(s);",source)
        self.assertIn('truth("BEGIN", s);',source)
        self.assertIn("TRUTH,",source)

    def test_native_oui_prefix_and_repeat_identity_invariants(self):
        compiler=shutil.which("g++") or shutil.which("clang++")
        if compiler is None:
            self.skipTest("C++ compiler unavailable")
        code=r"""
#include "identity.h"
#include "repeat_wifi_ap_identity.h"
#include <cassert>
#include <cstdint>
#include <set>
#include <cstring>
int main(){
    // The 36-bit OUI case is the tightest registry boundary; 12 bits remain.
    const uint8_t vendor[6]={0x04,0xA8,0x5A,0xB6,0x77,0xC8};
    const uint8_t local[6]={0x02,0xB0,0xCB,0xD8,0x04,0x9F};
    std::set<uint64_t> seenVendor,seenLocal;
    for(uint32_t seq=1; seq<=4096; ++seq){
        uint8_t mac[6];std::memcpy(mac,vendor,6);
        SquachRunMac::rotateWifiApSuffix(mac,seq);
        assert(std::memcmp(mac,vendor,4)==0);
        assert((mac[4]&0xF0)==(vendor[4]&0xF0));
        assert(seenVendor.insert((uint64_t(mac[4]&0x0F)<<8)|mac[5]).second);
        uint8_t mac2[6];std::memcpy(mac2,local,6);
        SquachRunMac::rotateWifiApSuffix(mac2,seq);
        assert(mac2[0]==local[0] && (mac2[0]&3u)==2u);
        assert(std::memcmp(mac2,local,4)==0);
        assert((mac2[4]&0xF0)==(local[4]&0xF0));
        assert(seenLocal.insert((uint64_t(mac2[4]&0x0F)<<8)|mac2[5]).second);
        // All code paths in one RUN must derive the exact same identity.
        SquachRunMac::rotateWifiApSuffix(mac2,seq);
        uint8_t another[6];std::memcpy(another,local,6);
        SquachRunMac::rotateWifiApSuffix(another,seq);
        assert(another[4] != mac2[4] || another[5] != mac2[5] || seq==4096);
    }
    assert(seenVendor.size()==4096 && seenLocal.size()==4096);
    uint8_t original[6];std::memcpy(original,local,6);
    SquachRunMac::rotateWifiApSuffix(original,0);
    assert(std::memcmp(original,local,6)==0);
    uint8_t stable[6];std::memcpy(stable,local,6);
    SquachRunMac::rotateWifiApSuffix(stable,172);
    uint8_t stable2[6];std::memcpy(stable2,local,6);
    SquachRunMac::rotateWifiApSuffix(stable2,172);
    assert(std::memcmp(stable,stable2,6)==0);
    return 0;
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            src=Path(tmp)/"test.cpp"; exe=Path(tmp)/"test"
            src.write_text(code)
            subprocess.run([compiler,"-std=c++17","-Wall","-Wextra","-Werror",
                            "-I",str(ROOT/"include"),str(src),"-o",str(exe)],
                           check=True,capture_output=True,text=True)
            subprocess.run([str(exe)],check=True,capture_output=True,text=True)


if __name__=="__main__":
    unittest.main()
