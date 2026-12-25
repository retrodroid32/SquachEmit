"""SquachMesh (SQM1) appearance codec, copied verbatim from SquachWatch.

Pins the wire format with fixed vectors (so SquachEmit's copy stays
byte-identical to the watch's) and covers the refusal paths. The codec only
compiles under -DSQUACH_MESH, matching the watch's "shipping builds are
untouched by this feature" guard.
"""
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r'''
#include "squachmesh.h"
#include <cassert>
#include <cstdio>
#include <cstring>
#include <cstdlib>
using namespace SquachMesh;

static bool hexeq(const uint8_t* b, size_t n, const char* hex) {
  if (strlen(hex) != n * 2) return false;
  for (size_t i = 0; i < n; ++i) { char t[3]={hex[i*2],hex[i*2+1],0}; if ((uint8_t)strtol(t,nullptr,16)!=b[i]) return false; }
  return true;
}

int main() {
  uint8_t b[LEN_MAX]; Peer p; Peer q;

  // Fixed vectors — must match the watch's codec byte-for-byte.
  { Peer e{}; e.nick=3; e.outfit=7; e.shade=2;
    size_t n=encode(e,b); assert(n==LEN_INDEXED);
    assert(hexeq(b,n,"53514D3101803700")); }
  { Peer e{}; e.nick=9; e.outfit=14; e.shade=3; e.custom=true; snprintf(e.name,sizeof e.name,"STOMPY");
    size_t n=encode(e,b); assert(n==LEN_NAMED);
    assert(hexeq(b,n,"53514D3101E09E0053544F4D5059000000000000")); }
  { Peer e{}; e.nick=1; e.outfit=16; e.shade=1; e.aura=true;   // OVER 9000 + aura via spare bits
    size_t n=encode(e,b); assert(n==LEN_INDEXED);
    assert(hexeq(b,n,"53514D3101581000"));
    assert(decode(b,n,p) && p.outfit==16 && p.aura && !p.custom); }
  { Peer e{}; e.nick=3; e.outfit=7; e.shade=2; e.phone=true;
    e.id[0]=0xDE; e.id[1]=0xAD; e.id[2]=0xBE; e.id[3]=0xEF;
    size_t n=encode(e,b); assert(n==LEN_INDEXED_PHONE);
    assert(hexeq(b,n,"53514D3101803701DEADBEEF"));
    uint8_t pm[6]; phoneMac(e.id,pm); assert(hexeq(pm,6,"0250DEADBEEF")); }

  // Round-trip of the indexed + named fields.
  { Peer e{}; e.nick=9; e.outfit=14; e.shade=3; e.custom=true; snprintf(e.name,sizeof e.name,"STOMPY");
    size_t n=encode(e,b); assert(decode(b,n,q));
    assert(q.nick==9 && q.outfit==14 && q.shade==3 && q.custom && !strcmp(q.name,"STOMPY")); }
  // Full-width (12-char) name has no terminator on the wire but comes back whole.
  { Peer e{}; e.custom=true; snprintf(e.name,sizeof e.name,"ABCDEFGHIJKL");
    size_t n=encode(e,b); assert(n==LEN_NAMED); assert(decode(b,n,q) && strlen(q.name)==NAME_LEN); }
  // An empty custom name encodes as indexed, decodes as not-custom.
  { Peer e{}; e.custom=true; e.name[0]='\0';
    size_t n=encode(e,b); assert(n==LEN_INDEXED); assert(decode(b,n,q) && !q.custom); }

  // Refusals.
  { Peer e{}; e.nick=3; e.outfit=7; e.shade=2; size_t n=encode(e,b);
    uint8_t c[LEN_MAX]; memcpy(c,b,n);
    c[0]='X'; assert(!decode(c,n,q));                 // bad magic
    memcpy(c,b,n); c[4]=2; assert(!decode(c,n,q));    // unknown version
    memcpy(c,b,n); c[7]=0x80; assert(!decode(c,n,q)); // reserved flags bit
    assert(!decode(b,n-1,q));                         // one byte short
    assert(!decode(b,n+1,q));                         // one byte long
    assert(!decode(nullptr,n,q));                     // null buffer
    // the SQM1 codec must reject the STX test magic SQT1 and vice versa
    memcpy(c,b,n); c[2]='T'; assert(!decode(c,n,q)); }
  // Phone flag without its 4 identity bytes is refused.
  { Peer e{}; e.nick=3; e.outfit=7; e.shade=2; size_t n=encode(e,b);
    b[7]=FLAG_PHONE; assert(!decode(b,n,q)); }        // still 8 bytes -> wrong length

  std::printf("SQUASHMESH_OK\n");
  return 0;
}
'''


class SquashMeshTests(unittest.TestCase):
    def test_codec_parity_and_refusals(self):
        with tempfile.TemporaryDirectory() as temp:
            src = pathlib.Path(temp) / "sm.cpp"
            out = pathlib.Path(temp) / "sm"
            src.write_text(CPP)
            subprocess.run(
                ["g++", "-std=c++17", "-DSQUACH_MESH=1", "-Wall", "-Wextra",
                 "-I", str(ROOT / "include"), str(src), str(ROOT / "src/squachmesh.cpp"),
                 "-o", str(out)],
                check=True, capture_output=True, text=True)
            r = subprocess.run([str(out)], check=True, capture_output=True, text=True)
            self.assertIn("SQUASHMESH_OK", r.stdout)

    def test_copy_is_byte_identical_to_watch_when_available(self):
        # When the SquachWatch reference checkout is present, our copy must
        # match it exactly — this is a verbatim copy, not a fork.
        watch = pathlib.Path("/home/claude/skizzophrenic/squachwatch-cyd")
        for rel in ("include/squachmesh.h", "src/squachmesh.cpp"):
            ref = watch / rel
            if not ref.exists():
                self.skipTest("watch reference checkout not present")
            self.assertEqual((ROOT / rel).read_bytes(), ref.read_bytes(),
                             f"{rel} drifted from the watch copy")


if __name__ == "__main__":
    unittest.main()
