require 'xcodeproj'
require 'fileutils'
output = ARGV.fetch(0)
FileUtils.mkdir_p(output)
project = Xcodeproj::Project.new(File.join(output, 'TaskSheetUITests.xcodeproj'))
target = project.new_target(:ui_test_bundle, 'TaskSheetUITests', :ios, '17.0')
target.source_build_phase.add_file_reference(project.main_group.new_file(File.join(__dir__, 'TaskSheetUITests.swift')))
target.build_configurations.each do |config|
  config.build_settings.merge!({ 'PRODUCT_BUNDLE_IDENTIFIER' => 'com.lucidity.task-sheet-ui-tests', 'GENERATE_INFOPLIST_FILE' => 'YES', 'SWIFT_VERSION' => '5.0', 'CODE_SIGNING_ALLOWED' => 'NO', 'TARGETED_DEVICE_FAMILY' => '1,2' })
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(target)
scheme.add_test_target(target)
scheme.test_action.should_use_launch_scheme_args_env = false
scheme.test_action.environment_variables = Xcodeproj::XCScheme::EnvironmentVariables.new([{ key: "TASK_PREVIEW_URL", value: ENV.fetch("TASK_PREVIEW_URL", "localhost:8099"), enabled: true }])
scheme.save_as(project.path, 'TaskSheetUITests', true)
