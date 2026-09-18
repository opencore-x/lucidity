Pod::Spec.new do |s|
  s.name           = 'ICloudVault'
  s.version        = '1.0.0'
  s.summary        = 'Lucidity personal iCloud document vault'
  s.description    = 'Coordinated file access to the user-owned iCloud vault.'
  s.author         = ''
  s.homepage       = 'https://lucidity.my'
  s.platforms      = {
    :ios => '17.0'
  }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version = '5.9'

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
