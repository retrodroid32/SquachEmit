"""STX (SquachMesh Test Extension) codec matches the protocol spec vectors.

Spec: claude/SquachMesh-Test-Protocol.md. The spec's test vectors are the
declared source of truth for the wire format, so this pins them byte-for-byte,
plus the label-code mapping, verdict logic, and cross-magic/version rejection.
"""
import json
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r'''
#include "sqe_stx.h"
#include <cassert>
#include <cstdio>
#include <cstring>
using namespace SqeStx;

static bool eq(const uint8_t* a, const uint8_t* b, size_t n){ return memcmp(a,b,n)==0; }

int main() {
  // --- Spec vector 1: EMIT_ANNOUNCE ---
  // session 0x2A1B, catalog_hash 0x89ABCDEF, case 7, CASE_ACTIVE, expected FLOCK
  const uint8_t want_a[18]={0x53,0x51,0x54,0x31,0x01,0x01, 0x1B,0x2A,
    0xEF,0xCD,0xAB,0x89, 0x07,0x00, 0x01, 0x01, 0x00,0x00};
  uint8_t a[18]={0};
  size_t na=encodeAnnounce(a,0x2A1B,0x89ABCDEF,7,PHASE_CASE,L_FLOCK);
  assert(na==18); assert(eq(a,want_a,18));

  Announce ann;
  assert(decodeAnnounce(want_a,sizeof want_a,&ann));
  assert(ann.session==0x2A1B); assert(ann.catalogHash==0x89ABCDEFu);
  assert(ann.caseIndex==7); assert(ann.phase==PHASE_CASE);
  assert(ann.expectedLabel==L_FLOCK);

  // --- Spec vector 2: WATCH_VERDICT ---
  // session 0x2A1B, case 7, observed FLOCK, rssi -47 (0xD1), flags final
  const uint8_t want_v[14]={0x53,0x51,0x54,0x31,0x01,0x02, 0x1B,0x2A,
    0x07,0x00, 0x01, 0xD1, 0x01, 0x00};
  uint8_t v[14]={0};
  size_t nv=encodeVerdict(v,0x2A1B,7,L_FLOCK,-47,FLAG_FINAL);
  assert(nv==14); assert(eq(v,want_v,14));

  Verdict ver;
  assert(decodeVerdict(want_v,sizeof want_v,&ver));
  assert(ver.session==0x2A1B); assert(ver.caseIndex==7);
  assert(ver.observedLabel==L_FLOCK); assert(ver.rssi==-47);
  assert(ver.flags & FLAG_FINAL);

  // Spec result: expected FLOCK == observed FLOCK => PASS.
  assert(pass(ann.expectedLabel, ver.observedLabel));

  // --- Verdict logic ---
  assert(pass(L_NONE,L_NONE));         // negative control stayed silent
  assert(!pass(L_CAMERA,L_NONE));      // missed detection
  assert(!pass(L_NONE,L_HACKER));      // false positive
  assert(!pass(L_DRONE,L_CAMERA));     // wrong class

  // --- Label mapping round-trips ---
  assert(labelCode("FLOCK")==1);
  assert(labelCode("DEAUTH")==18);
  assert(labelCode("NONE")==0);
  assert(labelCode("not-a-label")==L_UNKNOWN);
  assert(labelCode(nullptr)==L_UNKNOWN);
  assert(!strcmp(labelName(1),"FLOCK"));
  assert(!strcmp(labelName(255),"UNKNOWN"));
  assert(!strcmp(labelName(200),"UNKNOWN"));

  // --- Cross-magic / version / kind / length rejection ---
  uint8_t sqm1[18]; memcpy(sqm1,want_a,18); sqm1[0]='S';sqm1[1]='Q';sqm1[2]='M';sqm1[3]='1';
  assert(!decodeAnnounce(sqm1,18,&ann));           // SquachMesh appearance magic
  uint8_t badver[18]; memcpy(badver,want_a,18); badver[4]=2;
  assert(!decodeAnnounce(badver,18,&ann));         // unknown version
  assert(!decodeVerdict(want_a,18,&ver));          // ANNOUNCE is not a VERDICT
  assert(!decodeAnnounce(want_v,14,&ann));         // VERDICT is not an ANNOUNCE
  assert(!decodeAnnounce(want_a,10,&ann));         // truncated
  uint8_t kind=0;
  assert(header(want_v,14,&kind) && kind==KIND_VERDICT);
  assert(!header(sqm1,18,&kind));

  std::printf("STX_OK\n");
  return 0;
}
'''


class StxCodecTests(unittest.TestCase):
    def test_codec_matches_spec_vectors(self):
        with tempfile.TemporaryDirectory() as temp:
            src = pathlib.Path(temp) / "stx.cpp"
            out = pathlib.Path(temp) / "stx"
            src.write_text(CPP)
            subprocess.run(
                ["g++", "-std=c++11", "-Wall", "-Wextra", "-Werror",
                 "-I", str(ROOT / "include"), str(src), "-o", str(out)],
                check=True, capture_output=True, text=True)
            r = subprocess.run([str(out)], check=True, capture_output=True, text=True)
            self.assertIn("STX_OK", r.stdout)

    def test_every_catalog_label_has_a_code(self):
        # No catalog `expected` should fall through to UNKNOWN(255): the STX
        # label table must cover every classification the catalog produces.
        cases = json.loads((ROOT / "tests/cases.json").read_text())
        labels = sorted({c["expected"] for c in cases})
        known = {"NONE", "FLOCK", "AXON", "DRONE", "CAMERA", "LISTENER", "RING",
                 "META", "SKIMMER", "HACKER", "ALPR", "RAVEN", "TILE",
                 "GOOGLE_TAG", "SAMSUNG_TAG", "AIRTAG", "IBEACON", "EVILTWIN",
                 "DEAUTH"}
        missing = [l for l in labels if l not in known]
        self.assertEqual(missing, [], f"catalog labels with no STX code: {missing}")


if __name__ == "__main__":
    unittest.main()
