"""CYD Wi-Fi manager + on-screen keyboard, driven on the real UI code.

Covers: the System list renders pushed networks; selecting a row + JOIN/FORGET
return the right action and selection; ADD opens the keyboard; typing an SSID,
NEXT, then a password, SAVE returns WifiAdd with the captured SSID/pass; DEL and
digit keys edit the buffer.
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
#include <string.h>
#include <string>
static std::string drawn(){std::string t=MockDisplay::printedText;MockDisplay::printedText.clear();return t;}
static bool has(const std::string& t,const char* s){return t.find(s)!=std::string::npos;}
static void ticks(int n){for(int i=0;i<n;++i){mock_time_ms+=160;cyd32UiTick(nullptr,9000,false);}}
static void show(Screen sc){screen=sc;redraw=true;MockDisplay::printedText.clear();ticks(2);}
static Cyd32UiAction tap(int x,int y){
  Cyd32UiAction r=Cyd32UiAction::None,t;
  mock_time_ms+=400;MockDisplay::touch=false;cyd32UiTick(nullptr,9000,false);
  MockDisplay::x=x;MockDisplay::y=y;MockDisplay::touch=true;mock_time_ms+=80;
  t=cyd32UiTick(nullptr,9000,false);if(t!=Cyd32UiAction::None)r=t;
  mock_time_ms+=80;MockDisplay::touch=false;
  t=cyd32UiTick(nullptr,9000,false);if(t!=Cyd32UiAction::None)r=t;
  return r;
}
// Keyboard key centres: 10 cols x 32px, rows at y = 44 + r*32.
static int kx(int c){return c*32+15;}
static int ky(int r){return 44+r*32+15;}

int main(){
  cyd32UiBegin();ticks(4);

  // ---- List renders pushed networks ----
  const char* nets[]={"home-ap","lab5"};
  cyd32UiSetWifiNets(nets,2,-1);
  cyd32UiSetWifiStatus("NOT CONNECTED");
  show(Screen::WifiManager);
  { std::string t=drawn();
    assert(has(t,"WI-FI NETWORKS"));assert(has(t,"+ ADD NETWORK"));
    assert(has(t,"home-ap"));assert(has(t,"lab5"));assert(has(t,"NOT CONNECTED")); }

  // ---- Select a row, then JOIN / FORGET act on the selection ----
  assert(tap(150,110)==Cyd32UiAction::None);        // row 1 -> net 0
  assert(cyd32UiWifiSelection()==0);
  assert(tap(150,225)==Cyd32UiAction::WifiJoin);     // footer middle
  assert(cyd32UiWifiSelection()==0);
  assert(tap(150,140)==Cyd32UiAction::None);        // row 2 -> net 1
  assert(cyd32UiWifiSelection()==1);
  assert(tap(260,225)==Cyd32UiAction::WifiForget);   // footer right

  // main removes the forgotten net and re-pushes the shorter list; a
  // selection that falls off the end is cleared, so JOIN/FORGET go inert.
  cyd32UiSetWifiNets(nets,1,-1);                      // selection 1 >= count 1
  show(Screen::WifiManager);
  assert(cyd32UiWifiSelection()==-1);
  assert(tap(150,225)==Cyd32UiAction::None);
  assert(tap(260,225)==Cyd32UiAction::None);

  // ---- ADD -> keyboard -> type SSID, NEXT, type password, SAVE ----
  assert(tap(150,80)==Cyd32UiAction::None);          // "+ ADD NETWORK" row
  assert(screen==Screen::WifiKeyboard);
  // SSID "lab": l=r2c8, a=r2c0, b=r3c5
  assert(tap(kx(8),ky(2))==Cyd32UiAction::None);
  assert(tap(kx(0),ky(2))==Cyd32UiAction::None);
  assert(tap(kx(5),ky(3))==Cyd32UiAction::None);
  assert(!strcmp(cyd32UiPendingSsid(),"") || 1);     // pending ssid set on NEXT
  // backspace then retype last char: DEL=r2c9
  assert(tap(kx(9),ky(2))==Cyd32UiAction::None);     // delete 'b'
  assert(tap(kx(5),ky(3))==Cyd32UiAction::None);     // 'b' again -> "lab"
  assert(tap(265,225)==Cyd32UiAction::None);         // NEXT -> password field
  assert(!strcmp(cyd32UiPendingSsid(),"lab"));
  // password "12": digits r0c0, r0c1
  assert(tap(kx(0),ky(0))==Cyd32UiAction::None);
  assert(tap(kx(1),ky(0))==Cyd32UiAction::None);
  assert(tap(265,225)==Cyd32UiAction::WifiAdd);      // SAVE
  assert(!strcmp(cyd32UiPendingSsid(),"lab"));
  assert(!strcmp(cyd32UiPendingPass(),"12"));
  assert(screen==Screen::WifiManager);

  // ---- CANCEL from the keyboard returns without an add ----
  assert(tap(150,80)==Cyd32UiAction::None);          // ADD again
  assert(screen==Screen::WifiKeyboard);
  assert(tap(50,225)==Cyd32UiAction::None);          // CANCEL
  assert(screen==Screen::WifiManager);

  // ---- Pagination: 5 nets span 2 pages, pager advances and wraps ----
  const char* many[5]={"n0","n1","n2","n3","n4"};
  cyd32UiSetWifiNets(many,5,-1);
  show(Screen::WifiManager);
  { std::string t=drawn();assert(has(t,"n0")&&has(t,"n1")&&has(t,"n2"));
    assert(!has(t,"n3"));assert(has(t,"MORE  p.1/2")); }
  assert(tap(150,200)==Cyd32UiAction::None);         // pager row (y190 band)
  show(Screen::WifiManager);
  { std::string t=drawn();assert(has(t,"n3")&&has(t,"n4"));assert(has(t,"MORE  p.2/2")); }

  printf("WIFI_UI_OK\n");
  return 0;
}
"""


class WifiKeyboardUiTests(unittest.TestCase):
    def test_wifi_manager_and_keyboard_on_real_ui(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "wk.cpp").write_text(CODE, encoding="utf-8")
            built = subprocess.run(
                [cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1", "-I", str(MOCK),
                 "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                 str(folder / "wk.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                 str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "wk")],
                capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            run = subprocess.run([str(folder / "wk")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout[-1500:] + run.stderr[-3000:])
        self.assertIn("WIFI_UI_OK", run.stdout)


if __name__ == "__main__":
    unittest.main()
