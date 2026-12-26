# SquachEmit v1.3.0 — SquashMesh + STX, Wi-Fi Manager & 459-Case Detection Suite

**Public firmware release · December 25, 2026**

SquachEmit is a standalone ESP32 transmitter for **controlled SquachWatch detection testing**, not the SquachWatch receiver firmware. This is the next public release after v1.2.0 and incorporates every change merged to `main` since v1.2.0, through SquachEmit PR #144.

## Version

- **Firmware:** `v1.3.0`. It appears in the serial BOOT banner, the `VERSION` command and the CYD 3.2 Firmware screen on all three supported targets.
- **Test catalog:** 459 scenarios, up from 369 in v1.2.0.
- **Target hardware:** CYD 3.2 ST7798 / ESP32-2432S032R, Waveshare ESP32-C5 Touch LCD 2.8, ESP32-S3 DevKitC-1.
- **Installer:** [Regular public installer](https://retrodroid32.github.io/SquachEmit/) with four-part SHA-256 firmware validation and a check of which build the connected board is running.

## What Changed since v1.2.0

### More test coverage

1. **459 synthetic BLE/Wi-Fi test cases**, up from 369. The additions track upstream SquachWatch:
   - +30 detector-validation fixtures (groups 1–4)
   - +25 representative camera fixtures from v1.52.0
   - +35 full-parity fixtures from v1.54.1, including a new **RECORDER** device type (body-cams, plate readers, Snap, Shield AI, wardrivers, PLAUD recorder)
   - raw 802.11 fixtures (Flock probes, pwnagotchi, evil-twin pair, bounded explicit-start deauth/disassoc burst) plus BLE tracker service-data and gap-probe negatives
2. **Upstream-current through SquachWatch v1.56.0.** v1.55/v1.56 were newsroom/theater/UI releases that added no new detectable devices; `signatures.cpp` is byte-identical to v1.54.1, so the catalog needs nothing further.

### SquashMesh presence + STX handoff (new)

3. **SquashMesh (SQM1) appearance protocol**, copied verbatim from SquachWatch. The emitter broadcasts its look and discovers nearby SquachMesh peers when idle, with a selectable nickname. Presence stands down automatically during any test emission.
4. **STX (SquachMesh Test Extension).** The emitter announces each case and listens for the watch's pass/fail verdict in the gaps between cases, per the [STX protocol spec](../claude/SquachMesh-Test-Protocol.md).

### Wi-Fi manager (new)

5. **Saved Wi-Fi networks** (up to 8) with station-mode join, idle-gated so a join never collides with a test emission. Serial control on all three boards; on-screen keyboard and touch join/add/forget on the CYD 3.2, with a paginated network list.

### CYD 3.2 UX

6. Grouped Settings menu with a RAW-TX CONFIRM gate, Sweep Scope for RUN ALL, screen rotation, RESUME-after-power-loss, A–Z catalog jump, a 5-target touch test, dimming options, a first-run tour, and a battery readout from the upstream LiPo curve measured with the radio idle.

## Verification and limitations

- All three board targets are **compiled and host-tested in GitHub CI** (200 host tests). The CYD 3.2 has been flashed and exercised by the owner.
- **Two-device bench validation of SquashMesh peering and the STX verdict handoff has not been run**; per-case physical receiver pass/fail is **not physically verified** for every case, and there is no hardware certification. The installer labels this honestly.
- Nothing transmits on boot.

## Release assets

Each board ships as a zip with the four flashing segments, a `RELEASE-INFO.txt`, and a per-board `SHA256SUMS.txt`:

- `SquachEmit-v1.3.0-459Cases-CYD32-ST7798.zip`
- `SquachEmit-v1.3.0-459Cases-WAVESHARE-C5-28.zip`
- `SquachEmit-v1.3.0-459Cases-ESP32-S3.zip`

A top-level `SquachEmit-v1.3.0-SHA256SUMS.txt` lists the checksums of the three zips. All synthetic addresses that were added since v1.2.0 are new; existing case addresses are unchanged, so prior receiver baselines stay valid except for the added cases.

## Licensing

The distributed firmware incorporates GPL-3.0-only adaptations from SquachWatch; the combined firmware must satisfy GPLv3 obligations. See `LICENSE`, `LICENSES/GPL-3.0.txt`, and [Squachy port provenance](SQUACHY-PORT.md).
