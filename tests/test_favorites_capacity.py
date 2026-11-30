"""Favorites must cover every catalog case, not a fixed 256-slot bitmap.

Runs the real CYD3.2 UI against the host TFT/Preferences mock, with
AddressSanitizer when the compiler supports it. Covers:
  * no out-of-bounds read at boot or after TX history is recorded,
  * legacy 32-byte (256-slot) NVS blobs migrate unchanged,
  * a favorite above index 255 loads, is selectable and can be removed.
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
#include "Arduino.h"
#include "TFT_eSPI.h"
#include "Preferences.h"
#include "cyd32_ui.h"
#include "scenarios.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
static void idle(){mock_time_ms+=80;cyd32UiTick(nullptr,0,false);}
static void touch(unsigned x,unsigned y){
  mock_time_ms+=300;
  MockDisplay::touch=true;MockDisplay::x=x;MockDisplay::y=y;
  cyd32UiTick(nullptr,0,false);
  mock_time_ms+=75;MockDisplay::touch=false;idle();
}
int main(int argc,char** argv){
  assert(argc==2);
  const size_t high=(size_t)atoi(argv[1]);
  assert(high>=256 && high<kScenarioCount);
  // Phase 1: legacy 32-byte blob, case 3 starred.
  memset(mock_fav,0,sizeof(mock_fav));mock_fav[0]=1u<<3;mock_fav_len=32;
  cyd32UiBegin();idle();
  assert(cyd32UiFavoriteCount()==1);
  assert(cyd32UiFavoriteAt(0)==&kScenarios[3]);
  // TX history sits next to the bitmap: it must never read as favorites.
  for(int i=0;i<8;++i)cyd32UiRecordResult(kScenarios[i].id,"ok",1000+i);
  assert(cyd32UiFavoriteCount()==1);
  printf("LEGACY_OK\n");

  // Phase 2: current-size blob with only a case above 255 starred.
  memset(mock_fav,0,sizeof(mock_fav));
  mock_fav[high/8]=(uint8_t)(1u<<(high%8));mock_fav_len=128;
  cyd32UiBegin();idle();
  assert(cyd32UiFavoriteCount()==1);
  assert(cyd32UiFavoriteAt(0)==&kScenarios[high]);
  printf("HIGH_LOADED_OK\n");

  // Select it from Favorites, then un-star it from Details.
  touch(260,205);              // Home -> Details
  touch(260,30);               // Details -> Favorites
  touch(100,60);               // first favorite row -> Home, selected=high
  assert(cyd32UiSelection()==&kScenarios[high]);
  touch(260,205);              // Home -> Details
  touch(100,198);              // toggle favorite (remove)
  assert(cyd32UiFavoriteCount()==0);
  assert(mock_fav_len==128);
  for(size_t i=0;i<sizeof(mock_fav);++i)assert(mock_fav[i]==0);
  printf("HIGH_TOGGLE_OK\n");
  return 0;
}
"""


def _compile(cc, src, out, sanitize):
    flags = ["-fsanitize=address", "-fno-omit-frame-pointer"] if sanitize else []
    return subprocess.run(
        [cc, "-std=c++17", "-O1", "-g", "-w", "-DSQE_CYD32=1", *flags,
         "-I", str(MOCK), "-I", str(ROOT / "include"), str(src),
         str(ROOT / "src/cyd32_ui.cpp"), str(ROOT / "src/cyd32_squachy_port.cpp"),
         str(ROOT / "src/scenarios.cpp"), "-o", str(out)],
        capture_output=True, text=True)


class FavoritesCapacityTests(unittest.TestCase):
    def test_catalog_fits_favorites_capacity(self):
        catalog = json.loads((ROOT / "tests/cases.json").read_text(encoding="utf-8"))
        source = (ROOT / "src/cyd32_ui.cpp").read_text(encoding="utf-8")
        self.assertIn("constexpr size_t kFavoriteCapacity=1024;", source)
        self.assertLessEqual(len(catalog), 1024)
        # Every read must go through the bounds-checked isFavorite().
        self.assertNotIn("favBits[selected/8]>>", source, "unchecked favorite read")

    def test_favorites_above_255_are_safe_and_persist(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            src = folder / "fav.cpp"
            out = folder / "fav"
            src.write_text(CODE, encoding="utf-8")
            built = _compile(cc, src, out, sanitize=True)
            if built.returncode != 0:  # toolchain without ASan runtime
                built = _compile(cc, src, out, sanitize=False)
            self.assertEqual(built.returncode, 0, built.stderr[-3000:])
            result = subprocess.run([str(out), "300"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr[-4000:])
        for marker in ("LEGACY_OK", "HIGH_LOADED_OK", "HIGH_TOGGLE_OK"):
            self.assertIn(marker, result.stdout)


if __name__ == "__main__":
    unittest.main()
