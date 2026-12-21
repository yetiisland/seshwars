#!/usr/bin/env ruby
# Adds a Notification Service Extension target to ios/App/App.xcodeproj
# Usage: ruby scripts/add_nse_target.rb

require 'xcodeproj'

PROJECT_PATH   = File.join(__dir__, '..', 'ios', 'App', 'App.xcodeproj')
NSE_NAME       = 'NotificationService'
NSE_DIR        = File.join(__dir__, '..', 'ios', 'App', NSE_NAME)
BUNDLE_ID      = 'com.seshwars.app.NotificationService'
TEAM_ID        = 'H8352UJXWA'
DEPLOY_TARGET  = '15.0'
SWIFT_VERSION  = '5.0'

project = Xcodeproj::Project.open(PROJECT_PATH)

# ── Skip if already added ─────────────────────────────────────────────────────
if project.targets.any? { |t| t.name == NSE_NAME }
  puts "Target '#{NSE_NAME}' already exists — nothing to do."
  exit 0
end

# ── Find the main App target ──────────────────────────────────────────────────
app_target = project.targets.find { |t| t.name == 'App' }
abort 'Could not find App target.' unless app_target

# ── Create source directory and file on disk ──────────────────────────────────
FileUtils.mkdir_p(NSE_DIR) unless Dir.exist?(NSE_DIR)

swift_path = File.join(NSE_DIR, 'NotificationService.swift')
unless File.exist?(swift_path)
  puts 'NotificationService.swift already on disk.' if File.exist?(swift_path)
end

# ── Create the NSE target ─────────────────────────────────────────────────────
nse_target = project.new_target(
  :app_extension,
  NSE_NAME,
  :ios,
  DEPLOY_TARGET,
  project.products_group,
  :swift
)

# ── Configure build settings ──────────────────────────────────────────────────
[nse_target.build_configuration_list.build_configurations].flatten.each do |config|
  s = config.build_settings
  s['PRODUCT_NAME']              = NSE_NAME
  s['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID
  s['DEVELOPMENT_TEAM']          = TEAM_ID
  s['IPHONEOS_DEPLOYMENT_TARGET']= DEPLOY_TARGET
  s['SWIFT_VERSION']             = SWIFT_VERSION
  s['INFOPLIST_FILE']            = "#{NSE_NAME}/Info.plist"
  s['TARGETED_DEVICE_FAMILY']    = '1,2'
  s['CODE_SIGN_STYLE']           = 'Automatic'
  s['SKIP_INSTALL']              = 'YES'
end

# ── Add source file reference to the project ──────────────────────────────────
nse_group = project.main_group.find_subpath(NSE_NAME, true)
nse_group.path = NSE_NAME
swift_ref = nse_group.new_file("#{NSE_NAME}/NotificationService.swift")
swift_ref.path       = 'NotificationService.swift'
swift_ref.source_tree = '<group>'

nse_target.source_build_phase.add_file_reference(swift_ref)

# ── Create Info.plist ─────────────────────────────────────────────────────────
plist_path = File.join(NSE_DIR, 'Info.plist')
unless File.exist?(plist_path)
  File.write(plist_path, <<~PLIST)
    <?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
    <plist version="1.0">
    <dict>
      <key>CFBundleDevelopmentRegion</key>
      <string>$(DEVELOPMENT_LANGUAGE)</string>
      <key>CFBundleDisplayName</key>
      <string>NotificationService</string>
      <key>CFBundleExecutable</key>
      <string>$(EXECUTABLE_NAME)</string>
      <key>CFBundleIdentifier</key>
      <string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
      <key>CFBundleInfoDictionaryVersion</key>
      <string>6.0</string>
      <key>CFBundleName</key>
      <string>$(PRODUCT_NAME)</string>
      <key>CFBundlePackageType</key>
      <string>XPC!</string>
      <key>CFBundleShortVersionString</key>
      <string>1.0</string>
      <key>CFBundleVersion</key>
      <string>1</string>
      <key>NSExtension</key>
      <dict>
        <key>NSExtensionPointIdentifier</key>
        <string>com.apple.usernotifications.service</string>
        <key>NSExtensionPrincipalClass</key>
        <string>$(PRODUCT_MODULE_NAME).NotificationService</string>
      </dict>
    </dict>
    </plist>
  PLIST
end

# Add Info.plist reference to the group
plist_ref = nse_group.new_file("#{NSE_NAME}/Info.plist")
plist_ref.path        = 'Info.plist'
plist_ref.source_tree = '<group>'
# (Info.plist is not added to compile sources; it is handled via INFOPLIST_FILE build setting)

# ── Embed App Extensions build phase in App target ────────────────────────────
embed_phase = app_target.build_phases.find { |p| p.is_a?(Xcodeproj::Project::Object::PBXCopyFilesBuildPhase) && p.name == 'Embed App Extensions' }
unless embed_phase
  embed_phase = project.new(Xcodeproj::Project::Object::PBXCopyFilesBuildPhase)
  embed_phase.name = 'Embed App Extensions'
  embed_phase.symbol_dst_subfolder_spec = :plug_ins  # 13 = PlugIns (App Extensions)
  app_target.build_phases << embed_phase
end

# Add NSE product to embed phase
nse_product = nse_target.product_reference
unless embed_phase.files_references.include?(nse_product)
  build_file = project.new(Xcodeproj::Project::Object::PBXBuildFile)
  build_file.file_ref = nse_product
  build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
  embed_phase.files << build_file
end

# ── Save ──────────────────────────────────────────────────────────────────────
project.save
puts "Done. Target '#{NSE_NAME}' added to #{PROJECT_PATH}"
