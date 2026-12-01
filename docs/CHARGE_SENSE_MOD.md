# Charge and USB sense mod — CYD 3.2 (E32R32P)

Two small circuits tell the ESP32 for certain whether USB is connected and
whether the battery is charging. Without them SquachEmit can only guess
from the battery voltage (see
[R14_31_BATTERY_VOLTAGE_CALIBRATION.md](R14_31_BATTERY_VOLTAGE_CALIBRATION.md)).

![Schematic: TP4054 CHRG through a Schottky diode with a 100k pull-up to IO35; USB 5 V through a 100k/150k divider to IO39](charge_sense_mod.svg)

Grey is already on the board. Red is what you add. Both IO35 and IO39 are
on the board's 2-pin input connector.

**Firmware support is not written yet.** Fit and check the wiring first;
SquachEmit will then get a setting to use it (both pins read through ADC1).

## What the two pins mean

| IO39 (USB) | IO35 (CHRG) | State |
| --- | --- | --- |
| ≈ 0 V | ignore | On battery. The charger is unpowered, so IO35 means nothing. |
| ≈ 3.0 V | ≈ 0.4 V | On USB, charging. |
| ≈ 3.0 V | ≈ 3.3 V | On USB, full (or no battery fitted). |

## Parts

| Part | Value | Why |
| --- | --- | --- |
| D1 | BAT54 or 1N5819 Schottky | Lets CHRG pull IO35 low but blocks the 5 V that CHRG can sit at. |
| R1 | 100 kΩ | Pull-up: IO35 has none built in. |
| R2, R3 | 100 kΩ, 150 kΩ | Turns USB 5 V into ≈3.0 V (3.15 V at 5.25 V), safe for IO39. |
| C1 | 100 nF | Optional: steadies the IO39 reading. |
| Leads | 1.25 mm 2-pin and 4-pin pigtails | For the input connector and for 3.3 V / GND. |

## How to fit it

> **Never wire CHRG straight to IO35.** When charging stops, CHRG is pulled
> toward 5 V through the charge LED, and IO35 is damaged above 3.6 V. Keep
> D1 in the path.

1. **Find the charger's pins with a meter.** U6 is the TP4054, a 5-pin
   SOT-23. Pin 1 is CHRG, pin 4 is VCC. With USB in and the charge LED lit,
   pin 4 should read ≈5 V and pin 1 under 0.5 V. On battery only, pin 4
   should read ≈0 V. If yours read differently, stop: your board is wired
   differently from this drawing.
2. **Pick easy solder points.** The charge LED's pad that beeps to pin 1 is
   easier than the chip leg. Any point that beeps to pin 4 is USB 5 V.
3. **Find 3.3 V and GND** on the I2C or SPI 4-pin connector with the meter.
   Don't trust colours or silkscreen.
4. **Build the parts on the lead side.** D1 and R1 at the IO35 end, R3 and
   C1 at the IO39 end, R2 near the USB 5 V tap. Sleeve every joint.
5. **Check before plugging in.** On the loose leads: IO39 ≈3.0 V on USB and
   0 V on battery; IO35 ≈0.4 V while charging and ≈3.3 V when full. Neither
   may ever read above 3.3 V.
6. **Plug the 2-pin lead into the input connector** (IO35, IO39).

Current draw: about 20 µA from USB through R2/R3, and up to about 33 µA
through R1, including a small trickle into the unpowered charger when on
battery. Both are negligible next to the board's own draw.

The board's documentation doesn't show where CHRG is routed; this drawing
assumes the standard TP4054 pinout (1 CHRG, 2 GND, 3 BAT, 4 VCC, 5 PROG)
with the charge LED fed from the 5 V rail. Step 1 checks that before you
solder.
