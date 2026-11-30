"""On-air identities across the real catalog, vendor prefixes included.

Mirrors deriveIdentity() in src/main.cpp: SquachIdentity::derive() followed by
the five vendor-prefix overrides. Checks, for boards from one production batch
(same OUI, sequential or near NIC bytes) and an unrelated board:
  * every case on one board has a distinct BLE/Wi-Fi address,
  * no two boards ever transmit the same address for any case.
"""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r"""
#include "scenarios.h"
#include "identity.h"
#include "dji_oui_lab.h"
#include "uav_vendor_oui_lab.h"
#include "squach_v150_oui_lab.h"
#include "squach_v150_oui_extended.h"
#include "squach_fork_oui_lab.h"
#include <stdio.h>
static bool derive(uint64_t efuse,size_t i,uint8_t out[6]){
  const Scenario* s=&kScenarios[i];
  const bool wifi=s->kind==Kind::WifiAp||s->kind==Kind::WifiRemoteId;
  SquachIdentity::derive(efuse,i,wifi?SquachIdentity::Radio::Wifi:SquachIdentity::Radio::Ble,out);
  const bool vendor=wifi&&(SquachDjiOuiLab::find(s->id)||SquachUavVendorLab::find(s->id)||
      SquachV150OuiLab::find(s->id)||SquachV150OuiExtended::find(s->id)||SquachForkOuiLab::find(s->id));
  if(vendor)SquachIdentity::vendorSuffix(efuse,out);
  if(wifi&&SquachDjiOuiLab::find(s->id)&&!SquachDjiOuiLab::apply(s->id,out))return false;
  if(wifi&&SquachUavVendorLab::find(s->id)&&!SquachUavVendorLab::apply(s->id,out))return false;
  if(wifi&&SquachV150OuiLab::find(s->id)&&!SquachV150OuiLab::apply(s->id,out))return false;
  if(wifi&&SquachV150OuiExtended::find(s->id)&&!SquachV150OuiExtended::apply(s->id,out))return false;
  if(wifi&&SquachForkOuiLab::find(s->id)&&!SquachForkOuiLab::apply(s->id,out))return false;
  return true;
}
int main(){
  // One batch (same OUI, adjacent NIC numbers) plus an unrelated board.
  const uint8_t macs[][6]={{0x24,0x0A,0xC4,0x12,0x34,0x56},{0x24,0x0A,0xC4,0x12,0x34,0x57},
                           {0x24,0x0A,0xC4,0x12,0x35,0x56},{0x24,0x0A,0xC4,0x12,0x3F,0xFF},
                           {0xAC,0x67,0xB2,0x55,0x12,0xEF}};
  for(size_t b=0;b<sizeof(macs)/6;++b){
    uint64_t efuse=0;for(unsigned j=0;j<6;++j)efuse|=(uint64_t)macs[b][j]<<(8*j);
    for(size_t i=0;i<kScenarioCount;++i){
      uint8_t out[6];if(!derive(efuse,i,out)){printf("FAIL %s\n",kScenarios[i].id);return 1;}
      printf("%zu\t%s\t%02X:%02X:%02X:%02X:%02X:%02X\n",b,kScenarios[i].id,
             out[0],out[1],out[2],out[3],out[4],out[5]);
    }
  }
}
"""


class IdentityCatalogTests(unittest.TestCase):
    def test_addresses_unique_per_board_and_across_batch(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "ids.cpp").write_text(CPP, encoding="utf-8")
            subprocess.run([cc, "-std=c++17", "-I", str(ROOT / "include"),
                            str(folder / "ids.cpp"), str(ROOT / "src/scenarios.cpp"),
                            "-o", str(folder / "ids")], check=True,
                           capture_output=True, text=True)
            out = subprocess.run([str(folder / "ids")], capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stdout[-500:])
        seen, clashes = {}, []
        for line in out.stdout.splitlines():
            board, case, addr = line.split("\t")
            if addr in seen:
                clashes.append(f"{addr}: board {board} {case} vs board {seen[addr][0]} {seen[addr][1]}")
            seen[addr] = (board, case)
        cases = json.loads((ROOT / "tests/cases.json").read_text(encoding="utf-8"))
        self.assertEqual(len(seen), 5 * len(cases))
        self.assertEqual(clashes, [], clashes[:5])


if __name__ == "__main__":
    unittest.main()
