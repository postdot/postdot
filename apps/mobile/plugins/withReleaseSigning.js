const { withAppBuildGradle } = require('@expo/config-plugins')

/**
 * Signs the release build with the key named by the environment, and with the debug key when
 * there is none, so anyone can build the app and only the release workflow can build an update
 * that Android accepts over the published one.
 */
module.exports = function withReleaseSigning(config) {
    return withAppBuildGradle(config, gradle => {
        gradle.modResults.contents = signRelease(gradle.modResults.contents)
        return gradle
    })
}

const KEYSTORE = 'POSTDOT_ANDROID_KEYSTORE'

function signRelease(contents) {
    if (contents.includes(KEYSTORE)) return contents
    const configs = 'signingConfigs {\n'
    const release = /(release \{[^}]*?signingConfig )signingConfigs\.debug/
    if (!contents.includes(configs) || !release.test(contents)) {
        throw new Error('The Android template changed: review plugins/withReleaseSigning.js.')
    }
    return contents
        .replace(
            configs,
            `${configs}        release {
            if (System.getenv('${KEYSTORE}')) {
                storeFile file(System.getenv('${KEYSTORE}'))
                storePassword System.getenv('POSTDOT_ANDROID_KEYSTORE_PASSWORD')
                keyAlias 'postdot'
                keyPassword System.getenv('POSTDOT_ANDROID_KEYSTORE_PASSWORD')
            }
        }
`
        )
        .replace(
            release,
            `$1System.getenv('${KEYSTORE}') ? signingConfigs.release : signingConfigs.debug`
        )
}

module.exports.signRelease = signRelease
