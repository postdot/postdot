const fs = require('node:fs')
const path = require('node:path')

const {
    withAndroidManifest,
    withEntitlementsPlist,
    withXcodeProject,
} = require('@expo/config-plugins')

/**
 * Postdot push plugin (ADR-115 review High 1).
 *
 * - iOS: adds the shared keychain access group the notification service
 *   extension reads the device key from, plus the APS environment.
 * - Android: declares PostdotFirebaseMessagingService for FCM data
 *   messages and turns Auto Backup off, so device keys and tokens in
 *   encrypted preferences are never copied off the device.
 * - Copies the notification service extension source into the generated
 *   ios/ tree and references it in the Xcode project. Creating the app
 *   extension target itself is a manual Xcode step (see
 *   native/README.md): the extension needs its own target, bundle id and
 *   App Groups-free keychain entitlement, which prebuild cannot invent
 *   without the Apple account details.
 */
function withPostdotPush(config, props = {}) {
    const accessGroup = props.accessGroup ?? 'app.postdot.mobile.shared'
    const apsEnvironment = props.apsEnvironment ?? 'production'

    config = withEntitlementsPlist(config, entitlementsConfig => {
        entitlementsConfig.modResults['keychain-access-group'] = [accessGroup]
        entitlementsConfig.modResults['aps-environment'] = apsEnvironment
        return entitlementsConfig
    })

    config = withAndroidManifest(config, manifestConfig => {
        const manifest = manifestConfig.modResults
        const application = manifest.manifest.application?.[0]
        if (application !== undefined) {
            application.$['android:allowBackup'] = 'false'
            application.service = application.service ?? []
            const alreadyDeclared = application.service.some(
                service =>
                    service.$?.['android:name'] ===
                    'app.postdot.mobile.push.PostdotFirebaseMessagingService'
            )
            if (!alreadyDeclared) {
                application.service.push({
                    $: {
                        'android:name': 'app.postdot.mobile.push.PostdotFirebaseMessagingService',
                        'android:exported': 'false',
                    },
                    'intent-filter': [
                        {
                            action: [
                                {
                                    $: {
                                        'android:name': 'com.google.firebase.MESSAGING_EVENT',
                                    },
                                },
                            ],
                        },
                    ],
                })
            }
        }
        return manifestConfig
    })

    config = withXcodeProject(config, xcodeConfig => {
        const projectRoot = xcodeConfig.modRequest.projectRoot
        const iosRoot = path.join(projectRoot, 'ios')
        const source = path.join(projectRoot, 'native', 'PostdotNotificationService.swift')
        const destinationDir = path.join(iosRoot, 'PostdotPushNSE')
        if (fs.existsSync(source)) {
            fs.mkdirSync(destinationDir, { recursive: true })
            fs.copyFileSync(source, path.join(destinationDir, 'PostdotNotificationService.swift'))
            const project = xcodeConfig.modResults
            project.addSourceFile(
                'PostdotPushNSE/PostdotNotificationService.swift',
                null,
                'SOURCE_ROOT'
            )
        }
        return xcodeConfig
    })

    return config
}

module.exports = withPostdotPush
module.exports.default = withPostdotPush
