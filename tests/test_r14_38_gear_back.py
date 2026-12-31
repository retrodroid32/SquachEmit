"""R14.38 real touch navigation regression for gear menu and nested shortcuts."""
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT=pathlib.Path(__file__).resolve().parents[1]
MOCK=ROOT/"tools/readme_capture/include"


class SettingsNavigationTests(unittest.TestCase):
    def test_gear_menu_back_in_both_orientations(self):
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
  touch(268,226);   // main menu page 2, items 5-8
  touch(150,92);    // SETTINGS (main menu item 6)
}
int main(){
  cyd32UiBegin();idle();
  // The operational screens now live under the LIBRARY submenu; opening one
  // and backing out returns to LIBRARY, and LIBRARY backs to the Main Menu.
  touch(20,8);mark("menu");                 // MENU
  touch(240,70);mark("library");            // Main Menu LIBRARY tile (top-right) -> LIBMENU
  touch(150,65);mark("lib_testlib");        // LIBRARY row 0 -> CATEGORIES
  touch(50,226);mark("back_testlib");       // -> LIBMENU
  touch(150,104);mark("lib_quick");         // LIBRARY row 1 -> QUICKFILTER
  touch(50,226);mark("back_quick");         // -> LIBMENU
  touch(150,143);mark("lib_favorites");     // LIBRARY row 2 -> FAVORITES
  touch(50,226);mark("back_favorites");     // -> LIBMENU
  touch(150,182);mark("lib_history");       // LIBRARY row 3 -> HISTORY
  touch(50,226);mark("back_history");       // -> LIBMENU
  touch(50,226);mark("lib_back_menu");      // LIBMENU BACK -> MENU
  // Nested shortcut: TEST LIBRARY -> SIGNALS list and back to TEST LIBRARY.
  touch(240,70);touch(150,65);mark("to_categories"); // LIBRARY tile -> CATEGORIES
  touch(150,60);mark("nested_signals");     // category row -> SIGNALS (Library)
  touch(50,226);mark("back_signals");       // -> CATEGORIES
  // Portrait: same LIBRARY submenu flow.
  touch(290,8);touch(20,8);mark("p_menu");  // rotate + open menu
  touch(150,130);mark("p_library");         // Main Menu row 1 -> LIBMENU
  touch(150,85);mark("p_testlib");          // LIBRARY row 0 -> CATEGORIES
  touch(40,300);mark("p_back_testlib");     // -> LIBMENU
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
            more=int(device.group(1).split()[-1]) if device else None
            states[name]=state.group(1)
        wanted={
          "menu": "MENU",
          "library": "LIBMENU",
          "lib_testlib": "CATEGORIES",
          "back_testlib": "LIBMENU",
          "lib_quick": "QUICKFILTER",
          "back_quick": "LIBMENU",
          "lib_favorites": "FAVORITES",
          "back_favorites": "LIBMENU",
          "lib_history": "HISTORY",
          "back_history": "LIBMENU",
          "lib_back_menu": "MENU",
          "to_categories": "CATEGORIES",
          "nested_signals": "LIBRARY",
          "back_signals": "CATEGORIES",
          "p_menu": "MENU",
          "p_library": "LIBMENU",
          "p_testlib": "CATEGORIES",
          "p_back_testlib": "LIBMENU",
        }
        self.assertEqual(states,wanted)


if __name__=="__main__":
    unittest.main()
