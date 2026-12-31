"""CYD 3.2 GUI review fixes, exercised on the real UI code (host TFT mock).

The UI translation unit is #included so the test can set screens directly and
drive real touches. Covers:
  1. SUITE (and landscape TESTS) are inert while on air or during a suite;
     main.cpp also ignores touch SUITE while busy.
  2. A failed radio start is visible on HOME (landscape and portrait).
  3. Portrait HEALTH refresh never paints the landscape value block.
  4. Portrait MENU page label no longer overprints the ROTATE hint.
  5. Portrait footers carry the label of the action they trigger
     (Details' right button is RUN, inert while busy).
  Minor: truncation marker, full case ID for long on-air names, BLE channels,
  history failure colour, reset-reason names, uptime clock, 5-point wording.
"""
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MOCK = ROOT / "tools/readme_capture/include"

CODE = r"""
#include "cyd32_ui.cpp"
#include <assert.h>
#include <stdio.h>
#include <string>
static std::string drawn(){std::string t=MockDisplay::printedText;MockDisplay::printedText.clear();return t;}
static bool has(const std::string& t,const char* s){return t.find(s)!=std::string::npos;}
static void ticks(int n,const char* a=nullptr,bool suite=false){
  for(int i=0;i<n;++i){mock_time_ms+=160;cyd32UiTick(a,9000,suite);}
}
static void show(Screen sc,const char* a=nullptr,bool suite=false){
  screen=sc;redraw=true;MockDisplay::printedText.clear();ticks(2,a,suite);
}
static Cyd32UiAction tap(int x,int y,const char* a,bool suite){
  Cyd32UiAction r=Cyd32UiAction::None,t;
  mock_time_ms+=400;MockDisplay::touch=false;cyd32UiTick(a,9000,suite);
  MockDisplay::x=x;MockDisplay::y=y;MockDisplay::touch=true;mock_time_ms+=80;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  mock_time_ms+=80;MockDisplay::touch=false;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  return r;
}
static uint16_t px(int x,int y){TFT_eSPI* s=MockDisplay::screen;return s->pixel[(size_t)y*s->width()+x];}
int main(){
  cyd32UiBegin();ticks(4);
  // ---- 1. SUITE / TESTS inert while busy (landscape) ----
  assert(tap(265,225,"BLE-DRONE",false)==Cyd32UiAction::None);
  assert(tap(265,225,"BLE-AIRTAG",true)==Cyd32UiAction::None);
  assert(tap(265,225,nullptr,true)==Cyd32UiAction::None);      // suite gap
  assert(tap(160,225,"BLE-DRONE",false)==Cyd32UiAction::Stop); // STOP still works
  screen=Screen::Home;redraw=true;
  assert(tap(265,225,nullptr,false)==Cyd32UiAction::None);     // idle: opens confirm
  assert(screen==Screen::SuiteConfirm);
  screen=Screen::Home;redraw=true;
  assert(tap(55,225,"BLE-DRONE",false)==Cyd32UiAction::None);
  assert(screen==Screen::Home);
  show(Screen::Home,"BLE-DRONE");
  assert(!has(MockDisplay::printedText,"[SET]"));              // TX TIME inert on air
  show(Screen::Home);
  assert(has(MockDisplay::printedText,"[SET]"));
  printf("SUITE_LOCK_OK\n");

  // ---- 2. failed start visible on HOME ----
  cyd32UiSetRadioStarting("WIFI-AXON");cyd32UiSetRadioError("AP_MAC_MISMATCH");show(Screen::Home);
  { std::string t=drawn();assert(has(t,"RETRY >"));assert(has(t,"AP_MAC_MISMATCH")); }
  cyd32UiSetRadioStarting("WIFI-AXON");show(Screen::Home);
  { std::string t=drawn();assert(has(t,"STARTING"));assert(!has(t,"RETRY >")); }
  cyd32UiSetRadioError(nullptr);show(Screen::Home);
  { std::string t=drawn();assert(!has(t,"RETRY >")); }
  printf("START_FAILED_OK\n");

  // ---- minor: long on-air name shows the unique case ID ----
  selected=300;show(Screen::Home,kScenarios[300].id);
  // The distinguishing OUI must be visible (vendor-first name, or the ID).
  { std::string t=drawn();assert(has(t,"D03F27")); }
  // ---- minor: truncation is marked ----
  // Libraries are A-Z by name: find the page holding the long Axon name.
  category=DeviceCategory::Axon;page=0;
  for(size_t r=0;r<totalMatches();++r){char n[64];scenarioDeviceName(*atRank(r),n,sizeof n);
    if(strstr(n,"advertisement")){page=r/4;break;}}
  show(Screen::Library);
  { std::string t=drawn();assert(has(t,"adver..")); }
  // ---- minor: BLE channels, history colour, reset reason, uptime ----
  selected=7;show(Screen::Details);
  { std::string t=drawn();assert(has(t,"CHANNELS: 37/38/39"));assert(!has(t,"CHANNEL: 0")); }
  assert(!strcmp(resetReasonName(1),"POWER-ON")&&!strcmp(resetReasonName(9),"BROWNOUT"));
  assert(!strcmp(resetReasonName(99),"OTHER"));
  cyd32UiSetResetReason(9);show(Screen::Recovery);
  { std::string t=drawn();assert(has(t,"RESET: BROWNOUT (9)"));assert(has(t,"FIVE POINTS")); }
  show(Screen::Home);
  { std::string t=drawn();assert(has(t,"UP 0:"));assert(!has(t,"--/-- --:--")); }
  cyd32UiRecordResult("WIFI-NEG","radio_start_failed",1000);show(Screen::History);
  { bool pink=false;for(int x=15;x<200;++x)if(px(x,45+23+4)==kPink)pink=true;assert(pink); }
  printf("MINOR_OK\n");

  // ---- portrait ----
  rotateCurrentScreen();ticks(4);
  // 1. portrait home SUITE inert while busy, allowed idle
  screen=Screen::Home;redraw=true;
  assert(tap(200,300,"BLE-DRONE",false)==Cyd32UiAction::None);
  assert(tap(200,300,nullptr,true)==Cyd32UiAction::None);
  screen=Screen::Home;redraw=true;
  assert(tap(200,300,nullptr,false)==Cyd32UiAction::None);
  assert(screen==Screen::SuiteConfirm);
  // 2. failure visible in portrait
  cyd32UiSetRadioStarting("WIFI-AXON");cyd32UiSetRadioError("SOFTAP_START");show(Screen::Home);
  { std::string t=drawn();assert(has(t,"RETRY: SOFTAP_START")); }
  cyd32UiSetRadioError(nullptr);
  // 3. portrait HEALTH keeps its own rows across 1 s refreshes
  show(Screen::Diagnostics);
  const uint16_t border=px(5,90);
  assert(border==kPurple);
  ticks(15);                      // > 2 s: several refreshes
  assert(px(5,90)==kPurple);      // landscape fillRect(8,61,...) never ran
  { std::string t=drawn();assert(!has(t,"SERIAL TX SPACE"));assert(has(t,"UPTIME")); }
  // 4. MENU is an icon-tile grid: all entries at once, no page label or ROTATE hint
  menuPage=0;show(Screen::MainMenu);
  { std::string t=drawn();assert(has(t,"SETTINGS"));assert(has(t,"HELP"));
    assert(!has(t,"PAGE 1/3"));assert(!has(t,"ROTATE: TOP-RIGHT")); }
  // 5. portrait footer labels match their actions
  selected=7;show(Screen::Details);
  { std::string t=drawn();assert(has(t,"FAVORITES"));assert(has(t,"RUN"));assert(!has(t,"NEXT >")); }
  assert(tap(200,300,"BLE-DRONE",false)==Cyd32UiAction::None);   // RUN inert on air
  screen=Screen::Details;redraw=true;
  assert(tap(200,300,nullptr,true)==Cyd32UiAction::None);        // ...and in a suite gap
  screen=Screen::Details;redraw=true;
  assert(tap(200,300,nullptr,false)==Cyd32UiAction::Run);         // idle: RUN, as labelled
  show(Screen::Activity);
  { std::string t=drawn();assert(has(t,"EVIDENCE"));assert(has(t,"DETAILS")); }
  category=DeviceCategory::Cameras;page=0;show(Screen::Library);
  { std::string t=drawn();assert(has(t,"CAMERAS / DASHCAMS 1/25")); }
  printf("PORTRAIT_OK\n");
  return 0;
}
"""


class CydGuiFixTests(unittest.TestCase):
    def test_gui_fixes_on_real_ui(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "gui.cpp").write_text(CODE, encoding="utf-8")
            built = subprocess.run(
                [cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1", "-I", str(MOCK),
                 "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                 str(folder / "gui.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                 str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "gui")],
                capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            run = subprocess.run([str(folder / "gui")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr[-3000:])
        for marker in ("SUITE_LOCK_OK", "START_FAILED_OK", "MINOR_OK", "PORTRAIT_OK"):
            self.assertIn(marker, run.stdout)

    def test_main_ignores_touch_suite_while_busy(self):
        main = (ROOT / "src/main.cpp").read_text(encoding="utf-8")
        self.assertEqual(main.count("SUITE_IGNORED_WHILE_BUSY"), 2)  # CYD + C5
        self.assertIn("if(g_active||g_suite||g_playlist){", main)
        self.assertNotIn("4-corner", main)

    def test_no_stale_touch_or_scene_wording(self):
        ui = (ROOT / "src/cyd32_ui.cpp").read_text(encoding="utf-8")
        for stale in ("4-CORNER", "FOUR CORNERS", "4 CORNERS", "FIVE SCENES",
                      '"--/-- --:--"', "RESET REASON CODE"):
            self.assertNotIn(stale, ui)


if __name__ == "__main__":
    unittest.main()
