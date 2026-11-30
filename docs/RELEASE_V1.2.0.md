# SquachEmit v1.2.0 — 369-Case Detection Suite, Category Runs & Faster Testing

**Public firmware release · November 30, 2026**

SquachEmit is a standalone ESP32 transmitter for **controlled SquachWatch detection testing**, not the SquachWatch receiver firmware. This is the next public release after v1.1.0 and incorporates every change merged to `main` since v1.1.0, through SquachEmit PR #141.

## Version

- **Firmware:** `v1.2.0`. It appears in the serial BOOT banner, the new `VERSION` command and the CYD 3.2 Firmware screen on all three supported targets.
- **Test catalog:** 369 scenarios, up from 172 in v1.1.0.
- **Target hardware:** CYD 3.2 ST7798 / ESP32-2432S032R, Waveshare ESP32-C5 Touch LCD 2.8, ESP32-S3 DevKitC-1.
- **Installer:** [Regular public installer](https://retrodroid32.github.io/SquachEmit/) with four-part SHA-256 firmware validation and a check of which build the connected board is running.

## What Changed since v1.1.0

### More test cases

1. **369 synthetic BLE/Wi-Fi test cases.** The 172-case catalog grows by:
   - 66 cases derived from SquachWatch v1.50.0
   - 111 individual upstream Wi-Fi vendor-prefix (OUI) cases
   - 3 BLE service-UUID cases
   - 17 fork-only cases

   The catalog stays in 14 alphabetical device libraries. 24 expected labels were corrected against the pinned SquachWatch v1.50.0 source. Details: [coverage audit](SQUACHWATCH_V150_COVERAGE.md).
2. **The 7 fork-only cases from PR #113 are included.**
   - Drone vendor prefixes: Inspired Flight and ZeroZero.
   - Serial-module names: BT04, JDY-09, JDY-10, JDY-17 and SPP-C.
   - Details shows where **stock and fork SquachWatch** are expected to report differently. For example, JDY-09 shows as a skimmer on the fork.
3. **Readable case names.** Vendor-prefix cases now read like `Wyze camera D03F27` instead of a bare prefix code.

### Faster testing on the CYD 3.2

4. **Run one device family.** **RUN ALL** on a category's library page runs just that family. Both RUN ALL and SUITE first show a confirm screen with the case count and estimated time.
5. **Live progress.** While a run is going, Home shows its position and the time left (for example `12/28 ~7m`).
6. **Recent cases and RETRY.** Home offers the last three cases you ran as one-tap chips. A test that fails to start shows **RETRY** instead of failing silently.
7. **See what's installed.** The Firmware screen shows the version and the build commit.

### Serial console, Workbench and installer

8. **New serial commands.**
   - `FIND <text>` lists numbered matches by ID or on-screen name.
   - `RUN <n> [seconds]` runs a case by that number.
   - `SUITE <category>` runs one device family.
   - `VERSION` reports the version, commit, board and case count.
   - `BUILD` and `CATALOG` let the Workbench confirm the exact firmware and case list.
9. **Workbench.**
   - The **Test set** list can run a single device family.
   - Each batch ends with a plain-language results summary.
   - Positive cases the receiver missed are retried once.
   - The live log stays responsive during long runs.
10. **Web installer.** When its console connects, the installer asks the board for `VERSION` and says whether the board already runs the selected build.

### Fixes

11. **Touchscreen fixes.**
    - SUITE can no longer restart a suite that is already running.
    - Portrait-mode buttons show the action they actually perform.
    - Several portrait HEALTH/MENU display problems are fixed.
12. **Favorites memory overflow fixed.** Favoriting cases numbered above 255 could corrupt memory. Favorites now hold the full catalog, and saved favorites are migrated.
13. **Unique addresses per board.** Two emitters from the same production batch no longer transmit identical BLE/Wi-Fi addresses. **All synthetic addresses change once compared with v1.1.0**, so re-baseline any saved receiver logs.
14. **Stricter serial parsing.** RUN durations must be whole numbers from 3 to 30. Overlong command lines are rejected rather than truncated.
15. **Windows desktop Workbench** test suite repaired and now run in CI.

## Downloads

The release includes **three board-specific ZIP archives**; do not flash another board's image. Each archive includes firmware files, a per-file `SHA256SUMS.txt` and `RELEASE-INFO.txt`. A separate `SquachEmit-v1.2.0-SHA256SUMS.txt` checks the ZIP downloads.

| Archive | Target |
| --- | --- |
| `SquachEmit-v1.2.0-369Cases-CYD32-ST7798.zip` | CYD 3.2 ST7798, ESP32-2432S032R, resistive touch |
| `SquachEmit-v1.2.0-369Cases-WAVESHARE-C5-28.zip` | Exact Waveshare ESP32-C5 Touch LCD 2.8 target |
| `SquachEmit-v1.2.0-369Cases-ESP32-S3.zip` | ESP32-S3 DevKitC-1 serial-console version |

**Recommended:** [Install from the browser](https://retrodroid32.github.io/SquachEmit/) using desktop Chrome/Edge and a USB data cable. Choose the matching target and wait for `INTEGRITY: PASS`.

## Verification status and limitations

- GitHub CI runs the host tests, Workbench, installer and desktop tests. It builds all **three** firmware targets independently, stamped with the source commit.
- The owner flashed the **CYD 3.2** build and tested it, including fork detections on a SquachWatch receiver: JDY-09 reported as a skimmer and ZeroZero as a drone. This is not hardware certification.
- **Receiver pass/fail is not physically verified for every one of the 369 cases.** Many remain candidate transmissions until checked against a real receiver.
- **Waveshare C5 and ESP32-S3:** CI compilation is not a claim of physical-device testing.
- Valid signatures can still be spoofed. Vendor-prefix (OUI) identification is not evidence of a real device, aircraft flight, exact model or trusted Remote ID. Some advertised RF formats need hardware not present on ESP32 and are covered by offline fixtures only.
- Nothing transmits automatically at boot. Every live test needs an explicit start and has a bounded duration. Use equipment and spectrum only in an authorized test environment.
- Installing SquachEmit on a CYD **replaces SquachWatch** on that device; use a separate SquachWatch receiver to measure detection.

The `v1.0.0` and `v1.1.0` tags and release assets remain intact for comparison. The `v1.2.0` tag is created only by the successful main-branch CI publishing workflow.
