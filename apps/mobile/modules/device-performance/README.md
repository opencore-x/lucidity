# Device performance diagnostics

Room health and sent incident reports sample system thermal state and Low Power Mode every five seconds while a chat is mounted and the app is active. The shared meter retains the latest successful reading and its age, the worst sampled thermal state since Reset, and the last 30 observed changes. Short transitions between samples can be missed. This is one app-wide measurement window, not a separate history for each repository.

iOS reads `ProcessInfo.thermalState` and `isLowPowerModeEnabled`. Android reads `PowerManager.currentThermalStatus` on API 29+ and `isPowerSaveMode`; older Android versions report unknown thermal state. These are the system's heat/throttling categories, not a Celsius temperature or proof of which component caused heating. No battery-temperature value is substituted for phone temperature.

The optional Expo module needs a new native binary. Existing binaries keep working and report unavailable rather than nominal. The runtime versions in `app.config.ts` separate the new binary from older OTA updates; the marketing version still belongs to the release commit. Nothing here installs or publishes a phone build.

Frame sampling stops on inactive/background and starts with a fresh baseline on foreground, so time spent locked is not counted as a frozen JS frame. Real long frames while active remain in the readings. React subtree render timing and orb painting are separate timers; neither is a CPU or energy measurement.

Validation: the JS regressions exercise cooling after a thermal peak, stale/failed reads, unknown and unavailable native data, bounded history, Reset, and foreground/background timing. Native autolinking must discover DevicePerformance on both platforms. Phone comparisons at 20, 100 and 300 messages, native bridge execution and thermal changes on physical hardware still require a new binary; simulator or desktop measurements cannot establish reduced phone heating.
