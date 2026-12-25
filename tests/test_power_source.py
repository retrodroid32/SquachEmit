"""USB-or-battery guess for the CYD 3.2 (sqe_power_source.h), driven with
voltage sequences shaped like the real cases, plus the header it drives.
"""
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MOCK = ROOT / "tools/readme_capture/include"

GUESS = r"""
#include "sqe_power_source.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
using namespace SqePower;
static uint32_t t=10000;
static void win(Guess& g,uint16_t mv,uint32_t step=15000){t+=step;g.window(mv,t);}
int main(){
  { // Unplugged, idle on battery: stays unknown, header shows a percentage.
    Guess g;for(int i=0;i<10;++i)win(g,3900-(uint16_t)i);assert(g.source==Source::Unknown);
    // Plugging in: an immediate lift of >= 40 mV.
    win(g,3945);assert(g.source==Source::Usb&&!strcmp(g.why,"JUMP_UP"));
    // Unplugging: the board's load moves back to the cell.
    win(g,3950);win(g,3898);assert(g.source==Source::Battery&&!strcmp(g.why,"DROP"));
  }
  { // Slow recovery after a long suite is not a plug-in (no 40 mV step).
    Guess g;uint16_t v=3820;for(int i=0;i<12;++i){win(g,v);v+=4;}
    assert(g.source==Source::Unknown);
  }
  { // Wi-Fi TX sag: >= 20 mV dip means battery at once.
    Guess g;g.loadPair(3870,3900);assert(g.source==Source::Battery&&!strcmp(g.why,"TX_SAG"));
    // No sag three bursts in a row: on USB (board runs from USB).
    g.loadPair(3998,4001);assert(g.source==Source::Battery);
    g.loadPair(4000,4003);assert(g.source==Source::Battery);
    g.loadPair(4001,4002);assert(g.source==Source::Usb&&!strcmp(g.why,"NO_TX_SAG"));
    // An in-between dip resets the run.
    Guess h;h.loadPair(4000,4002);h.loadPair(4000,4012);h.loadPair(4000,4001);h.loadPair(4000,4002);
    assert(h.source==Source::Unknown);
  }
  { // Booted on USB with a full cell: flat at ~4.2 V.
    Guess g;for(int i=0;i<4;++i)win(g,4196+(uint16_t)(i%2)*3);
    assert(g.source==Source::Usb&&!strcmp(g.why,"PINNED_4V2"));
    // A full cell on battery (under load) is below 4.18 V: not pinned.
    Guess b;for(int i=0;i<6;++i)win(b,4150);assert(b.source==Source::Unknown);
  }
  { // Booted on USB, part charged: CC charge raises it steadily.
    Guess g;uint16_t v=3800;for(int i=0;i<20;++i){win(g,v);v+=3;}
    assert(g.source==Source::Usb&&!strcmp(g.why,"RISING"));
  }
  { // ...but not within 6 minutes of a transmission (recovery, not charge).
    Guess g;uint16_t v=3800;
    for(int i=0;i<20;++i){win(g,v);v+=3;g.noteRadio(t-1000);}
    assert(g.source==Source::Unknown);
  }
  { // Discharging with the radio idle: falling means battery.
    Guess g;uint16_t v=3900;for(int i=0;i<20;++i){win(g,v);v-=2;}
    assert(g.source==Source::Battery&&!strcmp(g.why,"FALLING"));
  }
  { // Windows from long ago don't count as a jump.
    Guess g;win(g,3800);win(g,3860,60000);assert(g.source==Source::Unknown);
  }
  assert(!strcmp(name(Source::Usb),"USB"));
  printf("GUESS_OK\n");
}
"""

HEADER = r"""
#include "cyd32_ui.cpp"
#include <assert.h>
#include <stdio.h>
#include <string>
static std::string draw(){
  MockDisplay::printedText.clear();redraw=true;
  for(int i=0;i<2;++i){mock_time_ms+=160;cyd32UiTick(nullptr,9000,false);}
  std::string t=MockDisplay::printedText;MockDisplay::printedText.clear();return t;
}
int main(){
  cyd32UiBegin();
  for(int i=0;i<4;++i){mock_time_ms+=160;cyd32UiTick(nullptr,9000,false);}
  screen=Screen::Home;
  batteryPercent=60;batteryMillivolts=3900;batteryMeter.lastWindowMillivolts=3900;
  batteryDisplayVolts=false;
  {std::string t=draw();assert(t.find("~60%")!=std::string::npos);}
  powerGuess.set(SqePower::Source::Usb,"TEST");
  {std::string t=draw();assert(t.find("USB")!=std::string::npos);assert(t.find("~60%")==std::string::npos);}
  batteryDisplayVolts=true; // SHOW V keeps the (charger) voltage
  {std::string t=draw();assert(t.find("3.90V")!=std::string::npos);}
  batteryDisplayVolts=false;
  powerGuess.set(SqePower::Source::Battery,"TEST");
  {std::string t=draw();assert(t.find("~60%")!=std::string::npos);}
  batteryMeter.lastWindowMillivolts=120; // nothing on the connector
  {std::string t=draw();assert(t.find("NONE")!=std::string::npos);}
  // Calibration screen warns that calibrating on USB is pointless.
  batteryMeter.lastWindowMillivolts=3900;powerGuess.set(SqePower::Source::Usb,"TEST");
  screen=Screen::BatteryCalibration;
  {std::string t=draw();assert(t.find("ON USB (GUESS): UNPLUG TO CALIBRATE")!=std::string::npos);}
  printf("HEADER_OK\n");
}
"""


def build_and_run(code, extra):
    cc = shutil.which("g++") or shutil.which("clang++")
    with tempfile.TemporaryDirectory() as tmp:
        src = pathlib.Path(tmp) / "t.cpp"
        src.write_text(code)
        exe = pathlib.Path(tmp) / "t"
        built = subprocess.run([cc, "-std=c++17", "-O1", "-w", *extra, str(src), "-o", str(exe)],
                               capture_output=True, text=True)
        if built.returncode:
            return built
        return subprocess.run([str(exe)], capture_output=True, text=True)


@unittest.skipUnless(shutil.which("g++") or shutil.which("clang++"), "C++ compiler needed")
class PowerSourceTests(unittest.TestCase):
    def test_guess_rules(self):
        r = build_and_run(GUESS, ["-I", str(ROOT / "include")])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr[-2000:])
        self.assertIn("GUESS_OK", r.stdout)

    def test_header_usb_none_and_calibration_warning(self):
        r = build_and_run(HEADER, ["-DSQE_CYD32=1", "-I", str(MOCK), "-I", str(ROOT / "include"),
                                   "-I", str(ROOT / "src"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                                   str(ROOT / "src/scenarios.cpp")])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr[-3000:])
        self.assertIn("HEADER_OK", r.stdout)

    def test_load_test_uses_wifi_cases_only(self):
        ui = (ROOT / "src/cyd32_ui.cpp").read_text(encoding="utf-8")
        self.assertIn("batteryTxIsWifi=kScenarios[i].kind==Kind::WifiAp||kScenarios[i].kind==Kind::WifiRemoteId;", ui)
        self.assertIn("if(loadedAt&&now-loadedAt<20000u)powerGuess.loadPair(loadedMv,quiet);", ui)
        self.assertIn("power=%s,power_why=%s,tx_sag_mV=%d", ui)


if __name__ == "__main__":
    unittest.main()
