require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'postdot-push'
  s.version        = package['version']
  s.summary        = 'Encrypted mobile push keychain and token capture (ADR-115)'
  s.description    = package['description']
  s.license        = package['license']
  s.author         = 'Postdot'
  s.homepage       = 'https://postdot.app'
  s.platforms      = {
    :ios => '15.1'
  }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
