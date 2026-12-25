"""CYD SquashMesh screen: presence toggle + pushed peer list, on the real UI."""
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
int main(){
  cyd32UiBegin();ticks(4);

  // Off by default; nickname starts at SQUACHY; screen invites turning it on.
  assert(!cyd32UiMeshEnabled());
  assert(cyd32UiMeshNick()==0);
  show(Screen::MeshScreen);
  { std::string t=drawn();assert(has(t,"SQUASHMESH"));assert(has(t,"NICKNAME: SQUACHY"));
    assert(has(t,"PRESENCE: OFF"));assert(has(t,"TURN ON")); }

  // Tap the nickname row (y50) -> cycles to BIGSY.
  assert(tap(150,66)==Cyd32UiAction::None);
  assert(cyd32UiMeshNick()==1);
  show(Screen::MeshScreen);
  { std::string t=drawn();assert(has(t,"NICKNAME: BIGSY")); }

  // Tap the presence row (y84) -> ON, readable by main.
  assert(tap(150,100)==Cyd32UiAction::None);
  assert(cyd32UiMeshEnabled());
  show(Screen::MeshScreen);
  { std::string t=drawn();assert(has(t,"PRESENCE: ON"));assert(has(t,"NO PEERS YET")); }

  // main pushes discovered peers; nick renders as the handle, outfit in the sub.
  Cyd32MeshPeer peers[2];
  peers[0].outfit=18;peers[0].shade=2;peers[0].nick=3;peers[0].rssi=-42;  // STOMPER / OVER 9000
  peers[1].outfit=3; peers[1].shade=0;peers[1].nick=8;peers[1].rssi=-77;  // YETI / TANOOKI
  cyd32UiSetMeshPeers(peers,2);
  show(Screen::MeshScreen);
  { std::string t=drawn();assert(has(t,"STOMPER"));assert(has(t,"OVER 9000"));assert(has(t,"-42dBm"));
    assert(has(t,"YETI"));assert(has(t,"TANOOKI"));assert(has(t,"-77dBm")); }

  // Setters mirror main->UI and back.
  cyd32UiSetMeshNick(5);assert(cyd32UiMeshNick()==5);
  cyd32UiSetMeshEnabled(false);assert(!cyd32UiMeshEnabled());

  printf("MESH_UI_OK\n");
  return 0;
}
"""


class MeshUiTests(unittest.TestCase):
    def test_mesh_screen_on_real_ui(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "m.cpp").write_text(CODE, encoding="utf-8")
            built = subprocess.run(
                [cc, "-std=c++17", "-O1", "-w", "-DSQE_CYD32=1", "-DSQUACH_MESH=1",
                 "-I", str(MOCK), "-I", str(ROOT / "include"), "-I", str(ROOT / "src"),
                 str(folder / "m.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
                 str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "m")],
                capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            run = subprocess.run([str(folder / "m")], capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stdout[-1500:] + run.stderr[-3000:])
        self.assertIn("MESH_UI_OK", run.stdout)


if __name__ == "__main__":
    unittest.main()
