# SquachEmit v1.3.0-dev LAB — detector-validation expansion (369 → 399)

**Baseline:** `skizzophrenic/SquachWatch-CYD` upstream, extended to reflect
**v1.51** behaviour (fleet-router OUIs removed from the AXON table, upstream
issue #167). SquachWatch is **READ-ONLY** during this work; it is cloned for
reference only.
**Emitter target:** `retrodroid32/SquachEmit`, branch `lab/v1.3.0-dev`. This is
a LAB build served only from the `?lab=1` installer channel. It is **not** on
`main` and **not** a public release.

## Scope and trust boundary

These 30 additions are **detector-validation fixtures**: they exist to check
whether a receiver's matching logic fires (or correctly stays silent) for a
given on-air pattern. As with every SquachEmit case, a vendor-looking BSSID,
SSID, name, UUID, company ID or service-data payload is trivial to spoof and
proves nothing about real hardware. None of these fixtures is an authenticated
device. All transmit cases are user-triggered and time-limited; nothing emits
on boot or runs continuously.

No physical receiver results have been supplied, so every new case is **NOT
TESTED** on-air. The C++ and Python regressions prove catalog/expectation
consistency and frame structure, not reception.

## Group 1 — fleet-router OUIs removed from AXON (v1.51, #167)

SquachWatch v1.51 removed eight in-vehicle-router OUIs (Cradlepoint / Sierra
Wireless AirLink) that v1.50 had mis-attributed to AXON body-worn gear. The
emitter still transmits these synthetic beacons, but their **expected label is
now `NONE`**: a v1.51 receiver must *not* raise AXON for them. This is a
deliberate divergence from the v1.50 manifest and is tracked by the
`v151_removed` set in `tests/test_v150_signature_coverage.py`.

| Case ID | OUI | Vendor | v1.50 | v1.51 (expected) |
|---|---|---|---|---|
| `V150-OUI-AXON-003044` | 00:30:44 | Cradlepoint | AXON | NONE |
| `V150-OUI-AXON-00E01C` | 00:E0:1C | Cradlepoint | AXON | NONE |
| `V150-OUI-AXON-00A0D5` | 00:A0:D5 | AirLink | AXON | NONE |
| `V150-OUI-AXON-28A331` | 28:A3:31 | AirLink | AXON | NONE |
| `V150-OUI-AXON-50139D` | 50:13:9D | AirLink | AXON | NONE |
| `V150-OUI-AXON-64CE6E` | 64:CE:6E | AirLink | AXON | NONE |
| `V150-OUI-AXON-84DB2F` | 84:DB:2F | AirLink | AXON | NONE |
| `V150-OUI-AXON-CC934A` | CC:93:4A | AirLink | AXON | NONE |

## Group 2 — BLE patterns stock SquachWatch flags

Cases that a current SquachWatch receiver is expected to label positively:

- `BLE-FLOCK-FSHEX` — `FS-<hex>` accessory name → **FLOCK**.
- `BLE-FLOCK-BARE10` — bare ten-digit battery name → **FLOCK** (pre-existing).
- `BLE-FLOCK-GATT128` — Flock 128-bit GATT service UUID → **FLOCK**.
- `BLE-AXON-BODYWORN` — `BodyWorn` name string → **AXON**.
- `BLE-TILE-SVCDATA`, `BLE-GOOGLE-SVCDATA`, `BLE-SAMSUNG-SVCDATA` — tracker
  **service-data** advertisements → `TILE` / `GOOGLE_TAG` / `SAMSUNG_TAG`.

## Group 3 — raw 802.11 management frames (`WifiRaw`)

New capability. Forged management frames built by `include/sqe_raw_wifi.h` and
transmitted through the single bounded helper `rawTxOne()` in `src/main.cpp`
(`esp_wifi_80211_tx`, with an `ieee80211_raw_frame_sanity_check` override so the
synthetic test MAC may appear as addr2). Explicit-start only.

- `WIFI-FLOCK-PROBE-B41E52`, `WIFI-FLOCK-PROBE-00037F` — probe requests from
  Flock-associated prefixes → **FLOCK**.
- `WIFI-HACKER-PWNAGOTCHI` — pwnagotchi beacon (JSON vendor IE with
  `pwnd_tot` + `name`) → **HACKER**.
- `WIFI-HACKER-EVILTWIN` — evil-twin beacon pair (same SSID, different vendor
  OUI, disagreeing Privacy capability bit) → **EVILTWIN**.
- `WIFI-HACKER-DEAUTH` — bounded deauth/disassoc burst → **DEAUTH**.

### Deauth / disassoc safety envelope

The deauth and disassociation frames are **authorized, bounded test fixtures**
for detector validation on a network the operator owns and in a shielded
enclosure. They are **not** an attack tool:

- transmitter (addr2) is the deterministic synthetic test MAC, not a real STA;
- target (addr1) is broadcast — the least-targeted address;
- cadence is ~8 frames/s (two frames per 250 ms step, alternating
  deauth/disassoc) — orders of magnitude below real deauthers, yet enough to
  trip SquachWatch's 6-broadcast-in-3 s detector;
- fires only on explicit RUN of the case; never on boot, never continuously;
- confined to the documented `serviceRawWifi()` path.

Operate only on your own network, with your own permission, in a shielded case.

## Group 4 — gap probes (expected `NONE`)

Patterns a current SquachWatch receiver is **not** expected to flag. These are
negative controls — they must stay silent:

- `WIFI-FLOCK-GAP-TESTFLCK` and seven additional unmapped Flock-adjacent OUIs
  (`040D84`, `F082C0`, `1C34F1`, `385B44`, `943469`, `B4E3F9`, `F8A2D6`).
- `BLE-FLOCK-GAP-DFUTARG` + `BLE-FLOCK-GAP-NORDICDFU` (Nordic DFU).
- `BLE-TRACK-GAP-PEBBLEBEE` (Pebblebee FA25), `BLE-SAMSUNG-GAP-FMM` (FD69).
- `BLE-RAVEN-NEG-3101` — in-between UUID 0x3101 must not match the round Raven
  services.
- LE-equipment name guesses: `BLE-AXON-GAP-WATCHGUARD`, `BLE-AXON-GAP-MOTOAPX`,
  `BLE-AXON-GAP-WHELEN`, `BLE-AXON-GAP-GRAYKEY`.

## Verification status

- Catalog parity (`src/scenarios.cpp` ↔ `tests/cases.json` ↔
  `workbench/catalog-399.json`): **399** unique cases, enforced by the Python
  and JS suites.
- Frame builders and firmware wiring: `tests/test_raw_wifi.py`.
- v1.51 divergence: `tests/test_v150_signature_coverage.py` (`v151_removed`).
- Physical on-air reception for all 30 cases: **NOT TESTED**.
