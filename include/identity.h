#pragma once
#include <stdint.h>
#include <stddef.h>

// Default identities are deterministic, locally administered (Wi-Fi) or
// static-random (BLE), with no modification of permanent eFuse addresses.
// The 16-bit catalog index: low byte is the last octet; the high byte is
// folded into out[1] (mac[2], shared across a batch) so it never aliases a
// neighbouring board's NIC byte (up to 65535 cases).
//
// Board bytes: ESP.getEfuseMac() stores the factory MAC little-endian, so
// bits 0..7 hold mac[0] (the Espressif OUI) and bits 40..47 hold mac[5].
// Boards from one production batch share the OUI and usually differ only in
// mac[4]/mac[5], so those NIC bytes are kept and placed in out[3]/out[4]:
// the same octets survive when a vendor-OUI case overwrites a 24/28/36-bit
// prefix, so two emitters from one batch still transmit distinct addresses.
//
// Exception: named OUI-only Wi-Fi cases in src/main.cpp replace their
// temporary SoftAP MAC's 24/28/36-bit prefix with a registered manufacturer
// allocation. An OUI match is only a spoofable vendor clue, NOT device proof.
namespace SquachIdentity {
enum class Radio : uint8_t { Ble, Wifi };
inline uint8_t efuseMacByte(uint64_t efuse, unsigned position) {
    return (uint8_t)(efuse >> (8u * position));
}
inline void derive(uint64_t efuse, size_t scenarioIndex, Radio radio, uint8_t out[6]) {
    const size_t serial = scenarioIndex + 1;
    out[0] = (radio == Radio::Ble) ? 0xC2 : 0x02;
    out[1] = (uint8_t)(efuseMacByte(efuse, 2) ^ (serial >> 8));
    out[2] = efuseMacByte(efuse, 3);
    out[3] = efuseMacByte(efuse, 4);
    out[4] = efuseMacByte(efuse, 5);
    out[5] = (uint8_t)serial;
}
// Vendor-prefix cases: the registered prefix already identifies the case, so
// the suffix carries the board's NIC bytes (mac[3..5]) instead of the case
// index. A 24/28/36-bit prefix then keeps 24/20/12 board bits; boards from
// one batch (adjacent NIC numbers) stay distinct even under 36-bit prefixes.
inline void vendorSuffix(uint64_t efuse, uint8_t out[6]) {
    out[3] = efuseMacByte(efuse, 3);
    out[4] = efuseMacByte(efuse, 4);
    out[5] = efuseMacByte(efuse, 5);
}
inline void text(const uint8_t addr[6], char out[18]) {
    static const char kHexDigits[] = "0123456789ABCDEF";
    for (uint8_t i=0; i<6; ++i) {
        out[i*3]   = kHexDigits[addr[i] >> 4];
        out[i*3+1] = kHexDigits[addr[i] & 15];
        if (i != 5) out[i*3+2] = ':';
    }
    out[17] = '\0';
}
}
