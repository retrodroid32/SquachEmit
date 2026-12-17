"""CYD UX features, driven on the real UI code (host TFT mock):

  1. RUN ALL for one device category (landscape title button, portrait line)
  2. Suite progress on HOME ("12/28 ~7m")
  3. SUITE and RUN ALL go through a confirm screen with case count and time
  4. Details shows stock vs fork SquachWatch expectations when they differ
  5. Vendor-first names for vendor-prefix cases ("Wyze camera D03F27")
  6. RETRY re-runs the case that failed to start
  7. Recent-cases chips on HOME, one tap to re-run
  8. Firmware version + build on the Firmware screen
"""
import json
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
static Cyd32UiAction tap(int x,int y,const char* a=nullptr,bool suite=false){
  Cyd32UiAction r=Cyd32UiAction::None,t;
  mock_time_ms+=400;MockDisplay::touch=false;cyd32UiTick(a,9000,suite);
  MockDisplay::x=x;MockDisplay::y=y;MockDisplay::touch=true;mock_time_ms+=80;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  mock_time_ms+=80;MockDisplay::touch=false;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  return r;
}
static size_t idx(const char* id){const Scenario* s=findScenario(id);assert(s);return (size_t)(s-kScenarios);}
int main(){
  cyd32UiBegin();ticks(4);
  landscapeBubble=SqeBubble::State{};

  // ---- 3. SUITE needs a confirm; CANCEL returns, START runs everything ----
  screen=Screen::Home;redraw=true;
  assert(tap(265,225)==Cyd32UiAction::None);
  assert(screen==Screen::SuiteConfirm);
  show(Screen::SuiteConfirm);
  { std::string t=drawn();char want[40];snprintf(want,sizeof want,"RUN ALL %u CASES?",(unsigned)kScenarioCount);
    assert(has(t,want));assert(has(t,"ABOUT 111 MIN"));assert(has(t,"CANCEL"));assert(has(t,"START")); }
  assert(tap(50,225)==Cyd32UiAction::None);assert(screen==Screen::Home);
  assert(tap(265,225)==Cyd32UiAction::None);
  assert(tap(265,225)==Cyd32UiAction::Suite);
  assert(cyd32UiSuiteCategory()==-1);assert(screen==Screen::Home);
  printf("CONFIRM_OK\n");

  // ---- 1. RUN ALL for one category ----
  category=DeviceCategory::Axon;page=0;show(Screen::Library);
  { std::string t=drawn();assert(has(t,"RUN ALL")); }
  assert(tap(260,30)==Cyd32UiAction::None);assert(screen==Screen::SuiteConfirm);
  show(Screen::SuiteConfirm);
  { std::string t=drawn();assert(has(t,"RUN ALL AXON?"));
    char want[40];snprintf(want,sizeof want,"%u CASES",(unsigned)deviceCategoryCaseCount(DeviceCategory::Axon));
    assert(has(t,want)); }
  assert(tap(50,225)==Cyd32UiAction::None);assert(screen==Screen::Library); // CANCEL back to library
  assert(tap(260,30)==Cyd32UiAction::None);
  assert(tap(265,225)==Cyd32UiAction::Suite);
  assert(cyd32UiSuiteCategory()==(int)DeviceCategory::Axon);
  printf("CATEGORY_OK\n");

  // ---- 2. Suite progress replaces the case count while a suite runs ----
  cyd32UiSetSuiteProgress(12,28,402);show(Screen::Home,"BLE-AXON-NAME",true);
  { std::string t=drawn();assert(has(t,"12/28 ~7m")); }
  cyd32UiSetSuiteProgress(0,0,0);show(Screen::Home);
  { std::string t=drawn();char want[24];snprintf(want,sizeof want,"%u CASES",(unsigned)kScenarioCount);assert(has(t,want)); }
  printf("PROGRESS_OK\n");

  // ---- 4. stock vs fork expectations ----
  selected=idx("FORK-BLE-SKIM-JDY09");show(Screen::Details);
  { std::string t=drawn();assert(has(t,"STOCK: NONE   FORK: SKIMMER")); }
  selected=idx("BLE-DRONE");show(Screen::Details);
  { std::string t=drawn();assert(has(t,"EXPECTS: DRONE"));assert(!has(t,"FORK:")); }
  // ---- 5. vendor-first names ----
  { char n[64];scenarioDeviceName(kScenarios[idx("V150-OUI-CAMERA-D03F27")],n,sizeof n);
    assert(!strcmp(n,"Wyze camera D03F27")); }
  // ---- 8. version on the Firmware screen ----
  show(Screen::OtaInfo);
  { std::string t=drawn();assert(has(t,"v1.3.0-dev  BUILD local")); }
  printf("DETAILS_OK\n");

  // ---- 6. RETRY re-runs the failed case even after the selection moved ----
  cyd32UiSetRadioStarting("WIFI-AXON");cyd32UiSetRadioError("AP_MAC_MISMATCH");
  selected=idx("BLE-DRONE");show(Screen::Home);
  assert(tap(40,190)==Cyd32UiAction::Run);
  assert(selected==idx("WIFI-AXON"));
  cyd32UiSetRadioError(nullptr);screen=Screen::Home;redraw=true;
  assert(tap(40,190)==Cyd32UiAction::None);assert(screen==Screen::Activity); // normal: ACTIVITY
  printf("RETRY_OK\n");

  // ---- 7. recent chips: last 3 distinct cases, newest first, tap re-runs ----
  cyd32UiRecordResult("BLE-DRONE","ok",1000);
  cyd32UiRecordResult("V150-OUI-CAMERA-D03F27","ok",2000);
  cyd32UiRecordResult("FORK-BLE-SKIM-JDY09","ok",3000);
  cyd32UiRecordResult("FORK-BLE-SKIM-JDY09","ok",3500);
  landscapeBubble=SqeBubble::State{};show(Screen::Home);
  assert(recentShown&&recentN==3);
  assert(recentIdx[0]==idx("FORK-BLE-SKIM-JDY09"));
  assert(recentIdx[1]==idx("V150-OUI-CAMERA-D03F27"));
  assert(recentIdx[2]==idx("BLE-DRONE"));
  selected=0;
  assert(tap(34+86+10,30)==Cyd32UiAction::Run);
  assert(selected==idx("V150-OUI-CAMERA-D03F27"));
  // Hidden (and untappable) while transmitting.
  show(Screen::Home,"BLE-DRONE");assert(!recentShown);
  assert(tap(34+10,30,"BLE-DRONE")!=Cyd32UiAction::Run);
  printf("RECENT_OK\n");

  // ---- portrait: confirm, RUN ALL line, RETRY line ----
  rotateCurrentScreen();ticks(4);
  screen=Screen::Home;redraw=true;
  assert(tap(200,300)==Cyd32UiAction::None);assert(screen==Screen::SuiteConfirm);
  assert(tap(200,300)==Cyd32UiAction::Suite);assert(cyd32UiSuiteCategory()==-1);
  // Short family (<=8 cases): the full label (long ones, like ALPR after the
  // v1.54.1 additions, share the line with JUMP A-Z).
  category=DeviceCategory::Raven;page=0;show(Screen::Library);
  { std::string t=drawn();assert(has(t,"RUN ALL IN THIS CATEGORY >")); }
  assert(tap(100,272)==Cyd32UiAction::None);assert(screen==Screen::SuiteConfirm);
  assert(tap(40,300)==Cyd32UiAction::None);assert(screen==Screen::Library);
  assert(tap(100,272)==Cyd32UiAction::None);
  assert(tap(200,300)==Cyd32UiAction::Suite);
  assert(cyd32UiSuiteCategory()==(int)DeviceCategory::Raven);
  cyd32UiSetRadioStarting("WIFI-AXON");cyd32UiSetRadioError("SOFTAP_START");
  selected=idx("BLE-DRONE");screen=Screen::Home;redraw=true;
  assert(tap(100,275)==Cyd32UiAction::Run);assert(selected==idx("WIFI-AXON"));
  cyd32UiSetRadioError(nullptr);
  show(Screen::OtaInfo);
  { std::string t=drawn();assert(has(t,"v1.3.0-dev  local")); }
  printf("PORTRAIT_OK\n");
  return 0;
}
"""


class CydUxFeatureTests(unittest.TestCase):
    def test_features_on_real_ui(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "ux.cpp").write_text(CODE, encoding="utf-8")
            built = subprocess.run(
                [cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1", "-I", str(MOCK),
                 "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                 str(folder / "ux.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                 str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "ux")],
                capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            run = subprocess.run([str(folder / "ux")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout[-1500:] + run.stderr[-3000:])
        for marker in ("CONFIRM_OK", "CATEGORY_OK", "PROGRESS_OK", "DETAILS_OK",
                       "RETRY_OK", "RECENT_OK", "PORTRAIT_OK"):
            self.assertIn(marker, run.stdout)

    def test_fork_header_matches_workbench_table(self):
        result = subprocess.run(["python3", str(ROOT / "tools/generate_fork_expectations.py"), "--check"],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        fork = json.loads((ROOT / "workbench/fork_expectations.json").read_text(encoding="utf-8"))
        header = (ROOT / "include/sqe_fork_expectations.h").read_text(encoding="utf-8")
        for cid, label in fork["overrides"].items():
            self.assertIn(f'{{"{cid}", "{label}"}}', header)

    def test_main_suite_category_and_progress(self):
        main = (ROOT / "src/main.cpp").read_text(encoding="utf-8")
        self.assertIn("startSuite(cyd32UiSuiteCategory(), cyd32UiSweepScope());", main)
        self.assertIn("cyd32UiSetSuiteProgress(g_suiteDone, g_suiteTotal, left / 1000u);", main)
        self.assertIn("while (g_suiteNext < kScenarioCount && !suiteIncludes(g_suiteNext)) ++g_suiteNext;", main)
        self.assertIn('Serial.println("STATE,SUITE_START");', main)  # unchanged for parsers
        self.assertIn('SUITE <category>', main)

    def test_every_vendor_prefix_name_is_vendor_first_and_unique(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        code = r"""
#include "scenario_display.h"
#include <cstdio>
int main(){for(size_t i=0;i<kScenarioCount;++i){const char* id=kScenarios[i].id;
 if(!strncmp(id,"V150-OUI-",9)||!strncmp(id,"FORK-OUI-",9)){char n[64];
 scenarioDeviceName(kScenarios[i],n,sizeof n);printf("%s\t%s\n",id,n);}}}
"""
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "n.cpp").write_text(code, encoding="utf-8")
            subprocess.run([cc, "-std=c++11", "-I", str(ROOT / "include"), str(folder / "n.cpp"),
                            str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "n")],
                           check=True, capture_output=True, text=True)
            rows = [l.split("\t") for l in subprocess.run(
                [str(folder / "n")], check=True, capture_output=True, text=True).stdout.splitlines()]
        self.assertEqual(len(rows), 179)
        names = [n for _, n in rows]
        self.assertEqual(len(set(names)), len(names))
        for cid, name in rows:
            self.assertTrue(name.endswith(cid.rsplit("-", 1)[1]), (cid, name))
            self.assertNotIn("upstream", name)
            self.assertNotIn(" device ", name + " ")


if __name__ == "__main__":
    unittest.main()
