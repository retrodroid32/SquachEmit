#include "../include/identity.h"
#include <assert.h>
#include <stdio.h>
#include <set>
#include <string>

static std::string mac(uint64_t chip, size_t index, SquachIdentity::Radio type) {
    uint8_t bytes[6];
    char output[18];
    SquachIdentity::derive(chip,index,type,bytes);
    SquachIdentity::text(bytes,output);
    if (type == SquachIdentity::Radio::Wifi) {
        assert(bytes[0] == 0x02);
        assert((bytes[0] & 1) == 0); // unicast
        assert((bytes[0] & 2) == 2); // locally administered
    } else {
        assert((bytes[0] & 0xC0) == 0xC0); // BLE static random
    }
    return output;
}
int main() {
    // Same packing as ESP.getEfuseMac(): mac[0] in bits 0..7.
    // A and B are one batch: same OUI 24:0A:C4 and mac[3], different NIC tail.
    const uint8_t macs[][6]={{0x24,0x0A,0xC4,0x12,0x34,0x56},
                             {0x24,0x0A,0xC4,0x12,0x99,0x01},
                             {0x24,0x0A,0xC4,0x12,0x34,0x57},
                             {0xAC,0x67,0xB2,0x55,0x12,0xEF}};
    uint64_t boards[4]={};
    for (size_t b=0;b<4;++b)
        for (unsigned j=0;j<6;++j) boards[b]|=(uint64_t)macs[b][j]<<(8*j);
    std::set<std::string> unique;
    for (auto chip:boards) {
        for (size_t i=0;i<1024;++i) {
            const auto ble=mac(chip,i,SquachIdentity::Radio::Ble);
            const auto wifi=mac(chip,i,SquachIdentity::Radio::Wifi);
            assert(ble==mac(chip,i,SquachIdentity::Radio::Ble));
            assert(wifi==mac(chip,i,SquachIdentity::Radio::Wifi));
            assert(ble!=wifi);
            assert(unique.insert(ble).second);
            assert(unique.insert(wifi).second);
        }
    }
    assert(unique.size()==4u*1024u*2u);
    // Layout: 02 : mac[2]^hi(index+1) : mac[3] mac[4] mac[5] : lo(index+1)
    assert(mac(boards[0],0,SquachIdentity::Radio::Wifi)=="02:C4:12:34:56:01");
    assert(mac(boards[0],255,SquachIdentity::Radio::Wifi)=="02:C5:12:34:56:00");
    assert(mac(boards[0],0,SquachIdentity::Radio::Ble)=="C2:C4:12:34:56:01");
    // A 24-bit vendor prefix keeps out[3..5]: batch boards must still differ.
    uint8_t a[6],b[6];
    SquachIdentity::derive(boards[0],7,SquachIdentity::Radio::Wifi,a);
    SquachIdentity::derive(boards[1],7,SquachIdentity::Radio::Wifi,b);
    assert(a[3]!=b[3]||a[4]!=b[4]);
    puts("Static BLE and LAA WiFi MACs: unique per case and across same-batch boards, stable on rerun");
}
