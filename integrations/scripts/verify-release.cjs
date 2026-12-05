const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')

const identities = new Map([
    [resolve(__dirname, '../cli'), '@postdot/cli'],
    [resolve(__dirname, '../n8n'), '@postdot/n8n-nodes-postdot'],
])
function verifyIdentity(environment = process.env) {
    if (
        environment.GITHUB_ACTIONS !== 'true' ||
        environment.GITHUB_REPOSITORY !== 'postdot/postdot' ||
        environment.GITHUB_REF !== 'refs/heads/main' ||
        environment.GITHUB_WORKFLOW_REF !==
            'postdot/postdot/.github/workflows/npm-publish.yml@refs/heads/main' ||
        !environment.ACTIONS_ID_TOKEN_REQUEST_URL ||
        !environment.ACTIONS_ID_TOKEN_REQUEST_TOKEN
    )
        throw new Error('Publish only through postdot/postdot npm-publish.yml on main')
}
// Stable 0.x releases only (ADR-093). Every package publishes under `latest`, so a
// prerelease would reach every unpinned install; publishing one again needs its own
// dist-tag first. Ranges, tags, build metadata and leading zeros are refused.
const releaseVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
function isReleaseVersion(version) {
    return typeof version === 'string' && releaseVersion.test(version)
}
function verifyMetadata(directory) {
    const pkg = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'))
    if (
        pkg.name !== identities.get(resolve(directory)) ||
        pkg.private ||
        pkg.publishConfig?.access !== 'public' ||
        pkg.publishConfig.registry !== 'https://registry.npmjs.org' ||
        !pkg.publishConfig.provenance
    )
        throw new Error('Unexpected package identity, visibility, registry or provenance')
    if (!isReleaseVersion(pkg.version) || pkg.publishConfig.tag !== 'latest')
        throw new Error('Only an exact stable version (such as 0.1.0) is released, under "latest"')
    return pkg
}
function verifyPackage(directory, environment = process.env) {
    verifyIdentity(environment)
    const pkg = verifyMetadata(directory)
    if (!['release', 'bootstrap-cli'].includes(environment.POSTDOT_NPM_RELEASE_MODE ?? 'release'))
        throw new Error('Unknown release mode')
    if (environment.POSTDOT_NPM_RELEASE_MODE === 'bootstrap-cli') {
        if (
            pkg.name !== '@postdot/cli' ||
            environment.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
            !environment.NODE_AUTH_TOKEN
        )
            throw new Error(
                'Initial staging requires an explicit CLI-only dispatch and temporary credential'
            )
    } else if (
        environment.NODE_AUTH_TOKEN ||
        environment.NPM_TOKEN ||
        environment.CLI_NPM_STAGE_TOKEN
    ) {
        throw new Error('Routine releases use OIDC only; token fallback is forbidden')
    }
    return pkg
}
module.exports = { isReleaseVersion, verifyIdentity, verifyPackage, verifyMetadata }
