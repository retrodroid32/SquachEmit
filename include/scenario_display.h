#pragma once
#include "scenarios.h"
#include <cstdio>
#include <cstring>

// Human-facing synthetic fixture/device name. Stable case IDs remain unchanged
// for serial RUN, TRUTH, regression fixtures and CSV.
// Never interpret a descriptive name as proof of actual hardware identity.
// OUI-only fixtures: NO REMOTE ID is transmitted by those vendor beacons.
inline bool sqeStarts(const char* s,const char* prefix){
  return s && prefix && std::strncmp(s,prefix,std::strlen(prefix))==0;
}
inline void sqeName(const char* s,char* out,size_t cap){
  if(cap)std::snprintf(out,cap,"%s",s?s:"");
}
inline void sqeDescriptionHead(const char* s,char* out,size_t cap){
  if(!cap)return;
  const char* end=s?std::strstr(s," | "):nullptr;
  const size_t n=end?static_cast<size_t>(end-s):(s?std::strlen(s):0);
  std::snprintf(out,cap,"%.*s",static_cast<int>(n),s?s:"");
}
// Vendor-prefix (OUI) cases: "Wyze camera D03F27" rather than
// "Wyze upstream v1.50 OUI D03F27". Vendor first, a plain type word, then
// the prefix that tells the cases apart. Returns false if the description
// does not follow the "<vendor> ... OUI <hex>" pattern.
inline bool sqeOuiFriendlyName(const Scenario& s,char* out,size_t cap){
  const char* id=s.id?s.id:"";
  const char* type=sqeStarts(id,"V150-OUI-")?id+9:sqeStarts(id,"FORK-OUI-")?id+9:nullptr;
  if(!type||!s.description)return false;
  char head[96]={0};
  sqeDescriptionHead(s.description,head,sizeof(head));
  const char* oui=std::strstr(head,"OUI ");
  if(!oui)return false;
  const char* hex=oui+4;
  // Vendor ends where the provenance wording starts.
  size_t vendorLen=std::strlen(head);
  const char* cuts[]={" upstream v1.50"," upstream v1.52"," upstream v1.54",
    " v1.50"," v1.52"," v1.54"," fork-only"};
  for(const char* cut:cuts){
    const char* at=std::strstr(head,cut);
    if(at&&(size_t)(at-head)<vendorLen)vendorLen=(size_t)(at-head);
  }
  struct Word{const char* key;const char* word;};
  static const Word words[]={{"ALPR-","plate reader"},{"AXON-","police gear"},
    {"CAMERA-","camera"},{"DRONE-","drone"},{"FLOCK-","ALPR"},{"HACKER-","hacker tool"},
    {"LISTENER-","speaker"},{"META-","glasses"},{"RAVEN-","gunshot sensor"},
    {"RECORDER-","recorder"},{"RING-","camera"},{"SKIMMER-","module"}};
  const char* word="device";
  for(const Word& w:words)if(sqeStarts(type,w.key)){word=w.word;break;}
  std::snprintf(out,cap,"%.*s %s %s",(int)vendorLen,head,word,hex);
  return true;
}

inline void scenarioDeviceName(const Scenario& s,char* out,size_t cap){
  if(!out||!cap)return;
  const char* id=s.id?s.id:"";
  const char* name=nullptr;
  if(sqeOuiFriendlyName(s,out,cap))return;
  if(sqeStarts(id,"V150-")||sqeStarts(id,"FORK-OUI-")){
    // Explicit synthetic ID becomes a human-facing vendor/test label,
    // without presenting it as a physical authentic device.
    sqeDescriptionHead(s.description,out,cap);return;
  }
  if(sqeStarts(id,"OUI-")||sqeStarts(id,"RID-DJI-")||
     sqeStarts(id,"RID-WIFI-DJI-")){
    sqeDescriptionHead(s.description,out,cap);return;
  }
  if(sqeStarts(id,"RID-AUTEL-")){
    if(std::strstr(id,"EVOMAX"))name="Autel EVO Max";
    else if(std::strstr(id,"EVOLITE"))name="Autel EVO Lite";
    else name="Autel EVO II";
  }else if(sqeStarts(id,"RID-PARROT-")||std::strcmp(id,"RID-WIFI-PARROT")==0){
    name=std::strstr(id,"ANAFIUSA")?"Parrot ANAFI USA":"Parrot ANAFI";
  }else if(sqeStarts(id,"RID-")||std::strcmp(id,"BLE-DRONE")==0){
    name="OpenDroneID";
  }else if(std::strcmp(id,"BLE-HACKER-BISCUIT")==0){
    name="Biscuit wardriver";
  }else if(std::strstr(id,"WARDRIVE")||std::strstr(id,"IOSESP")||
           std::strstr(id,"WDBRIDGE")||std::strstr(id,"WDLINKED")){
    name="WardriveESP / GhostESP";
  }else if(sqeStarts(id,"BLE-HACKER-")||std::strcmp(id,"BLE-NEG-FLIP-MFG")==0){
    name="Flipper Zero";
  }else if(sqeStarts(id,"WIFI-HACKER-PAGER")||sqeStarts(id,"WIFI-NEG-PAGER")){
    name="Wi-Fi Pineapple Pager";
  }else if(std::strcmp(id,"WIFI-HACKER-PINE")==0){
    name="Wi-Fi Pineapple";
  }else if(std::strcmp(id,"WIFI-HACKER-PWN")==0){
    name="ESP Deauther";
  }else if(std::strcmp(id,"WIFI-HACKER-PWNAGOTCHI")==0){
    name="Pwnagotchi";
  }else if(std::strcmp(id,"WIFI-HACKER-EVILTWIN")==0){
    name="Evil Twin AP";
  }else if(std::strcmp(id,"WIFI-HACKER-DEAUTH")==0){
    name="Deauth Burst";
  }else if(sqeStarts(id,"BLE-FLOCK-")||sqeStarts(id,"WIFI-FLOCK")||
           std::strcmp(id,"BLE-NEG-BARE9")==0){
    name="Flock Safety";
  }else if(std::strcmp(id,"BLE-NEG-PENGUIN-9")==0){
    name="Flock Penguin";
  }else if(std::strcmp(id,"WIFI-NEG-FLOCKHART")==0){
    name="Flock Safety control";
  }else if(sqeStarts(id,"BLE-CAMERA-")){
    name=std::strstr(id,"ARLO")?"Arlo camera (BLE ID)":
         std::strstr(id,"HIKVISION")?"Hikvision camera (BLE ID)":
         std::strstr(id,"VERKADA")?"Verkada camera (BLE ID)":
         std::strstr(id,"GOPRO")?"GoPro camera (BLE ID)":
         std::strstr(id,"INSTA360")?"Insta360 camera (BLE ID)":
         std::strstr(id,"AXIS")?"Axis camera (BLE ID)":
         std::strstr(id,"YI")?"Yi camera (BLE ID)":"Camera (BLE ID)";
  }else if(std::strcmp(id,"BLE-RECORDER-PLAUD")==0){
    name="PLAUD voice recorder";
  }else if(std::strcmp(id,"BLE-META-HEYCYAN")==0){
    name="HeyCyan camera glasses";
  }else if(sqeStarts(id,"BLE-META-")){
    name=std::strstr(id,"LUXOTTICA")?"Ray-Ban / Luxottica":
         std::strstr(id,"SNAP")?"Snap Spectacles":
         std::strstr(id,"UUID")?"Ray-Ban Meta":"Meta";
  }else if(std::strcmp(id,"BLE-NEG-META-ADJ")==0){
    name="Ray-Ban Meta control";
  }else if(std::strcmp(id,"BLE-NEG-SNAP-ADJ")==0){
    name="Snap Spectacles control";
  }else if(sqeStarts(id,"BLE-RAVEN")||sqeStarts(id,"BLE-NEG-RAVEN")){
    name="Raven";
  }else if(sqeStarts(id,"BLE-AIRTAG")){
    name="Apple AirTag";
  }else if(sqeStarts(id,"BLE-SAMSUNG")){
    name="Samsung SmartTag";
  }else if(sqeStarts(id,"BLE-TILE")){
    name="Tile Tracker";
  }else if(sqeStarts(id,"BLE-TRACK")){
    name="Pebblebee Tracker";
  }else if(std::strcmp(id,"BLE-GOOGLE-SVCDATA")==0){
    name="Google Tracker";
  }else if(std::strcmp(id,"BLE-GOOGLE")==0){
    name="Eddystone / Google control";
  }else if(sqeStarts(id,"BLE-IBEACON")||sqeStarts(id,"BLE-NEG-IBEACON")){
    name="Apple iBeacon";
  }else if(std::strcmp(id,"BLE-NEG-APPLE")==0){
    name="Apple Find My control";
  }else if(std::strcmp(id,"BLE-NEG-DRONE-UUID")==0){
    name="OpenDroneID control";
  }else if(sqeStarts(id,"BLE-AXON-GAP")){
    name="LE equipment (name guess)";
  }else if(std::strcmp(id,"BLE-AXON-BODYWORN")==0){
    name="Utility BodyWorn";
  }else if(sqeStarts(id,"BLE-AXON")||sqeStarts(id,"WIFI-AXON")||
           sqeStarts(id,"WIFI-NEG-AXON")){
    name="Axon Body Camera";
  }else if(sqeStarts(id,"BLE-SKIM")||sqeStarts(id,"FORK-BLE-SKIM-")||
           std::strcmp(id,"BLE-NEG-JDY16-EXTRA")==0){
    name=s.text?s.text:"Bluetooth Serial Module";
  }else if(sqeStarts(id,"BLE-NEG-UUID")||sqeStarts(id,"BLE-NEG-NAME")){
    name="Generic BLE device";
  }else if(sqeStarts(id,"WIFI-NEG")){
    name="Generic Wi-Fi AP";
  }
  // Strictly fail visible rather than disguising future uncatalogued cases
  // as a concrete brand; CI enumerates every production case.
  sqeName(name?name:"UNMAPPED DEVICE",out,cap);
}
