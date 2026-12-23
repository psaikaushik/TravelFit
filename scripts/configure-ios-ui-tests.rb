# Generate a disposable Xcode UI target and shared scheme in the CI checkout.
require 'xcodeproj'

abort "Usage: #{$PROGRAM_NAME} [--simulator]" unless ARGV.empty? || ARGV == ['--simulator']

project_path = File.expand_path('../ios/TravelFit.xcodeproj', __dir__)
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |target| target.name == 'TravelFit' }
abort 'TravelFit application target is missing' unless app

if ARGV == ['--simulator']
  simulator_entitlements = 'TravelFitSimulator.entitlements'
  unless File.file?(File.join(File.dirname(project_path), simulator_entitlements))
    abort 'Run scripts/configure-ios-simulator-fixtures.py first.'
  end

  # Only the disposable simulator host may enable the demo JavaScript fixture.
  guard_path = 'TravelFitUITests/TravelFitSimulatorGuard.m'
  guard = project.main_group.files.find { |file| file.path == guard_path }
  guard ||= project.main_group.new_file(guard_path)
  app.source_build_phase.add_file_reference(guard, true)

  # Xcode embeds these as simulated entitlements and signs the host app separately.
  app.build_configurations.each do |configuration|
    configuration.build_settings.merge!(
      'CODE_SIGN_ENTITLEMENTS[sdk=iphonesimulator*]' => simulator_entitlements,
      'CODE_SIGN_IDENTITY[sdk=iphonesimulator*]' => '-',
      'CODE_SIGN_STYLE[sdk=iphonesimulator*]' => 'Manual',
      'DEVELOPMENT_TEAM[sdk=iphonesimulator*]' => '',
      'PROVISIONING_PROFILE[sdk=iphonesimulator*]' => '',
      'PROVISIONING_PROFILE_SPECIFIER[sdk=iphonesimulator*]' => ''
    )
  end
end

test_target_name = 'TravelFitUITests'
test_source = 'TravelFitUITests/TravelFitUITests.swift'
abort "Missing #{test_source}" unless File.file?(File.join(File.dirname(project_path), test_source))

deployment_target = app.build_settings('Release').fetch('IPHONEOS_DEPLOYMENT_TARGET')
test_target = project.targets.find { |target| target.name == test_target_name }
test_target ||= project.new_target(:ui_test_bundle, test_target_name, :ios, deployment_target, nil, :swift)
source = project.main_group.files.find { |file| file.path == test_source }
source ||= project.main_group.new_file(test_source)
sources = test_target.source_build_phase
sources.add_file_reference(source) unless sources.files_references.include?(source)
test_target.add_dependency(app)

test_target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.travelfit.app.uitests',
    'PRODUCT_NAME' => test_target_name,
    'EXECUTABLE_NAME' => '$(PRODUCT_NAME)',
    'WRAPPER_EXTENSION' => 'xctest',
    'SWIFT_VERSION' => '5.0',
    'TARGETED_DEVICE_FAMILY' => '1',
    'TEST_TARGET_NAME' => app.name
  )
  team = app.build_settings(configuration.name)['DEVELOPMENT_TEAM']
  configuration.build_settings['DEVELOPMENT_TEAM'] = team if team
end

target_attributes = project.root_object.attributes['TargetAttributes'] ||= {}
target_attributes[test_target.uuid] = { 'TestTargetID' => app.uuid }
project.save

%w[TravelFitSimulatorE2E TravelFitDeviceE2E].each do |name|
  scheme = Xcodeproj::XCScheme.new
  scheme.configure_with_targets(app, test_target, launch_target: true)
  scheme.test_action.build_configuration = 'Release'
  scheme.test_action.add_macro_expansion(Xcodeproj::XCScheme::MacroExpansion.new(app))
  scheme.save_as(project_path, name, true)
  puts "Configured #{name} with #{test_target_name}"
end
