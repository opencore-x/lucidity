require 'fileutils'
require 'xcodeproj'

output = File.expand_path(ARGV.fetch(0))
FileUtils.mkdir_p(output)
files = {
  'CodeSelectableTextBody.swift' => '../../modules/composer-keyboard/ios/CodeSelectableTextBody.swift',
  'CodeTaskLinkModifier.swift' => '../../modules/composer-keyboard/ios/CodeTaskLinkModifier.swift',
  'SelectionPreview.swift' => 'SelectionPreview.swift',
  'SelectionPreviewTests.swift' => 'SelectionPreviewTests.swift',
}
files.each { |name, path| FileUtils.cp(File.expand_path(path, __dir__), File.join(output, name)) }
font_styles = %w[400Regular 600SemiBold 700Bold 400Regular_Italic 600SemiBold_Italic 700Bold_Italic]
fonts = font_styles.map do |style|
  name = "DMSans_#{style}.ttf"
  asset = "../../node_modules/@expo-google-fonts/dm-sans/#{style}/#{name}"
  FileUtils.cp(File.expand_path(asset, __dir__), output)
  name
end

project = Xcodeproj::Project.new(File.join(output, 'CodeSelectionPreview.xcodeproj'))
app = project.new_target(:application, 'CodeSelectionPreview', :ios, '17.0')
fonts.each { |font| app.resources_build_phase.add_file_reference(project.main_group.new_file(font)) }
tests = project.new_target(:ui_test_bundle, 'CodeSelectionPreviewTests', :ios, '17.0')
tests.add_dependency(app)
project.root_object.attributes['TargetAttributes'] = { tests.uuid => { 'TestTargetID' => app.uuid } }
{ app => files.keys.first(3), tests => [files.keys.last] }.each do |target, sources|
  sources.each do |file|
    target.source_build_phase.add_file_reference(project.main_group.new_file(file))
  end
  target.build_configurations.each do |config|
    config.build_settings.merge!(
      'PRODUCT_BUNDLE_IDENTIFIER' => "my.lucidity.#{target.name.downcase}",
      'GENERATE_INFOPLIST_FILE' => 'YES',
      'CODE_SIGNING_ALLOWED' => 'NO',
      'SWIFT_VERSION' => '5.0',
      'TARGETED_DEVICE_FAMILY' => '1',
    )
    if target == app
      config.build_settings['INFOPLIST_KEY_UILaunchScreen_Generation'] = 'YES'
    else
      config.build_settings['TEST_TARGET_NAME'] = app.name
    end
  end
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.configure_with_targets(app, tests, launch_target: true)
scheme.save_as(project.path, app.name, true)
