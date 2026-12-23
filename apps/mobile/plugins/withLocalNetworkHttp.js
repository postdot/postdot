const { withAndroidManifest } = require('@expo/config-plugins')

/**
 * Lets a release build reach a Postdot at a plain `http://192.168…` address.
 *
 * Android refuses cleartext by default, and its network security config can name hosts but not
 * address ranges, so it cannot say "private networks only". The app says it instead:
 * `server-url.ts` accepts http for loopback, private and `.local` addresses alone, warns before
 * sign-in, and refuses it for a public address. Requests never follow a redirect.
 */
module.exports = function withLocalNetworkHttp(config) {
    return withAndroidManifest(config, manifestConfig => {
        const application = manifestConfig.modResults.manifest.application?.[0]
        if (application !== undefined) application.$['android:usesCleartextTraffic'] = 'true'
        return manifestConfig
    })
}
