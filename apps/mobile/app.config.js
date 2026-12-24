/**
 * The app carries the version of the release that ships it. Android refuses an update whose
 * number did not grow, so the number is read from the version: 0.13.2 is 13002.
 *
 * POSTDOT_GOOGLE_SERVICES is the path of the google-services.json of a Firebase project. Without
 * it the app runs all the same, and only hears of a notification while it is open.
 */
module.exports = ({ config: base }) => {
    const googleServicesFile = process.env.POSTDOT_GOOGLE_SERVICES
    const config = googleServicesFile
        ? { ...base, android: { ...base.android, googleServicesFile } }
        : base
    const version = process.env.POSTDOT_APP_VERSION
    if (!version) return config
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
    if (match === null) throw new Error(`Not a version the app can carry: ${version}`)
    const [major, minor, patch] = match.slice(1).map(Number)
    return {
        ...config,
        version,
        android: { ...config.android, versionCode: major * 1_000_000 + minor * 1_000 + patch },
    }
}
