"""Desktop native renderer must categorise cases exactly like the firmware.

The CYD streams the DeviceCategory enum *index* in `UI STATE`; the Windows
Workbench draws category names and case lists from that index. This test
compiles the real firmware `deviceCategory()` and compares every catalog
case, the category names and their order with desktop/public/native-emitter.js.
"""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r"""
#include "scenarios.h"
#include "scenario_library.h"
#include <stdio.h>
int main(){
  for(size_t c=0;c<kDeviceCategoryCount;++c)
    printf("NAME\t%s\n",deviceCategoryName(static_cast<DeviceCategory>(c)));
  for(size_t i=0;i<kScenarioCount;++i)
    printf("CASE\t%s\t%u\n",kScenarios[i].id,(unsigned)deviceCategory(kScenarios[i]));
}
"""

class DesktopCategoryParityTests(unittest.TestCase):
    def test_every_case_matches_firmware_category(self):
        cc = shutil.which("g++") or shutil.which("clang++")
        node = shutil.which("node")
        if not cc or not node:
            self.skipTest("g++ and node are required")
        with tempfile.TemporaryDirectory() as td:
            folder = pathlib.Path(td)
            (folder / "cat.cpp").write_text(CPP, encoding="utf-8")
            subprocess.run([cc, "-std=c++17", "-I", str(ROOT / "include"),
                            str(folder / "cat.cpp"), str(ROOT / "src/scenarios.cpp"),
                            "-o", str(folder / "cat")], check=True,
                           capture_output=True, text=True)
            out = subprocess.run([str(folder / "cat")], check=True,
                                 capture_output=True, text=True).stdout
        names = [l.split("\t")[1] for l in out.splitlines() if l.startswith("NAME\t")]
        firmware = {l.split("\t")[1]: int(l.split("\t")[2])
                    for l in out.splitlines() if l.startswith("CASE\t")}

        script = (
            "const n=require(process.argv[1]);"
            "const cases=require(process.argv[2]);"
            "process.stdout.write(JSON.stringify({names:n.CATEGORIES,"
            "cats:Object.fromEntries(cases.map(c=>[c.id,n.categoryFor(c)]))}));"
        )
        result = subprocess.run(
            [node, "-e", script, str(ROOT / "desktop/public/native-emitter.js"),
             str(ROOT / "tests/cases.json")],
            check=True, capture_output=True, text=True)
        desktop = json.loads(result.stdout)

        self.assertEqual(desktop["names"], names)
        self.assertEqual(set(desktop["cats"]), set(firmware))
        mismatched = {i: (firmware[i], desktop["cats"][i])
                      for i in firmware if firmware[i] != desktop["cats"][i]}
        self.assertEqual(mismatched, {})

        # The Workbench's batch "device family" scopes use their own copy.
        wb = subprocess.run(
            [node, "-e", script, str(ROOT / "workbench/core.js"), str(ROOT / "tests/cases.json")],
            check=True, capture_output=True, text=True)
        workbench = json.loads(wb.stdout)
        self.assertEqual(workbench["names"], names)
        self.assertEqual({i: c for i, c in workbench["cats"].items() if c != firmware[i]}, {})


if __name__ == "__main__":
    unittest.main()
