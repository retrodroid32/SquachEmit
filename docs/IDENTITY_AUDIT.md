# SquachEmit v1.1.0 — On-air identity audit

## Ground truth from the actual firmware

SquachEmit's 172-case catalog begins with deterministic, chip/case-derived
Wi-Fi locally administered unicast MACs (`02:`) and static-random BLE MACs.
No path modifies the chip's permanent eFuse identity.

There are **39 deliberate exceptions**, all ordinary, explicitly selected
2.4 GHz Wi-Fi SoftAP beacon scenarios:

- 10 `OUI-DJI-*` cases use exact registered DJI **24-bit** MA-L blocks.
- 29 additional `OUI-*` UAS/vendor cases use precise registered **24-bit,
  28-bit or 36-bit** prefixes.
- In those exceptions only, the temporary SoftAP MAC is replaced with the
  selected registered prefix and a *synthetic* remaining suffix. Each case
  has an `SQE-LAB-...` SSID and a `TEST,OUI_ONLY,...,NO_REMOTE_ID`
  serial truth marker.
- None of these 39 beacons constitutes authentic vendor hardware, an
  identified flying aircraft, a validated model, or an aviation Remote ID
  broadcast. Manufacturer-OUI lookup is trivially spoofable.

The other 135 scenarios retain their default local Wi-Fi or static-random
BLE identities. No emitted attack frames or unsolicited transmissions
are added by this audit.

## Why this documentation was corrected

The first 95-case public version did not contain the 39 on-air OUI
exceptions. Later firmware added deliberately selected registered-prefix
test cases, while historical documents and one DJI registry regression
test still said all on-air MACs were locally administered. That was
incorrect for public v1.1.0.

PR #35 corrects those claims and adds native code coverage. **It does
not alter transmitted MAC derivation, RF behavior, scenarios, flash
images, or release tags.** Do not conflate source-code matching with
on-air reception.

## Verification scope

Run `python -m unittest discover -s tests -v`. The new audit compiles
the actual C++ firmware prefix helpers and checks all 39 selected
scenarios against the 172-case catalog, the DJI and extended vendor
prefixes, and the bit boundaries of 24/28/36-bit allocations. Existing
identity regression expands from 49 to all 172 default cases.

A physical receiver test still needs a separately observed SquachWatch
event, both firmware SHAs, a complete listening window, and actual
received classification. `TRUTH BEGIN` indicates emitter intention,
not proof of transmission or reception. Test registered-prefix cases
only in an authorized, controlled setting where the deliberately
spoofable vendor identity cannot cause confusion.

## R14.54 repeated Wi-Fi AP identity isolation

LAB detection workbench verification found that a SquachWatch receiver can show
AXON on every repeated `WIFI-AXON-AB4` test while retaining the same synthetic
BSSID in its LOG table. When the receiver does not increment the existing LOG
hit counter, this is indistinguishable from historical evidence; the Workbench
must correctly report **UNVERIFIED**, not invent a TP.

Every subsequent **synthetic Wi-Fi SoftAP** transmission now increments a
12-bit, per-RUN suffix of its derived temporary AP MAC. This keeps the
original locally-administered unicast prefix, **preserves all first 36 bits
of even the narrowest manufacturer-specific OUI cases**, and avoids stale
identities over 4,096 consecutive RUN ordinals on the same hardware. The
current-run MAC is stable across AP configuration, active BSSID readback and
transmitter `TRUTH BEGIN`/END; the next run receives a fresh suffix. BLE and
Wi-Fi Remote ID identity generation remain unchanged. No eFuse value changes.

**Hardware verification remains required**: run `WIFI-AXON-AB4` at least
three successive times, record three distinct `TRUTH BEGIN.mac` values and
three independently verified Workbench TPs. Check all registered vendor OUI
prefixes remain preserved on-air. This change does not relax the mandatory
fresh pre-RUN receiver LOG baseline or the requirement for matching exact-MAC
receiver evidence. If LOG is absent, the result remains UNTESTED.
