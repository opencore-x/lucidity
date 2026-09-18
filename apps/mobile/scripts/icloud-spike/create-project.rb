require 'xcodeproj'
require 'fileutils'

mobile_root = File.expand_path('../..', __dir__)
output = ARGV.fetch(0)
FileUtils.mkdir_p(output)
project = Xcodeproj::Project.new(File.join(output, 'VaultProbe.xcodeproj'))
target = project.new_target(:application, 'VaultProbe', :ios, '17.0')
group = project.main_group.new_group('Sources')
[
  File.join(__dir__, 'ProbeApp.swift'),
  File.join(mobile_root, 'modules/icloud-vault/ios/VaultFiles.swift'),
  File.join(mobile_root, 'modules/icloud-vault/ios/VaultMetadata.swift'),
].each { |file| target.source_build_phase.add_file_reference(group.new_file(file)) }

Xcodeproj::Plist.write_to_path({
  'com.apple.developer.icloud-container-identifiers' => ['iCloud.my.lucidity'],
  'com.apple.developer.ubiquity-container-identifiers' => ['iCloud.my.lucidity'],
  'com.apple.developer.icloud-services' => ['CloudDocuments'],
}, File.join(output, 'VaultProbe.entitlements'))
Xcodeproj::Plist.write_to_path({
  'CFBundleExecutable' => '$(EXECUTABLE_NAME)',
  'CFBundleIdentifier' => '$(PRODUCT_BUNDLE_IDENTIFIER)',
  'CFBundleName' => 'Lucidity Vault Proof',
  'CFBundlePackageType' => 'APPL',
  'CFBundleShortVersionString' => '1.0',
  'CFBundleVersion' => '1',
  'UILaunchScreen' => {},
  'NSUbiquitousContainers' => {
    'iCloud.my.lucidity' => {
      'NSUbiquitousContainerName' => 'Lucidity',
      'NSUbiquitousContainerIsDocumentScopePublic' => true,
      'NSUbiquitousContainerSupportedFolderLevels' => 'Any',
    },
  },
}, File.join(output, 'Info.plist'))

target.build_configurations.each do |configuration|
  configuration.build_settings.merge!({
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.lucidity.app.vault-proof',
    'DEVELOPMENT_TEAM' => 'H4JB3X394X',
    'CODE_SIGN_STYLE' => 'Automatic',
    'CODE_SIGN_ENTITLEMENTS' => 'VaultProbe.entitlements',
    'INFOPLIST_FILE' => 'Info.plist',
    'SWIFT_VERSION' => '5.0',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'ENABLE_USER_SCRIPT_SANDBOXING' => 'YES',
  })
end
project.root_object.attributes['TargetAttributes'] = {
  target.uuid => { 'SystemCapabilities' => { 'com.apple.iCloud' => { 'enabled' => 1 } } },
}
project.save
puts File.join(output, 'VaultProbe.xcodeproj')
