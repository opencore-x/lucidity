Pod::Spec.new do |s|
  s.name = 'DevicePerformance'
  s.version = '1.0.0'
  s.summary = 'Device thermal and power diagnostics'
  s.description = 'Read-only system state for Lucidity performance reports.'
  s.author = ''
  s.homepage = 'https://lucidity.my'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
