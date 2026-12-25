#pragma once
// Firmware identity shown on boot, by the VERSION serial command and on the
// CYD Firmware screen, so an operator can tell exactly which build is on a
// board without a serial monitor.
//
// SQE_BUILD_SHA is injected by CI as an unquoted 40-hex token
// (-DSQE_BUILD_SHA=<git sha>). Local builds have no commit and report "local".

// 459-case detection suite with SquashMesh + STX and the Wi-Fi manager.
#define SQE_FIRMWARE_VERSION "v1.3.0"

#define SQE_STR_INNER(x) #x
#define SQE_STR(x) SQE_STR_INNER(x)
#if defined(SQE_BUILD_SHA)
#define SQE_BUILD_SHA_TEXT SQE_STR(SQE_BUILD_SHA)
#else
#define SQE_BUILD_SHA_TEXT "local"
#endif

// First 8 characters of the build SHA (or "local") for compact displays.
inline void sqeShortSha(char out[9]) {
  const char* s = SQE_BUILD_SHA_TEXT;
  unsigned i = 0;
  for (; i < 8 && s[i]; ++i) out[i] = s[i];
  out[i] = '\0';
}
