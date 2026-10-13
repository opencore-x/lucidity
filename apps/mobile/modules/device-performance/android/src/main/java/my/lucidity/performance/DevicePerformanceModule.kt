package my.lucidity.performance

import android.content.Context
import android.os.Build
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DevicePerformanceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DevicePerformance")
    Function("getSnapshot") {
      val context = checkNotNull(appContext.reactContext)
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      val thermal = if (Build.VERSION.SDK_INT >= 29) {
        when (power.currentThermalStatus) {
          PowerManager.THERMAL_STATUS_NONE -> "nominal"
          PowerManager.THERMAL_STATUS_LIGHT -> "light"
          PowerManager.THERMAL_STATUS_MODERATE -> "moderate"
          PowerManager.THERMAL_STATUS_SEVERE -> "severe"
          PowerManager.THERMAL_STATUS_CRITICAL -> "critical"
          PowerManager.THERMAL_STATUS_EMERGENCY -> "emergency"
          PowerManager.THERMAL_STATUS_SHUTDOWN -> "shutdown"
          else -> "unknown"
        }
      } else "unknown"
      mapOf("thermalState" to thermal, "lowPowerMode" to power.isPowerSaveMode)
    }
  }
}
