Pod::Spec.new do |s|
  s.name = 'ComposerKeyboard'
  s.version = '1.0.0'
  s.summary = 'Hardware keyboard editing for the Lucidity composer'
  s.description = 'Preserves Enter to send and inserts a newline for Shift+Enter.'
  s.author = ''
  s.homepage = 'https://lucidity.my'
  s.platforms = { :ios => '17.0' }
  s.source = { git: '' }
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoUI'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
