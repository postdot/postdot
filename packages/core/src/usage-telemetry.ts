/**
 * The weekly usage pulse (SPEC-023): one small JSON object with coarse buckets and
 * booleans only. There is deliberately no room for names, addresses, URLs, content
 * or identifiers, so the permitted shape is checked field by field.
 */

export const usagePulseSchemaVersion = 1

export const usageCountBuckets = ['0', '1-5', '6-20', '21-100', '100+'] as const

export type UsageCountBucket = (typeof usageCountBuckets)[number]

export type UsageOsKind = 'linux' | 'darwin' | 'windows' | 'other'

export type UsageArchKind = 'arm64' | 'x64' | 'other'

export type UsageDatabaseKind = 'sqlite' | 'postgres'

export type UsageDeploymentKind = 'docker' | 'other'

export interface UsagePulseFeatures {
    readonly email: boolean
    readonly oidc: boolean
    readonly assistant: boolean
}

export interface UsagePulseCounts {
    readonly projects: UsageCountBucket
    readonly members: UsageCountBucket
    readonly publicationsPerWeek: UsageCountBucket
    readonly channelsByPlatform: Readonly<Record<string, UsageCountBucket>>
}

export interface UsagePulse {
    readonly schemaVersion: typeof usagePulseSchemaVersion
    readonly week: string
    readonly nonce: string
    readonly versionFamily: string
    readonly os: UsageOsKind
    readonly arch: UsageArchKind
    readonly databaseKind: UsageDatabaseKind
    readonly deploymentKind: UsageDeploymentKind
    readonly features: UsagePulseFeatures
    readonly labs: Readonly<Record<string, boolean>>
    readonly counts: UsagePulseCounts
}

export interface UsagePulseInput {
    readonly week: string
    readonly nonce: string
    readonly versionFamily: string
    readonly os: UsageOsKind
    readonly arch: UsageArchKind
    readonly databaseKind: UsageDatabaseKind
    readonly deploymentKind: UsageDeploymentKind
    readonly features: UsagePulseFeatures
    readonly labs: Readonly<Record<string, boolean>>
    readonly projects: number
    readonly members: number
    readonly publicationsPerWeek: number
    readonly channelsByPlatform: Readonly<Record<string, number>>
}

export function bucketUsageCount(count: number): UsageCountBucket {
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('Usage counts must be non-negative integers')
    }
    if (count === 0) return '0'
    if (count <= 5) return '1-5'
    if (count <= 20) return '6-20'
    if (count <= 100) return '21-100'
    return '100+'
}

export function isoWeekOf(date: Date): string {
    const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    const weekday = (new Date(day).getUTCDay() + 6) % 7
    const thursday = day + (3 - weekday) * 86_400_000
    const year = new Date(thursday).getUTCFullYear()
    const firstThursday =
        Date.UTC(year, 0, 1) +
        ((4 - new Date(Date.UTC(year, 0, 1)).getUTCDay() + 7) % 7) * 86_400_000
    const week = 1 + Math.round((thursday - firstThursday) / (7 * 86_400_000))
    return `${year}-W${String(week).padStart(2, '0')}`
}

export function usageVersionFamily(version: string | null): string {
    if (version === null) return 'unknown'
    const match = /^v?(\d+)\.(\d+)\./.exec(version)
    return match === null ? 'unknown' : `${match[1]}.${match[2]}`
}

export function buildUsagePulse(input: UsagePulseInput): UsagePulse {
    const channelsByPlatform: Record<string, UsageCountBucket> = {}
    for (const [platform, count] of Object.entries(input.channelsByPlatform).toSorted()) {
        channelsByPlatform[platform] = bucketUsageCount(count)
    }
    const labs: Record<string, boolean> = {}
    for (const [id, enabled] of Object.entries(input.labs).toSorted()) {
        labs[id] = enabled
    }
    return {
        schemaVersion: usagePulseSchemaVersion,
        week: input.week,
        nonce: input.nonce,
        versionFamily: input.versionFamily,
        os: input.os,
        arch: input.arch,
        databaseKind: input.databaseKind,
        deploymentKind: input.deploymentKind,
        features: { ...input.features },
        labs,
        counts: {
            projects: bucketUsageCount(input.projects),
            members: bucketUsageCount(input.members),
            publicationsPerWeek: bucketUsageCount(input.publicationsPerWeek),
            channelsByPlatform,
        },
    }
}

const weekPattern = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/
const noncePattern = /^[a-f0-9-]{36,}$/i
const versionFamilyPattern = /^(\d+\.\d+|unknown)$/
const platformPattern = /^[a-z0-9-]{1,40}$/
const osKinds: readonly string[] = ['linux', 'darwin', 'windows', 'other']
const archKinds: readonly string[] = ['arm64', 'x64', 'other']
const databaseKinds: readonly string[] = ['sqlite', 'postgres']
const deploymentKinds: readonly string[] = ['docker', 'other']
const featureKeys: readonly string[] = ['email', 'oidc', 'assistant']
const countKeys: readonly string[] = [
    'projects',
    'members',
    'publicationsPerWeek',
    'channelsByPlatform',
]
const pulseKeys: readonly string[] = [
    'schemaVersion',
    'week',
    'nonce',
    'versionFamily',
    'os',
    'arch',
    'databaseKind',
    'deploymentKind',
    'features',
    'labs',
    'counts',
]

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(
    value: Record<string, unknown>,
    allowed: readonly string[],
    message: string
): boolean {
    return Object.keys(value).every(key => allowed.includes(key)) || fail(message)
}

function fail(message: string): never {
    throw new Error(message)
}

function isBucket(value: unknown): value is UsageCountBucket {
    return typeof value === 'string' && (usageCountBuckets as readonly string[]).includes(value)
}

/**
 * Rejects anything outside the permitted pulse shape, including extra fields.
 * The ingest service runs the same check before storing aggregates.
 */
export function validateUsagePulse(value: unknown): UsagePulse {
    if (!isRecord(value)) fail('Usage pulse must be a JSON object')
    hasOnlyKeys(value, pulseKeys, 'Usage pulse has an unexpected field')
    if (value.schemaVersion !== usagePulseSchemaVersion) fail('Unsupported usage pulse version')
    if (typeof value.week !== 'string' || !weekPattern.test(value.week)) fail('Invalid pulse week')
    if (typeof value.nonce !== 'string' || !noncePattern.test(value.nonce))
        fail('Invalid pulse nonce')
    if (typeof value.versionFamily !== 'string' || !versionFamilyPattern.test(value.versionFamily))
        fail('Invalid pulse version family')
    if (typeof value.os !== 'string' || !osKinds.includes(value.os)) fail('Invalid pulse os')
    if (typeof value.arch !== 'string' || !archKinds.includes(value.arch))
        fail('Invalid pulse arch')
    if (typeof value.databaseKind !== 'string' || !databaseKinds.includes(value.databaseKind))
        fail('Invalid pulse database kind')
    if (typeof value.deploymentKind !== 'string' || !deploymentKinds.includes(value.deploymentKind))
        fail('Invalid pulse deployment kind')
    if (!isRecord(value.features)) fail('Invalid pulse features')
    hasOnlyKeys(value.features, featureKeys, 'Usage pulse features have an unexpected field')
    for (const key of featureKeys) {
        if (typeof value.features[key] !== 'boolean') fail('Pulse feature values must be booleans')
    }
    if (!isRecord(value.labs)) fail('Invalid pulse labs')
    for (const [id, enabled] of Object.entries(value.labs)) {
        if (!platformPattern.test(id) || typeof enabled !== 'boolean')
            fail('Pulse labs values must be booleans keyed by feature id')
    }
    if (!isRecord(value.counts)) fail('Invalid pulse counts')
    hasOnlyKeys(value.counts, countKeys, 'Usage pulse counts have an unexpected field')
    for (const key of ['projects', 'members', 'publicationsPerWeek'] as const) {
        if (!isBucket(value.counts[key])) fail('Pulse counts must use the coarse buckets')
    }
    if (!isRecord(value.counts.channelsByPlatform)) fail('Invalid pulse channel counts')
    for (const [platform, bucket] of Object.entries(value.counts.channelsByPlatform)) {
        if (!platformPattern.test(platform) || !isBucket(bucket))
            fail('Pulse channel counts must use coarse buckets keyed by platform')
    }
    return value as unknown as UsagePulse
}

export function mapUsageOsKind(platform: string): UsageOsKind {
    if (platform === 'linux') return 'linux'
    if (platform === 'darwin') return 'darwin'
    if (platform === 'win32') return 'windows'
    return 'other'
}

export function mapUsageArchKind(arch: string): UsageArchKind {
    if (arch === 'arm64') return 'arm64'
    if (arch === 'x64') return 'x64'
    return 'other'
}
