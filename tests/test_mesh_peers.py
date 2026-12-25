"""SqeMesh: appearance mapping from emit's look, and the heard-peer table."""
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r'''
#include "sqe_mesh.h"
#include <cassert>
#include <cstdio>
using namespace SqeMesh;

int main() {
  // Appearance: outfit passes through 1:1, background folds into 4 shades.
  { SquachMesh::Peer p = appearanceFromLook(16, 0);
    assert(p.outfit==16 && p.shade==0 && p.nick==0 && !p.custom && !p.phone && !p.aura); }
  { SquachMesh::Peer p = appearanceFromLook(21, 7);
    assert(p.outfit==21 && p.shade==(7%SquachMesh::SHADE_N)); }
  // out-of-range outfit wraps rather than overflowing the 22-entry table
  { SquachMesh::Peer p = appearanceFromLook(99, 3);
    assert(p.outfit==(99%SquachMesh::OUTFIT_N) && p.shade==3); }

  Table<8> t;
  const uint8_t a1[6]={0xAA,0,0,0,0,1}, a2[6]={0xAA,0,0,0,0,2};
  SquachMesh::Peer p = appearanceFromLook(3,1);

  assert(t.count()==0);
  t.upsert(a1,p,-40,1000); assert(t.count()==1); assert(t.find(a1)>=0); assert(t.find(a2)<0);
  // same address refreshes in place, not a second row
  t.upsert(a1,p,-50,1200); assert(t.count()==1);
  assert(t.e[t.find(a1)].rssi==-50 && t.e[t.find(a1)].lastSeenMs==1200);
  t.upsert(a2,p,-60,1300); assert(t.count()==2);

  // expire at now=1700, ttl=450: a1 (seen 1200, age 500) drops, a2 (1300, age 400) stays
  size_t live = t.expire(1700,450);
  assert(live==1 && t.find(a1)<0 && t.find(a2)>=0);

  // fill to capacity, then a new addr evicts the stalest entry
  Table<2> s;
  const uint8_t b1[6]={1,0,0,0,0,1}, b2[6]={1,0,0,0,0,2}, b3[6]={1,0,0,0,0,3};
  s.upsert(b1,p,-40,100);
  s.upsert(b2,p,-40,200);
  assert(s.count()==2);
  s.upsert(b3,p,-40,300);          // full -> evict b1 (oldest)
  assert(s.count()==2 && s.find(b1)<0 && s.find(b2)>=0 && s.find(b3)>=0);

  std::printf("MESH_PEERS_OK\n");
  return 0;
}
'''


class MeshPeersTests(unittest.TestCase):
    def test_appearance_and_peer_table(self):
        with tempfile.TemporaryDirectory() as temp:
            src = pathlib.Path(temp) / "mp.cpp"
            out = pathlib.Path(temp) / "mp"
            src.write_text(CPP)
            subprocess.run(
                ["g++", "-std=c++17", "-DSQUACH_MESH=1", "-Wall", "-Wextra", "-Werror",
                 "-I", str(ROOT / "include"), str(src), "-o", str(out)],
                check=True, capture_output=True, text=True)
            r = subprocess.run([str(out)], check=True, capture_output=True, text=True)
            self.assertIn("MESH_PEERS_OK", r.stdout)


if __name__ == "__main__":
    unittest.main()
