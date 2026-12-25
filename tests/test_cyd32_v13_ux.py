"""v1.3.0-dev CYD UX additions, driven on the real UI code (host TFT mock):

  3. RESUME an unfinished suite after power loss (prompt, LATER, DISCARD)
  4. Libraries A-Z by on-screen name, with JUMP A-Z (landscape + portrait)
  6. SCREEN & TOUCH: landscape calibration from Settings + a touch test
  7. 5 brightness levels, 4 idle-dim times, optional dimming during tests
 11. First-run tour on a fresh board; replay from HELP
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
static Cyd32UiAction tap(int x,int y,const char* a=nullptr,bool suite=false){
  Cyd32UiAction r=Cyd32UiAction::None,t;
  mock_time_ms+=400;MockDisplay::touch=false;cyd32UiTick(a,9000,suite);
  MockDisplay::x=x;MockDisplay::y=y;MockDisplay::touch=true;mock_time_ms+=80;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  mock_time_ms+=80;MockDisplay::touch=false;
  t=cyd32UiTick(a,9000,suite);if(t!=Cyd32UiAction::None)r=t;
  return r;
}
static std::string nameAt(size_t rank){char n[64];scenarioDeviceName(*atRank(rank),n,sizeof n);return n;}
static void lower(std::string& s){for(char& c:s)c=(char)tolower((unsigned char)c);}
int main(int argc,char** argv){
  const std::string mode=argc>1?argv[1]:"";
  if(mode=="fresh"){
    // ---- 11. A fresh board: calibrate, then the tour, then HOME ----
    mock_landscape_touch_saved=false;mock_tour_done=false;
    cyd32UiBegin();ticks(2);
    assert(!calibrated&&tourPending);
    MockDisplay::x=100;MockDisplay::y=100;MockDisplay::touch=true;ticks(2);MockDisplay::touch=false;ticks(2);
    assert(calibrated&&screen==Screen::Tour&&tourPage==0);
    show(Screen::Tour);{std::string t=drawn();assert(has(t,"WELCOME  1/3"));assert(has(t,"Nothing transmits until you tap RUN."));assert(has(t,"SKIP"));}
    assert(tap(265,225)==Cyd32UiAction::None);assert(tourPage==1);
    assert(tap(160,225)==Cyd32UiAction::None);assert(tourPage==0);   // < BACK
    tap(265,225);tap(265,225);assert(tourPage==2);
    show(Screen::Tour);{std::string t=drawn();assert(has(t,"DONE"));assert(has(t,"RESUME"));}
    tap(265,225);
    assert(screen==Screen::Home&&!tourPending&&mock_tour_done);
    printf("TOUR_FIRST_RUN_OK\n");
    return 0;
  }
  if(mode=="upgrade"){
    // A board upgraded from v1.2 (touch already calibrated) skips the tour.
    mock_tour_done=false;
    cyd32UiBegin();ticks(2);
    assert(calibrated&&!tourPending&&screen==Screen::Home&&mock_tour_done);
    printf("TOUR_UPGRADE_SKIPPED_OK\n");
    return 0;
  }
  MockSerialOutput::capture=true;
  cyd32UiBegin();ticks(4);
  landscapeBubble=SqeBubble::State{};

  // ---- 4. Every library is A-Z by the name on screen ----
  for(size_t c=0;c<kDeviceCategoryCount;++c){
    category=(DeviceCategory)c;
    assert(totalMatches()==deviceCategoryCaseCount(category));
    for(size_t r=1;r<totalMatches();++r){
      std::string a=nameAt(r-1),b=nameAt(r);lower(a);lower(b);
      assert(a<=b);
    }
  }
  printf("LIBRARY_AZ_OK\n");

  // JUMP A-Z: shown for long families only; a letter lands on its page.
  category=DeviceCategory::IBeacon;page=0;show(Screen::Library);
  {std::string t=drawn();assert(!has(t,"JUMP A-Z"));}
  category=DeviceCategory::Drones;page=0;show(Screen::Library);
  {std::string t=drawn();assert(has(t,"JUMP A-Z"));}
  assert(tap(160,202)==Cyd32UiAction::None);assert(screen==Screen::LetterJump);
  show(Screen::LetterJump);{std::string t=drawn();assert(has(t,"JUMP TO"));assert(has(t,"DRONES / REMOTE ID"));}
  // 'P' is cell 15: column 1, row 2 -> (6+44+20, 44+76+16)
  assert(letterHasCases(16));
  tap(6+44+20,44+2*38+16);
  assert(screen==Screen::Library);
  {std::string n=nameAt(page*4);bool foundP=false;
   for(size_t r=page*4;r<page*4+4&&r<totalMatches();++r)foundP=foundP||toupper(nameAt(r)[0])=='P';
   assert(foundP);
   assert(toupper(kScenarios[selected].id[0])!=0);
   char sel[64];scenarioDeviceName(kScenarios[selected],sel,sizeof sel);assert(toupper(sel[0])=='P');}
  // A letter with no cases does nothing.
  {int empty=-1;for(int k=0;k<26;++k)if(!letterHasCases(jumpLetter(k))){empty=k;break;}
   assert(empty>=0);screen=Screen::LetterJump;size_t before=page;
   tap(6+(empty%7)*44+20,44+(empty/7)*38+16);assert(screen==Screen::LetterJump&&page==before);}
  tap(50,225);assert(screen==Screen::Library);
  printf("JUMP_OK\n");

  // ---- 3. Unfinished suite: prompt, LATER, SUITE asks again, DISCARD ----
  screen=Screen::Home;redraw=true;ticks(2);
  cyd32UiOfferResume(3,14,108);
  assert(screen==Screen::ResumePrompt);
  show(Screen::ResumePrompt);
  {std::string t=drawn();assert(has(t,"UNFINISHED RUN"));assert(has(t,"DRONES / REMOTE ID"));
   assert(has(t,"STOPPED AT CASE 15 OF 108"));assert(has(t,"94 LEFT"));
   assert(has(t,"NOTHING TRANSMITS UNTIL YOU TAP RESUME"));
   assert(has(t,"DISCARD"));assert(has(t,"LATER"));assert(has(t,"RESUME"));}
  assert(tap(160,225)==Cyd32UiAction::None);assert(screen==Screen::Home);   // LATER
  assert(tap(265,225)==Cyd32UiAction::None);assert(screen==Screen::ResumePrompt); // SUITE asks again
  assert(tap(265,225)==Cyd32UiAction::Resume);assert(screen==Screen::Home);
  screen=Screen::ResumePrompt;
  assert(tap(50,225)==Cyd32UiAction::ResumeDiscard);
  // A RUN ALL while the offer is open warns that it replaces the run.
  category=DeviceCategory::Axon;page=0;show(Screen::Library);
  tap(260,30);assert(screen==Screen::SuiteConfirm);
  show(Screen::SuiteConfirm);{std::string t=drawn();assert(has(t,"STARTING REPLACES YOUR UNFINISHED RUN"));}
  cyd32UiClearResumeOffer();
  show(Screen::SuiteConfirm);{std::string t=drawn();assert(!has(t,"UNFINISHED"));}
  screen=Screen::Home;redraw=true;ticks(2);
  assert(tap(265,225)==Cyd32UiAction::None);assert(screen==Screen::SuiteConfirm); // normal confirm again
  screen=Screen::Home;redraw=true;ticks(2);
  // Offered while a test is running: no prompt over the running test.
  cyd32UiOfferResume(-1,3,369);cyd32UiClearResumeOffer();
  printf("RESUME_OK\n");

  // ---- 7. Brightness 5 levels, idle dim 4 times, dim during tests ----
  brightnessLevel=4;screenTimeout=0;settingsGroup=SG_DISPLAYPOWER;show(Screen::Settings);
  {std::string t=drawn();assert(has(t,"BACKLIGHT: 100%"));assert(has(t,"IDLE DIM: OFF"));}
  for(int i=0;i<5;++i)tap(150,60);
  assert(brightnessLevel==4);
  tap(150,60);assert(brightnessLevel==0);
  show(Screen::Settings);{std::string t=drawn();assert(has(t,"BACKLIGHT: 20%"));}
  tap(150,140);tap(150,140);assert(screenTimeout==2);
  show(Screen::Settings);{std::string t=drawn();assert(has(t,"IDLE DIM: 1 MINUTE"));}
  tap(150,140);show(Screen::Settings);{std::string t=drawn();assert(has(t,"IDLE DIM: 5 MINUTES"));}
  tap(150,140);assert(screenTimeout==0);
  // A suite never dims unless DIM DURING TESTS is on.
  screenTimeout=1;dimDuringTests=false;screenDimmed=false;
  screen=Screen::Home;lastTouchActivity=mock_time_ms;
  for(int i=0;i<220;++i){mock_time_ms+=160;cyd32UiTick(nullptr,9000,true);}
  assert(!screenDimmed);
  dimDuringTests=true;lastTouchActivity=mock_time_ms;
  for(int i=0;i<220;++i){mock_time_ms+=160;cyd32UiTick(nullptr,9000,true);}
  assert(screenDimmed);
  // The waking tap is swallowed: it can never hit STOP or anything else.
  assert(tap(160,225,nullptr,true)==Cyd32UiAction::None);assert(!screenDimmed);
  assert(tap(160,225,nullptr,true)==Cyd32UiAction::Stop);
  screenTimeout=0;dimDuringTests=false;
  printf("DIMMING_OK\n");

  // ---- 6. SCREEN & TOUCH and the touch test ----
  settingsGroup=SG_SYSTEM;show(Screen::Settings);{std::string t=drawn();assert(has(t,"SCREEN & TOUCH"));}
  tap(150,104);assert(screen==Screen::TouchSetup); // System row 1
  show(Screen::TouchSetup);
  {std::string t=drawn();assert(has(t,"DIM DURING TESTS: OFF"));assert(has(t,"CALIBRATE LANDSCAPE TOUCH"));
   assert(has(t,"CALIBRATE PORTRAIT TOUCH"));assert(has(t,"TOUCH TEST"));}
  tap(150,60);assert(dimDuringTests);tap(150,60);assert(!dimDuringTests);
  tap(150,180);assert(screen==Screen::TouchTest&&ttIndex==0);
  show(Screen::TouchTest);{std::string t=drawn();assert(has(t,"TAP THE YELLOW CROSS (1 OF 5)"));}
  for(uint8_t i=0;i<5;++i){int x,y;touchTarget(i,x,y);tap(x+3,y-2);}
  assert(ttIndex==5);
  show(Screen::TouchTest);{std::string t=drawn();assert(has(t,"GOOD - AVG 3px, WORST 3px"));}
  tap(160,225);assert(ttIndex==0);                         // RESTART
  for(uint8_t i=0;i<5;++i){int x,y;touchTarget(i,x,y);tap(x+(i==2?28:0),y);}
  show(Screen::TouchTest);{std::string t=drawn();assert(has(t,"OFF BY 28px - RECALIBRATE"));}
  // CALIBRATE waits for the finger to lift, runs the wizard, then re-tests.
  const unsigned calls=MockDisplay::calibrateTouchCalls;
  tap(265,225);
  ticks(2);
  assert(MockDisplay::calibrateTouchCalls==calls+1);
  assert(screen==Screen::TouchTest&&ttIndex==0&&!landscapeCalPending);
  // Same from SCREEN & TOUCH, and never while a test is on air.
  screen=Screen::TouchSetup;settingsSubmenuFlow=true;redraw=true;ticks(1);
  tap(150,100);ticks(2);assert(MockDisplay::calibrateTouchCalls==calls+2);
  onAirIndicator=true;screen=Screen::TouchSetup;startLandscapeCalibration();
  assert(!landscapeCalPending);onAirIndicator=false;
  screen=Screen::TouchSetup;redraw=true;ticks(1);
  tap(50,225);assert(screen==Screen::Settings&&settingsGroup==SG_SYSTEM);   // BACK -> System
  printf("TOUCH_OK\n");

  // ---- 11. Replay the tour from HELP; DONE goes back to HELP ----
  show(Screen::Help);{std::string t=drawn();assert(has(t,"SHOW THE TOUR"));}
  tap(240,195);assert(screen==Screen::Tour&&tourPage==0);
  tap(50,225);assert(screen==Screen::Help);                      // SKIP
  tap(240,195);tap(265,225);tap(265,225);tap(265,225);assert(screen==Screen::Help);
  printf("TOUR_REPLAY_OK\n");

  // ---- Desktop mirror gets the device's own library rows + screen names ----
  MockSerialOutput::text.clear();
  category=DeviceCategory::Cameras;page=1;screen=Screen::Library;
  cyd32UiStreamState(nullptr,0,false,true);
  {std::string out=MockSerialOutput::text;char want[64];
   snprintf(want,sizeof want,"UI LIBROWS BEGIN %u 1 %u",(unsigned)DeviceCategory::Cameras,(unsigned)totalMatches());
   assert(has(out,want));
   snprintf(want,sizeof want,"UI LIBROWS ROW 0 %s",atRank(4)->id);assert(has(out,want));
   assert(has(out,"UI LIBROWS END"));}
  screen=Screen::TouchTest;MockSerialOutput::text.clear();cyd32UiStreamState(nullptr,0,false,true);
  assert(has(MockSerialOutput::text,"UI STATE 1 TOUCHTEST "));
  printf("STREAM_OK\n");

  // ---- Portrait: JUMP A-Z on the RUN ALL line, letters grid, resume ----
  rotateCurrentScreen();assert(portraitMode);
  category=DeviceCategory::Cameras;page=0;screen=Screen::Library;redraw=true;MockDisplay::printedText.clear();ticks(2);
  {std::string t=drawn();assert(has(t,"RUN ALL >"));assert(has(t,"JUMP A-Z >"));}
  tap(180,272);assert(screen==Screen::LetterJump);
  // 'B' = cell 1 (col 1, row 0)
  tap(4+47+20,64+16);assert(screen==Screen::Library);
  {char sel[64];scenarioDeviceName(kScenarios[selected],sel,sizeof sel);assert(toupper(sel[0])=='B');}
  tap(60,272);assert(screen==Screen::SuiteConfirm);            // RUN ALL still works
  screen=Screen::Home;redraw=true;ticks(2);
  cyd32UiOfferResume(-1,0,369);assert(screen==Screen::ResumePrompt);
  redraw=true;MockDisplay::printedText.clear();ticks(2);
  {std::string t=drawn();assert(has(t,"STOPPED AT 1 OF 369"));assert(has(t,"NO RF UNTIL YOU TAP RESUME"));}
  assert(tap(200,300)==Cyd32UiAction::Resume);
  screen=Screen::ResumePrompt;assert(tap(120,300,"BLE-DRONE",false)==Cyd32UiAction::Stop); // STOP while busy
  screen=Screen::ResumePrompt;assert(tap(200,300,"BLE-DRONE",false)==Cyd32UiAction::None);
  cyd32UiClearResumeOffer();
  screen=Screen::Help;redraw=true;MockDisplay::printedText.clear();ticks(2);
  {std::string t=drawn();assert(has(t,"SHOW THE TOUR >"));}
  tap(60,272);assert(screen==Screen::Tour);
  printf("PORTRAIT_OK\n");
  return 0;
}
"""


class CydV13UxTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("g++") or shutil.which("clang++"), "C++ compiler needed")
    def test_v13_ux_on_real_ui(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        with tempfile.TemporaryDirectory() as tmp:
            folder = pathlib.Path(tmp)
            (folder / "ux.cpp").write_text(CODE)
            built = subprocess.run(
                [cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1", "-I", str(MOCK),
                 "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                 str(folder / "ux.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                 str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "ux")],
                capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            for mode, markers in (("", ("LIBRARY_AZ_OK", "JUMP_OK", "RESUME_OK", "DIMMING_OK",
                                        "TOUCH_OK", "TOUR_REPLAY_OK", "STREAM_OK", "PORTRAIT_OK")),
                                  ("fresh", ("TOUR_FIRST_RUN_OK",)),
                                  ("upgrade", ("TOUR_UPGRADE_SKIPPED_OK",))):
                with self.subTest(mode=mode or "main"):
                    run = subprocess.run([str(folder / "ux")] + ([mode] if mode else []),
                                         capture_output=True, text=True)
                    self.assertEqual(run.returncode, 0, run.stdout[-1500:] + run.stderr[-3000:])
                    for marker in markers:
                        self.assertIn(marker, run.stdout)


class ResumeRecordTests(unittest.TestCase):
    @unittest.skipUnless(shutil.which("g++") or shutil.which("clang++"), "C++ compiler needed")
    def test_record_is_only_usable_by_the_same_catalog(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        code = r"""
#include "sqe_suite_resume.h"
#include <assert.h>
#include <stdio.h>
using namespace SqeResume;
int main(){
  Record r=make(3,120,14,108,369,0xABCD1234u);
  assert(usable(r,369,0xABCD1234u,14,108));
  assert(remaining(r)==94);
  assert(!usable(r,370,0xABCD1234u,14,108));   // different catalog size
  assert(!usable(r,369,0x11111111u,14,108));   // same size, different IDs/order
  assert(!usable(r,369,0xABCD1234u,14,107));   // family changed size
  Record all=make(-1,0,0,369,369,7);assert(usable(all,369,7,14,369));
  Record done=make(-1,368,369,369,369,7);assert(!usable(done,369,7,14,369));
  Record bad=r;bad.magic=0;assert(!usable(bad,369,0xABCD1234u,14,108));
  Record cat=make(20,1,0,5,369,7);assert(!usable(cat,369,7,14,5));
  printf("RECORD_OK\n");
}
"""
        with tempfile.TemporaryDirectory() as tmp:
            folder = pathlib.Path(tmp)
            (folder / "r.cpp").write_text(code)
            subprocess.run([cc, "-std=c++17", "-I", str(ROOT / "include"), str(folder / "r.cpp"),
                            "-o", str(folder / "r")], check=True, capture_output=True, text=True)
            run = subprocess.run([str(folder / "r")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn("RECORD_OK", run.stdout)

    def test_main_saves_before_each_case_and_clears_on_every_powered_end(self):
        main = (ROOT / "src/main.cpp").read_text(encoding="utf-8")
        # Saved before the radio starts, so RESUME re-sends the cut-off case.
        save = main.index("saveResume(g_suiteNext, g_suiteDone);")
        self.assertLess(save, main.index("if (!startScenario(&kScenarios[g_suiteNext++],selectedDurationMs()))"))
        # Every in-power end of a suite goes through dropSuite() -> clearResume().
        # (the declaration plus the single assignment inside dropSuite)
        self.assertEqual(main.count("g_suite = false;") + main.count("g_suite=false;"), 2)
        self.assertIn("static void dropSuite() {\n  if (!g_suite) return;\n  g_suite = false;\n  stxSessionEnd();  // no-op unless verdict reporting was on for this run\n  clearResume();", main)
        # Boot only reports it; RF needs RESUME (serial) or the RESUME button.
        self.assertIn('Serial.printf("SUITE,RESUMABLE,%s,%u,%u\\n"', main)
        self.assertIn('cmd.equalsIgnoreCase("RESUME")', main)
        self.assertIn('cmd.equalsIgnoreCase("RESUME DISCARD")', main)
        self.assertIn("case Cyd32UiAction::Resume:", main)
        self.assertIn('Serial.println("UI,RESUME_IGNORED_WHILE_BUSY");', main)
        self.assertEqual(main.count("loadResumeOffer();"), 3)  # C5, CYD, S3


if __name__ == "__main__":
    unittest.main()
