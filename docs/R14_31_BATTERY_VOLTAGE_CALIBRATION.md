# SquachEmit R14.31 — Battery voltage calibration

For the CYD 3.2 E32R32P board only.

## Percentage: LiPo discharge curve (v1.3.0-dev)

The percentage follows a single-cell **LiPo resting discharge curve**,
the same table upstream SquachWatch uses, so both devices show the same
number for the same voltage. Between points it is interpolated:

| Voltage | 3.30 | 3.50 | 3.60 | 3.70 | 3.75 | 3.80 | 3.85 | 3.90 | 4.00 | 4.10 | 4.20 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Percent | 0 | 5 | 10 | 20 | 30 | 40 | 50 | 60 | 75 | 90 | 100 |

Earlier builds used a straight line from 3.20 V = 0% to 4.20 V = 100%.
A LiPo spends most of its capacity between about 3.7 and 4.0 V, so the
straight line read 25–40 points high below 3.8 V (3.6 V showed 40% on a
cell with roughly 10% left). Published resting tables put 3.70 V at
roughly 10–30% and 3.85 V near 50%; this table sits in that range.

This is still an estimate from voltage, good to about ±10%: cells differ,
and the board's own load pulls the reading slightly below the true
resting voltage. The header shows whole percentage points and the icon
fill uses the same percentage.

## USB or battery (a guess)

The board has no wire telling the ESP32 that USB is connected or that
the TP4054 is charging (its CHRG pin only drives the charge LED). The
firmware guesses from the battery voltage:

- **Wi-Fi transmit sag:** on battery a Wi-Fi test pulls the cell down by
  20 mV or more. On USB the board runs from USB and the cell doesn't
  move; three Wi-Fi tests in a row with no sag mean USB. BLE tests draw
  too little current to tell.
- **Jump:** plugging in lifts the reading by 40 mV or more within one
  reading; unplugging drops it.
- **Pinned at 4.2 V:** at boot, four steady readings at 4.18 V or above
  mean the charger is holding a full cell.
- **Rising:** with the radio idle for six minutes, a rise of 30 mV over
  four minutes means charging; a fall of 30 mV means battery.

On USB the header shows **USB** and a bolt instead of a percentage (SHOW V
still shows the voltage, in cyan). Under 2.5 V on the connector it shows
**NONE**: no battery fitted. The serial `CYD32,BATTERY` line reports
`power`, `power_why` and `tx_sag_mV` so the thresholds can be checked on
real hardware. For a definite answer, see
[CHARGE_SENSE_MOD.md](CHARGE_SENSE_MOD.md).

## When the reading can't be trusted

- **Transmitting:** radio current sags the cell. Since v1.3.0-dev the
  board only measures with the radio idle (1.5 s after the last
  transmission) and keeps the last value meanwhile.
- **USB plugged in:** the charger holds the battery near its charge
  voltage. The header says USB once the guess above notices; until then
  it can read high. Unplug and wait a minute for a resting reading.
- **No battery, USB plugged in:** the charger output alone may read as a
  full cell; the pinned-at-4.2 V rule usually shows USB then.

This voltage-based estimate is **not true battery state-of-charge**,
especially while USB charging or under RF load.

## On-device calibration

Open **Main Menu → SETTINGS → BATTERY** (bottom-right button of the
first Settings screen), then:

1. Allow the measured value to settle; the screen initially says
   **ACQUIRING** until four ADC sampling windows agree.
2. Measure the battery terminal voltage with a multimeter, using a
   battery in a safe operating range and the same power condition.
3. Compare the screen's **RAW** battery voltage with the multimeter.
4. Tap **+10 mV / -10 mV** for fine changes or **+50 mV / -50 mV**
   for faster changes. Match the screen's **ADJUSTED** voltage to
   the meter. The difference is the additive battery-side offset.
5. Tap **DONE** or **BACK**. The adjustment saves immediately in
   ESP32 Preferences/NVS, and is restored across restarts.
6. Tap **RESET** on this screen to save an offset of exactly 0 mV.

The adjustment is bounded to **-500...+500 mV**, added to the already
reconstructed battery-side voltage (`2 × BAT_ADC`). Calibration does
not change the ADC attenuation, battery power circuitry, RF generator,
or animation timing.

Example: if the display shows **3.95 V RAW** but the multimeter reads
**4.05 V**, press **+50 mV** twice to set an offset of +100 mV. The
corrected display will read **4.05 V**, corresponding to **~82%** on the
LiPo curve.

## Diagnostics

Serial output (`CYD32,BATTERY`) includes `raw_mV`, `filtered_mV`,
`offset_mV`, `corrected_mV`, `lipo_pct`, sample spread,
and consensus status. The adjusted voltage is presented separately
from the original sampled voltage; an offset never overwrites the raw
measurement.

Manufacturer reference:
https://www.lcdwiki.com/res/E32R32P/3.2inch_ESP32-32E_E32R32P_E32N32P_User_Manual.pdf

## R14.32 — Main-screen battery display mode

In **Settings → Battery**, use the right-hand footer button to choose
**SHOW %** or **SHOW V**. The button displays the *currently selected*
mode; tap it to switch.

- **SHOW %** displays a battery icon and approximate percentage, for
  example `~85%`, computed from the calibrated battery voltage and the LiPo
  discharge curve above (before v1.3.0-dev: a 3.20–4.20 V straight line).
- **SHOW V** displays the same battery icon and corrected battery voltage,
  for example `4.03V` (two decimal places, rounded to the nearest 0.01 V).

The selection applies to the main-screen header in **both portrait and
landscape**, and is saved immediately in device Preferences/NVS under
`batshow_v`, independently of the `batoff_mv` calibration offset.
The selection survives a reboot. The battery bar follows the same
percentage in either mode.

The existing calibration controls (±10 mV, ±50 mV and RESET) remain
unchanged. On portrait, the center footer remains STOP while transmitting.
Since v1.3.0-dev the header shows USB when the board guesses it is on USB (see above).

## R14.33 — Two decimal places without 0.05 V stepping

SHOW V displays calibrated battery voltage to **two decimal places**
(e.g. `4.02V`, `4.03V`), rounded to the nearest **0.01 V**. The
calibration screen's RAW and ADJUSTED readings use the same 0.01 V
format. SHOW % displays the battery percentage in
**whole 1% increments**; it no longer rounds to multiples of 5%.
These changes affect display rounding only. Four-window ADC filtering,
saved offset, battery-bar scale and mode persistence are unchanged.
