#pragma once
#include <stdint.h>
#include "sqe_battery_filter.h"

// E32R32P BAT_ADC correction, in battery-side millivolts. Keep it separate
// from the ADC/noise filter and the uncalibrated state-of-charge estimate.
namespace SqeBatteryCalibration {
static constexpr int16_t kMinOffsetMv=-500;
static constexpr int16_t kMaxOffsetMv=500;
inline int16_t clampOffset(int32_t value){
  return (int16_t)(value<kMinOffsetMv?kMinOffsetMv:
    value>kMaxOffsetMv?kMaxOffsetMv:value);
}
inline uint16_t correctedMv(uint16_t rawMv,int16_t offsetMv){
  const int32_t corrected=(int32_t)rawMv+(int32_t)offsetMv;
  return (uint16_t)(corrected<0?0:corrected>5000?5000:corrected);
}
// Single-cell LiPo / Li-ion state of charge from *resting* voltage, using
// the discharge curve in sqe_battery_filter.h. A straight 3.20-4.20 V line
// read 25-30 points high below 3.8 V (3.6 V showed 40% on a ~15% cell).
// Still an estimate: load, temperature and cell age shift the curve.
inline uint8_t lipoPercent(uint16_t batteryMv) {
  const int p=SqeBattery::voltagePercent(batteryMv);
  return (uint8_t)(p<0?0:p>100?100:p);
}
// Display volts to exactly two decimal places (nearest 10mV), with no
// previous 50mV / 0.05V stepping. Keep the 1mV-calibrated source intact.
inline uint16_t centiVolts(uint16_t batteryMv){
  return (uint16_t)(((unsigned)batteryMv+5u)/10u);
}
} // namespace SqeBatteryCalibration
