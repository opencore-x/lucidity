import ExpoModulesCore

public class DevicePerformanceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DevicePerformance")
    Function("getSnapshot") { DevicePerformanceSnapshot.read() }
  }
}
