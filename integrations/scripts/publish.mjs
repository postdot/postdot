import { execFileSync, spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    artifactDirectory,
    changeset,
    checkedPlan,
    packageDirectories,
    registryPackage,
    verifyPackage,
    waitForPublishedReleases,
} from './release-files.mjs'

async function reportOidcExchangeDiagnostics(manifests) {
    const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL
    const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
    if (!requestUrl || !requestToken) return
    try {
        const tokenUrl = new URL(requestUrl)
        tokenUrl.searchParams.append('audience', 'npm:registry.npmjs.org')
        const tokenResponse = await fetch(tokenUrl, {
            headers: {
                Accept: 'application/json',
                Authorization: `Bearer ${requestToken}`,
            },
            signal: AbortSignal.timeout(15_000),
        })
        if (!tokenResponse.ok) {
            console.error(`OIDC ID token request failed with HTTP ${tokenResponse.status}`)
            return
        }
        const { value: idToken } = await tokenResponse.json()
        const [, payloadSegment] = (idToken ?? '').split('.')
        if (payloadSegment) {
            const claims = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'))
            console.error(
                'OIDC JWT claims:',
                JSON.stringify({
                    repository: claims.repository,
                    repository_visibility: claims.repository_visibility,
                    workflow_ref: claims.workflow_ref,
                    job_workflow_ref: claims.job_workflow_ref,
                    ref: claims.ref,
                    event_name: claims.event_name,
                    environment: claims.environment ?? null,
                })
            )
        }
        for (const manifest of manifests) {
            const escapedName = manifest.name.replace('/', '%2f')
            const exchangeUrl = `https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/${escapedName}`
            const exchangeResponse = await fetch(exchangeUrl, {
                method: 'POST',
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${idToken}`,
                },
                signal: AbortSignal.timeout(15_000),
            })
            if (exchangeResponse.ok) {
                console.error(`OIDC token exchange for ${manifest.name}: HTTP 200 OK`)
            } else {
                const body = await exchangeResponse.text()
                console.error(
                    `OIDC token exchange for ${manifest.name}: HTTP ${exchangeResponse.status} — ${body}`
                )
            }
        }
    } catch (diagnosticError) {
        console.error('OIDC diagnostic check failed:', diagnosticError?.message ?? diagnosticError)
    }
}

const manifests = [...packageDirectories.values()].map(directory => verifyPackage(directory))
const planFile = resolve(artifactDirectory, 'publish-plan.json')
const document = checkedPlan(planFile, { packed: true })
const registered = new Map(
    await Promise.all(
        manifests.map(async manifest => [manifest.name, await registryPackage(manifest.name)])
    )
)
const registeredCli = registered.get('@postdot/cli')
const cliReady =
    registeredCli &&
    Object.keys(registeredCli.versions ?? {}).some(version => version !== '0.0.0-stage')
const ready = {
    ...document,
    plan: document.plan
        .map(group =>
            group.filter(
                release =>
                    (release.name !== '@postdot/cli' || cliReady) &&
                    !registered.get(release.name)?.versions?.[release.version]
            )
        )
        .filter(group => group.length),
}
if (!cliReady)
    console.log(
        'CLI awaits initial staging, approval and npm trust setup; n8n releases remain independent'
    )
// Only the set of eligible releases changes. Their verified archive bytes, tags
// and integrity values are preserved; restore the complete review plan afterward.
try {
    writeFileSync(planFile, `${JSON.stringify(ready, null, 2)}\n`)
    changeset(['publish', '--from-pack-dir', artifactDirectory])
} catch (error) {
    await reportOidcExchangeDiagnostics(manifests)
    throw error
} finally {
    writeFileSync(planFile, `${JSON.stringify(document, null, 2)}\n`)
}

// Changesets creates local tags for successful publishes. Wait for the public
// metadata before pushing them, without blocking n8n on initial CLI staging.
// A version npm reports as already published gets no local tag; push the others
// first so one missing tag cannot strand the rest, then require a repair.
const hasTag = tag =>
    spawnSync('git', ['show-ref', '--verify', '--quiet', `refs/tags/${tag}`]).status === 0
const releases = ready.plan.flat()
await waitForPublishedReleases(releases)
const releaseTags = releases.map(({ name, version }) => `${name}@${version}`)
const tagged = releaseTags.filter(hasTag)
if (tagged.length > 0) {
    execFileSync('git', ['push', '--atomic', 'origin', ...tagged.map(tag => `refs/tags/${tag}`)], {
        stdio: 'inherit',
    })
}

// A retry after npm accepted a version cannot infer its publication commit from
// the current checkout. Require a provenance-backed repair if its tag is missing.
const missing = [
    ...releaseTags.filter(tag => !tagged.includes(tag)),
    ...manifests
        .filter(({ name, version }) => registered.get(name)?.versions?.[version])
        .map(({ name, version }) => `${name}@${version}`)
        .filter(tag => !hasTag(tag)),
]
if (missing.length > 0)
    throw new Error(
        `Missing tag ${missing.join(', ')}. Verify npm publication provenance before creating it.`
    )
