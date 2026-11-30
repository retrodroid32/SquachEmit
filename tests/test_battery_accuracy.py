"""CYD 3.2 battery reading: only sampled with the radio idle.

Transmit current sags the cell and adds ripple; sampling during a suite
read low and could blank the header to "--" for the rest of the run.
"""
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class BatteryAccuracyTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("g++") or shutil.which("clang++"), "C++ compiler needed")
    def test_quiet_window_rule(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        code = r"""
#include "sqe_battery_filter.h"
#include <assert.h>
#include <stdio.h>
using SqeBattery::quietForSample;
int main(){
  assert(quietForSample(false,5000,0));        // radio never used
  assert(!quietForSample(true,5000,0));        // transmitting now
  assert(!quietForSample(false,5000,4000));    // 1.0 s after TX: still settling
  assert(quietForSample(false,5500,4000));     // 1.5 s after TX
  assert(!quietForSample(false,10,4294967000u)); // across the millis() wrap: 306 ms
  assert(quietForSample(false,2000,4294967000u)); // ... and 2.3 s
  printf("QUIET_OK\n");
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp) / "q.cpp"
            src.write_text(code)
            subprocess.run([cc, "-std=c++17", "-I", str(ROOT / "include"), str(src), "-o",
                            str(pathlib.Path(tmp) / "q")], check=True, capture_output=True, text=True)
            run = subprocess.run([str(pathlib.Path(tmp) / "q")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn("QUIET_OK", run.stdout)

    def test_sampler_waits_for_radio_and_drops_interrupted_windows(self):
        ui = (ROOT / "src/cyd32_ui.cpp").read_text(encoding="utf-8")
        body = ui[ui.index("void sampleBattery(){"):ui.index("int batteryDisplayTick(){")]
        gate = body.index("if(!SqeBattery::quietForSample(radio,now,lastBatteryRadioAt)){")
        self.assertIn("const bool radio=onAirIndicator||txDriverActive;", body)
        self.assertIn("batteryAdcCollecting=false;", body[gate:gate + 200])
        # The gate comes before any ADC read in the function.
        self.assertLess(gate, body.index("analogReadMilliVolts(34)"))


if __name__ == "__main__":
    unittest.main()
