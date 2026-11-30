"""Serial UX: FIND <text>, RUN <number> and VERSION.

The matching and number parsing live in include/sqe_serial_util.h so they
compile on the host against the real catalog; main.cpp is checked for the
command wiring (it needs ESP32 radio headers and cannot build here).
"""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r"""
#include "sqe_serial_util.h"
#include "scenario_display.h"
#include "sqe_build_info.h"
#include <assert.h>
#include <string.h>
#include <stdio.h>
int main(){
  assert(sqeParseCaseNumber("1")==1 && sqeParseCaseNumber("369")==369);
  assert(sqeParseCaseNumber("0369")==369);
  assert(sqeParseCaseNumber("")==0 && sqeParseCaseNumber("12a")==0);
  assert(sqeParseCaseNumber("12345")==0 && sqeParseCaseNumber("-3")==0);
  assert(sqeScenarioByNumber(1)==&kScenarios[0]);
  assert(sqeScenarioByNumber((unsigned)kScenarioCount)==&kScenarios[kScenarioCount-1]);
  assert(!sqeScenarioByNumber(0) && !sqeScenarioByNumber((unsigned)kScenarioCount+1));
  assert(sqeContainsNoCase("V150-OUI-CAMERA-D03F27","camera"));
  assert(sqeContainsNoCase("Wyze camera D03F27","WYZE"));
  assert(!sqeContainsNoCase("BLE-DRONE",""));
  assert(!sqeContainsNoCase("BLE-DRONE","drones"));
  // "wyze" finds the Wyze cases by on-screen name, not only by ID.
  unsigned wyze=0;
  for(size_t i=0;i<kScenarioCount;++i){
    char name[64]={0};scenarioDeviceName(kScenarios[i],name,sizeof name);
    if(sqeContainsNoCase(kScenarios[i].id,"wyze")||sqeContainsNoCase(name,"wyze"))++wyze;
  }
  assert(wyze>0);
  char sha[9];sqeShortSha(sha);
  printf("OK %u %s %s\n",wyze,SQE_FIRMWARE_VERSION,sha);
  printf("HASH %08lX\n",(unsigned long)sqeCatalogHash());
  for(size_t i=0;i<kScenarioCount;++i)printf("ID %s\n",kScenarios[i].id);
  return 0;
}
"""


class SerialFindVersionTests(unittest.TestCase):
    def test_helpers_against_real_catalog(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        if not cc:
            self.skipTest("Host C++ compiler not installed")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "t.cpp").write_text(CPP, encoding="utf-8")
            for flags, sha in (([], "local"),
                               (["-DSQE_BUILD_SHA=7e17c8ad4f00aa11bb22cc33dd44ee55ff667788"], "7e17c8ad")):
                subprocess.run([cc, "-std=c++11", "-Wall", "-Wextra", "-Werror", *flags,
                                "-I", str(ROOT / "include"), str(folder / "t.cpp"),
                                str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "t")],
                               check=True, capture_output=True, text=True)
                out = subprocess.run([str(folder / "t")], capture_output=True, text=True)
                self.assertEqual(out.returncode, 0, out.stderr)
                self.assertIn("v1.3.0-dev " + sha, out.stdout)

    def test_catalog_hash_matches_workbench(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        node = shutil.which("node")
        if not cc or not node:
            self.skipTest("g++ and node required")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "t.cpp").write_text(CPP, encoding="utf-8")
            subprocess.run([cc, "-std=c++11", "-I", str(ROOT / "include"), str(folder / "t.cpp"),
                            str(ROOT / "src/scenarios.cpp"), "-o", str(folder / "t")],
                           check=True, capture_output=True, text=True)
            out = subprocess.run([str(folder / "t")], check=True, capture_output=True, text=True).stdout
        firmware = [l.split()[1] for l in out.splitlines() if l.startswith("HASH ")][0]
        # The Workbench hashes IDs in the order LIST sends them (firmware order).
        ids = [l.split()[1] for l in out.splitlines() if l.startswith("ID ")]
        js = subprocess.run([node, "-e",
            "const c=require(process.argv[1]);"
            "process.stdout.write(c.catalogHash(JSON.parse(process.argv[2]).map(id=>({id}))))",
            str(ROOT / "workbench/core.js"), json.dumps(ids)],
            check=True, capture_output=True, text=True).stdout
        self.assertEqual(len(ids), 369)
        self.assertEqual(firmware, js)

    def test_main_wires_commands(self):
        src = (ROOT / "src/main.cpp").read_text(encoding="utf-8")
        self.assertIn('cmd.equalsIgnoreCase("VERSION")', src)
        self.assertIn('cmd.startsWith("FIND ")', src)
        self.assertIn("sqeScenarioByNumber(sqeParseCaseNumber(id.c_str()))", src)
        self.assertIn('"VERSION,%s,%s,%s,%u\\n"', src)
        self.assertEqual(src.count("printVersion();"), 4)  # VERSION + 3 boot banners
        self.assertEqual(src.count("printBuild();"), 4)
        self.assertIn('Serial.printf("BUILD,SHA,%s\\n", strlen(sha) == 40 ? sha : "UNSTAMPED");', src)
        self.assertIn('Serial.printf("LIST_END,%u,%08lX\\n"', src)
        for line in ("RUN <n> [seconds]", "FIND <text>", "VERSION "):
            self.assertIn(line, src)

    def test_ci_stamps_commit_into_every_board(self):
        ci = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertEqual(ci.count('PLATFORMIO_BUILD_FLAGS="-DSQE_BUILD_SHA=${GITHUB_SHA}" pio run'), 2)
        self.assertIn("-DSQE_BUILD_SHA=${GITHUB_SHA} -I${GITHUB_WORKSPACE}/include", ci)


if __name__ == "__main__":
    unittest.main()
