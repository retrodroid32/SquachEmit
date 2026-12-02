"""Sweep Scope filters RUN ALL on the real UI code (host TFT mock).

The Testing settings group sets sweepScope; suiteCaseCount() (what the confirm
screen shows) and main.cpp's suiteIncludes() (what actually runs) must agree,
both driven by SqeSweepScope::includesScenario(). This drives the UI count for
each scope and checks it against the catalog in tests/cases.json.
"""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MOCK = ROOT / "tools/readme_capture/include"


def _wifi(kind):
    return kind in ("WifiAp", "WifiRemoteId", "WifiRaw")


class SweepScopeTests(unittest.TestCase):
    def test_suite_count_per_scope(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        cases = json.loads((ROOT / "tests/cases.json").read_text())
        expected = {
            0: len(cases),                                              # All
            1: sum(1 for c in cases if c["kind"] == "WifiRaw"),         # Raw
            2: sum(1 for c in cases if _wifi(c["kind"])),               # Wifi
            3: sum(1 for c in cases if not _wifi(c["kind"])),           # Ble
            4: sum(1 for c in cases if c["expected"] != "NONE"),        # Positives
            5: 0,                                                       # Favorites (none set)
        }
        code = r"""
#include "cyd32_ui.cpp"
#include <stdio.h>
int main(){
  cyd32UiBegin();
  for(uint8_t sc=0;sc<6;++sc){ sweepScope=sc; printf("%u %zu\n",sc,suiteCaseCount((int8_t)-1)); }
  return 0;
}
"""
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            src = folder / "scope.cpp"; exe = folder / "scope"
            src.write_text(code, encoding="utf-8")
            subprocess.run([cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1",
                            "-I", str(MOCK), "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                            str(src), str(ROOT / "src" / "cyd32_squachy_port.cpp"),
                            str(ROOT / "src" / "scenarios.cpp"), "-o", str(exe)],
                           capture_output=True, text=True, check=True)
            out = subprocess.run([str(exe)], capture_output=True, text=True, check=True).stdout
        got = {int(a): int(b) for a, b in (ln.split() for ln in out.split("\n") if ln.strip())}
        self.assertEqual(got, expected)
        # Sanity: the scopes partition WIFI/BLE and Raw is a subset of WIFI.
        self.assertEqual(expected[2] + expected[3], expected[0])
        self.assertLessEqual(expected[1], expected[2])


if __name__ == "__main__":
    unittest.main()
