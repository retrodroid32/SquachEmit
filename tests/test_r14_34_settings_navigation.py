"""R14.34 navigation: grouped Settings (landing + per-group screens).

Runs the real CYD3.2 renderer with the native TFT/XPT2046 mock. It checks
touch sequences and the serial state model, not only source-code snippets.

Settings is now a landing list of four groups (Appearance, Display & Power,
Testing, System); the System group hosts Identity / Screen & Touch / Battery
and a HELP footer. BACK from a group returns to the landing; BACK from the
landing exits to the Main Menu. A child view opened from System returns to the
System group (settingsGroup stays 4), and direct Help from the Main Menu still
returns to the Main Menu.
"""
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT=pathlib.Path(__file__).resolve().parents[1]
MOCK=ROOT/"tools/readme_capture/include"


class SettingsNavigationTests(unittest.TestCase):
    def test_grouped_settings_back_routes(self):
        cc=shutil.which("g++") or shutil.which("clang++")
        if not cc:self.skipTest("Host C++ compiler not installed")
        code=r"""
#include "Arduino.h"
#include "TFT_eSPI.h"
#include "cyd32_ui.h"
#include <assert.h>
#include <stdio.h>
static void idle(){
  mock_time_ms+=80;
  assert(cyd32UiTick(nullptr,0,false)==Cyd32UiAction::None);
}
static void touch(unsigned x,unsigned y){
  mock_time_ms+=300;
  MockDisplay::touch=true;MockDisplay::x=x;MockDisplay::y=y;
  assert(cyd32UiTick(nullptr,0,false)==Cyd32UiAction::None);
  mock_time_ms+=75;MockDisplay::touch=false;idle();
}
static void mark(const char* name){
  fprintf(stderr,"CHECKPOINT %s\n",name);
  cyd32UiStreamState(nullptr,0,false,true);
}
static void openSettings(){
  touch(20,8);       // open Main Menu from header
  touch(268,226);    // Main Menu page 2 (items 5-8)
  touch(150,92);     // SETTINGS (item 6, row 1 of page 2)
}
int main(){
  cyd32UiBegin();idle();
  openSettings();mark("landing");

  // Each group opens from the landing and BACK returns to the landing.
  touch(150,65);mark("appearance");     // row 0
  touch(50,226);mark("back_appearance");
  touch(150,104);mark("displaypower");  // row 1
  touch(50,226);mark("back_displaypower");
  touch(150,143);mark("testing");       // row 2
  touch(50,226);mark("back_testing");
  touch(150,182);mark("system");        // row 3

  // System children return to the System group (settingsGroup stays 4).
  touch(150,65);mark("identity");       // System row 0
  touch(50,226);mark("back_identity");
  touch(150,143);mark("battery");       // System row 2
  touch(50,226);mark("back_battery");
  touch(268,226);mark("help");          // System footer HELP
  touch(50,226);mark("back_help");

  // BACK from System -> landing, BACK from landing -> Main Menu.
  touch(50,226);mark("back_to_landing");
  touch(50,226);mark("main_menu");

  // Direct Help from the Main Menu returns to the Main Menu, not Settings.
  touch(268,226);                       // page 2
  touch(268,226);                       // page 3 (items 9-12)
  touch(150,87);mark("direct_help");    // HELP (item 10, row 1)
  touch(50,226);mark("back_direct_help");
  return 0;
}
"""
        with tempfile.TemporaryDirectory() as td:
            folder=pathlib.Path(td)
            src=folder/"nav.cpp";bin=folder/"nav"
            src.write_text(code,encoding="utf-8")
            subprocess.run([cc,"-std=c++17","-O2","-DSQE_CYD32=1",
                            "-I",str(MOCK),"-I",str(ROOT/"include"),
                            str(src),str(ROOT/"src"/"cyd32_ui.cpp"),
                            str(ROOT/"src"/"cyd32_squachy_port.cpp"),
                            str(ROOT/"src"/"scenarios.cpp"),"-o",str(bin)],
                           capture_output=True,text=True,check=True)
            result=subprocess.run([str(bin)],capture_output=True,text=True,check=True)
        chunks=re.split(r"^CHECKPOINT ([^\n]+)\n",result.stderr,flags=re.M)
        states={}
        for i in range(1,len(chunks),2):
            name=chunks[i]
            payload=chunks[i+1]
            state=re.search(r"^UI STATE 1 (\w+) ",payload,re.M)
            self.assertIsNotNone(state,(name,payload[:400]))
            device=re.search(r"^UI DEVICE 1 ([^\n]+)",payload,re.M)
            group=int(device.group(1).split()[-1]) if device else None
            states[name]=(state.group(1),group)
        wanted={
            "landing":("SETTINGS",0),
            "appearance":("SETTINGS",1),
            "back_appearance":("SETTINGS",0),
            "displaypower":("SETTINGS",2),
            "back_displaypower":("SETTINGS",0),
            "testing":("SETTINGS",3),
            "back_testing":("SETTINGS",0),
            "system":("SETTINGS",4),
            "identity":("IDENTITY",None),
            "back_identity":("SETTINGS",4),
            "battery":("BATCAL",None),
            "back_battery":("SETTINGS",4),
            "help":("HELP",4),
            "back_help":("SETTINGS",4),
            "back_to_landing":("SETTINGS",0),
            "main_menu":("MENU",None),
            "direct_help":("HELP",0),  # direct from Main Menu, not via System group
            "back_direct_help":("MENU",None),
        }
        self.assertEqual(states,wanted)

    def test_settings_source_shape(self):
        src=(ROOT/"src"/"cyd32_ui.cpp").read_text(encoding="utf-8")
        self.assertIn("void backFromSettingsSubmenu()",src)
        self.assertIn("else settingsGroup=SG_LANDING;",src)
        self.assertIn("screen=Screen::MainMenu;settingsSubmenuFlow=false;",src)
        self.assertIn("settingsSubmenuFlow=false;",src)
        self.assertEqual(src.count("if(x<108)backFromSettingsSubmenu();"),4) # + SCREEN & TOUCH
        self.assertIn("void openSettingsSubmenu(Screen destination)",src)
        self.assertIn("openSettingsSubmenu(Screen::BatteryCalibration)",src)
        self.assertIn("openSettingsSubmenu(Screen::Identity)",src)
        self.assertIn("openSettingsSubmenu(Screen::Help)",src)
        self.assertIn("if(screen==Screen::BatteryCalibration||settingsSubmenuFlow)",src)
        self.assertIn("if(x<108){backFromSettingsSubmenu();}",src)
        self.assertIn("if(x<80){backFromSettingsSubmenu();}",src)
        self.assertIn("return touchIdentity(50,218);",src)
        self.assertIn("return touchHelp(50,218);",src)
        self.assertIn("return touchRecovery(50,218);",src)


if __name__=="__main__":
    unittest.main()
