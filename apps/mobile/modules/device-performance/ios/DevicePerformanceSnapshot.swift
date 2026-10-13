import Foundation

enum DevicePerformanceSnapshot {
  static func read() -> [String: Any] {
    let process = ProcessInfo.processInfo
    let thermal: String
    switch process.thermalState {
    case .nominal: thermal = "nominal"
    case .fair: thermal = "fair"
    case .serious: thermal = "serious"
    case .critical: thermal = "critical"
    @unknown default: thermal = "unknown"
    }
    return ["thermalState": thermal, "lowPowerMode": process.isLowPowerModeEnabled]
  }
}
