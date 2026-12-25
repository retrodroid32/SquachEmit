"""SqeWifiStore: add/dedupe/remove/find and bounds for saved Wi-Fi networks."""
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]

CPP = r'''
#include "sqe_wifi_store.h"
#include <cassert>
#include <cstdio>
#include <cstring>
using namespace SqeWifiStore;

int main() {
  Store s; memset(&s, 0, sizeof(s));

  // add + find
  assert(s.add("bench-ap", "hunter2")); assert(s.count == 1);
  assert(s.find("bench-ap") == 0);
  assert(s.find("missing") == -1);
  assert(!strcmp(s.nets[0].pass, "hunter2"));

  // dedupe by SSID updates the password, not the count
  assert(s.add("bench-ap", "newpass")); assert(s.count == 1);
  assert(!strcmp(s.nets[0].pass, "newpass"));

  // open network (empty pass) is allowed
  assert(s.add("guest", "")); assert(s.count == 2);
  assert(s.nets[1].pass[0] == '\0');

  // reject empty / oversized SSID and oversized pass
  assert(!s.add("", "x"));
  char big[64]; memset(big, 'a', sizeof(big)); big[63] = 0;      // 63 chars
  assert(!s.add(big, "x"));                                       // SSID > 32
  char longpass[80]; memset(longpass, 'b', sizeof(longpass)); longpass[79] = 0;
  assert(!s.add("okssid", longpass));                            // pass > 63
  assert(s.count == 2);

  // fill to capacity, then a new SSID is rejected but an existing one updates
  for (int i = 0; i < (int)kMaxNetworks; ++i) { char n[16]; snprintf(n, sizeof n, "net%d", i); s.add(n, "p"); }
  assert(s.count == kMaxNetworks);
  assert(!s.add("overflow", "p"));                 // full
  assert(s.add("net0", "updated"));                // existing still updates
  assert(s.count == kMaxNetworks);

  // remove by ssid and by index; order compacts
  const int before = s.count;
  assert(s.removeSsid("net0")); assert((int)s.count == before - 1);
  assert(s.find("net0") == -1);
  assert(!s.removeSsid("net0"));                   // already gone
  assert(!s.removeAt(999));                        // out of range
  assert(s.removeAt(0)); assert((int)s.count == before - 2);

  std::printf("WIFI_STORE_OK\n");
  return 0;
}
'''


class WifiStoreTests(unittest.TestCase):
    def test_store_add_dedupe_remove_bounds(self):
        with tempfile.TemporaryDirectory() as temp:
            src = pathlib.Path(temp) / "ws.cpp"
            out = pathlib.Path(temp) / "ws"
            src.write_text(CPP)
            subprocess.run(
                ["g++", "-std=c++11", "-Wall", "-Wextra", "-Werror",
                 "-I", str(ROOT / "include"), str(src), "-o", str(out)],
                check=True, capture_output=True, text=True)
            r = subprocess.run([str(out)], check=True, capture_output=True, text=True)
            self.assertIn("WIFI_STORE_OK", r.stdout)


if __name__ == "__main__":
    unittest.main()
