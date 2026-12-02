# SquachMesh Test Extension (STX) — pass/fail handoff between SquachWatch and SquachEmit

**Status:** draft v1, for review by both the SquachEmit and SquachWatch sessions.
**Audience:** the SquachWatch session (implements the watch side) and the
SquachEmit session (implements the emit side). This doc is the single source
of truth for the wire format; build both sides to it, not to each other's code.

## Goal

During a bench test, SquachEmit transmits catalog cases one at a time and
SquachWatch is the receiver whose detectors should classify them. Today the
operator reads SquachWatch's verdict by eye and hand-records pass/fail into
`tests/observations.csv` on a laptop. STX closes that loop over the air:
SquachEmit announces which case it is running; SquachWatch reports what it
classified; SquachEmit computes pass/fail against the catalog's `expected`
label and logs it automatically.

## Why this rides on SquachMesh (BLE), not WiFi or LoRa

SquachMesh is a BLE manufacturer-advertising protocol (company ID `0xFFFF`,
magic `SQM1`). Both devices already have BLE and are near each other, and the
verdict handoff fits the inter-case gap, so neither side has to transmit and
receive at the same time. No WiFi association and no LoRa radio are involved.
(A WiFi manager may exist on SquachEmit for OTA/results, but it is **not** the
transport for verdicts.)

STX is a **separate message family** from SquachMesh appearance peers: same
company ID `0xFFFF`, but a distinct magic `SQT1`. SquachMesh's appearance
`decode()` checks for `SQM1` first and returns false for anything else, so
appearance and test payloads never cross-parse. Likewise an STX decoder must
reject any payload whose magic is not `SQT1`.

## Transport framing

- BLE advertisement, **Manufacturer Specific Data** AD structure (type `0xFF`).
- Company ID `0xFFFF` (little-endian `FF FF`), matching SquachMesh.
- Immediately followed by the STX payload below.

All multi-byte integers are **little-endian**, matching SquachMesh convention.

### Common header (6 bytes)

| Offset | Size | Field   | Value                                             |
|-------:|-----:|---------|---------------------------------------------------|
| 0      | 4    | MAGIC   | `0x53 0x51 0x54 0x31` = `"SQT1"`                  |
| 4      | 1    | VERSION | `1`                                               |
| 5      | 1    | KIND    | `1` = EMIT_ANNOUNCE, `2` = WATCH_VERDICT          |

A decoder rejects the payload unless MAGIC and VERSION match exactly and KIND
is known. Unknown KIND / VERSION ⇒ ignore silently (forward compatibility).

### KIND 1 — EMIT_ANNOUNCE  (SquachEmit → SquachWatch)

SquachEmit advertises this to say "I am in a test session; score me." Total
length **16 bytes**.

| Offset | Size | Field          | Notes                                                       |
|-------:|-----:|----------------|-------------------------------------------------------------|
| 6      | 2    | session_id     | Random uint16, chosen once at session start; non-zero.      |
| 8      | 4    | catalog_hash   | `sqeCatalogHash()` (FNV-1a over case IDs). Informational.   |
| 10     | 2    | case_index     | 0-based index of the case being emitted; `0xFFFF` = none.   |
| 12     | 1    | phase          | `0` SESSION_BEGIN, `1` CASE_ACTIVE, `2` SESSION_END.        |
| 13     | 1    | expected_label | Label code (table below) the catalog expects. Informational.|
| 14     | 2    | reserved       | `0x0000`.                                                   |

- **SESSION_BEGIN**: `case_index = 0xFFFF`. Tells the watch to enter scoring
  mode and note `session_id` + `catalog_hash`.
- **CASE_ACTIVE**: `case_index` = the running case; `expected_label` is what
  the catalog says the watch *should* classify it as. The watch does not need
  the emit catalog — `expected_label` lets the watch optionally show a live
  ✓/✗, but the authoritative verdict is computed on SquachEmit.
- **SESSION_END**: `case_index = 0xFFFF`; the watch leaves scoring mode.

### KIND 2 — WATCH_VERDICT  (SquachWatch → SquachEmit)

SquachWatch advertises this in the inter-case gap after it has classified the
case named in the matching EMIT_ANNOUNCE. Total length **14 bytes**.

| Offset | Size | Field          | Notes                                                        |
|-------:|-----:|----------------|--------------------------------------------------------------|
| 6      | 2    | session_id     | Echo of the EMIT_ANNOUNCE session_id being answered.         |
| 8      | 2    | case_index     | Echo of the case being reported on.                          |
| 10     | 1    | observed_label | Label code the watch classified (table below); `0` = NONE.   |
| 11     | 1    | rssi           | int8 dBm of the detected emission (`0x80`/-128 = unknown).   |
| 12     | 1    | flags          | bit0 = final verdict for this case; other bits reserved `0`. |
| 13     | 1    | reserved       | `0x00`.                                                      |

The watch reports **its own classification only**. It never computes pass/fail
and never needs the emit catalog's `expected` values. `observed_label = NONE`
means "nothing matched" — which is the correct, expected answer for the
catalog's negative-control (gap-probe) cases.

## Shared label code table (pin on BOTH sides)

These are the catalog's 19 `expected` classifications. Codes are fixed; never
renumber — add new labels at the end only.

| Code | Label        | Code | Label        | Code | Label        |
|-----:|--------------|-----:|--------------|-----:|--------------|
| 0    | NONE         | 7    | META         | 14   | SAMSUNG_TAG  |
| 1    | FLOCK        | 8    | SKIMMER      | 15   | AIRTAG       |
| 2    | AXON         | 9    | HACKER       | 16   | IBEACON      |
| 3    | DRONE        | 10   | ALPR         | 17   | EVILTWIN     |
| 4    | CAMERA       | 11   | RAVEN        | 18   | DEAUTH       |
| 5    | LISTENER     | 12   | TILE         | 255  | UNKNOWN/other|
| 6    | RING         | 13   | GOOGLE_TAG   |      |              |

SquachWatch maps its internal detector classification enum onto these codes.
Any classification with no code here is sent as `255` (SquachEmit records it
as a mismatch).

## Verdict computation (SquachEmit side)

For each WATCH_VERDICT matched by `session_id` + `case_index`:

```
PASS  if  observed_label == expected_label[case_index]
FAIL  otherwise
```

`expected_label[case_index]` comes from the SquachEmit catalog (`cases.json` /
`kScenarios`), the authority for what each case should produce. SquachEmit
writes the result (PASS/FAIL, observed label, rssi, timestamp) into the
matching row of `tests/observations.csv`. NONE == NONE is a pass (negative
controls stayed silent, as intended).

## Session flow and timing

```
Emit                                   Watch
----                                   -----
pick session_id
advert EMIT_ANNOUNCE(BEGIN) ─────────▶ see BEGIN (same catalog_hash) → scoring on
for each case K:
  advert ANNOUNCE(CASE_ACTIVE,K) ────▶ run detector on K's emissions
  …emit case K for its window…
  (inter-case gap)                     classify K
                             ◀──────── advert WATCH_VERDICT(session,K,label,rssi)
  scan in gap, match session+K
  verdict vs expected[K] → observations
advert EMIT_ANNOUNCE(END) ───────────▶ see END → scoring off
```

Radio contention is avoided by using the gaps:
- **Emit** sends ANNOUNCE in the pre-case gap; during a *BLE* test case its BLE
  advert is the signal under test, so it does not also advertise STX then
  (during WiFi/raw cases the BLE radio is free and it may repeat ANNOUNCE).
- **Watch** sends WATCH_VERDICT in the post-case gap, when it is not mid-detect.
- **Emit** scans for verdicts during the inter-case gap (~2.4 s in a suite
  run) and may keep scanning into the next case's window to catch a late one.

A verdict that never arrives (watch out of range, or STX build absent) leaves
that case's observation blank — SquachEmit must treat "no verdict" as "not
recorded", never as a fail.

## Trust model

STX is unauthenticated broadcast, which is acceptable for a bench on a
controlled channel. `session_id` + `catalog_hash` give weak binding so two
emitters nearby do not cross-wire. A nearby device could inject fake verdicts;
if that ever matters, a shared-secret truncated-HMAC over the payload (the
project already carries crypto for LoRa) is the intended upgrade — out of
scope for v1. SquachEmit should ignore verdicts whose `session_id` is not the
current session's.

## What each side implements

**SquachWatch (this spec's audience):**
1. Add an STX decoder (magic `SQT1`) alongside the SquachMesh `SQM1` decoder;
   reject cross-magic.
2. On EMIT_ANNOUNCE SESSION_BEGIN whose `catalog_hash` it recognizes (or any,
   if it chooses), enter "test scoring" mode for that `session_id`.
3. While scoring, for the `case_index` in CASE_ACTIVE, run the normal
   detectors and remember the resulting classification.
4. In the gap, advertise WATCH_VERDICT with its classification code + RSSI.
   Set `flags` bit0 when it is the final answer for that case.
5. On SESSION_END (or timeout), leave scoring mode.
6. Pin the label-code table above; map the internal classification enum to it.
7. Guard it behind the mesh build (`#if SQUACH_MESH`) like the rest of
   SquachMesh, and behind a user-visible "answer test sessions" toggle.

**SquachEmit (built in its own session, to this same spec):**
- A Testing setting "Report verdicts (SquashMesh)"; when on, a test run picks a
  `session_id`, advertises EMIT_ANNOUNCE through the session, scans for
  WATCH_VERDICT in the gaps, computes PASS/FAIL vs `expected`, and writes
  `observations.csv`.
- Shares the identical label-code table and byte layouts above.

## Test vectors (both sides unit-test against these)

EMIT_ANNOUNCE, session_id `0x2A1B`, catalog_hash `0x89ABCDEF`, case_index `7`,
phase CASE_ACTIVE, expected_label FLOCK(1):

```
53 51 54 31 01 01  1B 2A  EF CD AB 89  07 00  01  01  00 00
```

WATCH_VERDICT, session_id `0x2A1B`, case_index `7`, observed FLOCK(1),
rssi -47 (`0xD1`), flags final(1):

```
53 51 54 31 01 02  1B 2A  07 00  01  D1  01  00
```
→ SquachEmit: expected[7]=FLOCK, observed=FLOCK ⇒ **PASS**.

## Open questions for review

1. Should SESSION_BEGIN require a matching `catalog_hash`, or should the watch
   score any emitter that asks? (Proposed: match, but allow an override.)
2. Do we want RSSI in the observation, or just PASS/FAIL + observed label?
3. Should the watch also report *why* (a reason code) on a mismatch, or is the
   observed label enough? (v1: observed label only.)
