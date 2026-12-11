/**
 * The telemetry pulse (SPEC-024): one small JSON object with coarse buckets and
 * booleans only. There is deliberately no room for names, addresses, URLs, content
 * or identifiers, so the permitted shape is checked field by field.
 */

export const usagePulseSchemaVersion = 1

export const usageCountBuckets = ['0', '1-5', '6-20', '21-100', '100+'] as const

export type UsageCountBucket = (typeof usageCountBuckets)[number]

export type UsageOsKind = 'linux' | 'darwin' | 'windows' | 'other'

export type UsageDatabaseKind = 'sqlite' | 'postgres'

export type UsageDeploymentKind = 'docker' | 'other'

/**
 * Coarse product booleans most installations share: whether email, single
 * sign-on and the assistant are configured. Anything rarer is reported only
 * as the `labsEnabled` bucket, never per feature (SPEC-024).
 */
export interface UsagePulseFeatures {
    readonly email: boolean
    readonly sso: boolean
    readonly assistant: boolean
}

export interface UsagePulseCounts {
    readonly projects: UsageCountBucket
    readonly members: UsageCountBucket
    readonly publicationsPerWeek: UsageCountBucket
    /** Bucketed count of distinct platform kinds in use (built-in, manual, custom, other). */
    readonly platformKinds: UsageCountBucket
}

export interface UsagePulse {
    readonly schemaVersion: typeof usagePulseSchemaVersion
    readonly week: string
    readonly nonce: string
    readonly versionFamily: string
    readonly os: UsageOsKind
    readonly databaseKind: UsageDatabaseKind
    readonly deploymentKind: UsageDeploymentKind
    readonly features: UsagePulseFeatures
    /** Bucketed count of enabled Labs features; which ones stays private. */
    readonly labsEnabled: UsageCountBucket
    readonly counts: UsagePulseCounts
}

export interface UsagePulseInput {
    readonly week: string
    readonly nonce: string
    readonly versionFamily: string
    readonly os: UsageOsKind
    readonly databaseKind: UsageDatabaseKind
    readonly deploymentKind: UsageDeploymentKind
    readonly features: UsagePulseFeatures
    readonly labsEnabled: number
    readonly projects: number
    readonly members: number
    readonly publicationsPerWeek: number
    readonly platformKinds: number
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
    return {
        schemaVersion: usagePulseSchemaVersion,
        week: input.week,
        nonce: input.nonce,
        versionFamily: input.versionFamily,
        os: input.os,
        databaseKind: input.databaseKind,
        deploymentKind: input.deploymentKind,
        features: { ...input.features },
        labsEnabled: bucketUsageCount(input.labsEnabled),
        counts: {
            projects: bucketUsageCount(input.projects),
            members: bucketUsageCount(input.members),
            publicationsPerWeek: bucketUsageCount(input.publicationsPerWeek),
            platformKinds: bucketUsageCount(input.platformKinds),
        },
    }
}

const weekPattern = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/
const noncePattern = /^[a-f0-9-]{36,64}$/i
const versionFamilyPattern = /^(\d{1,4}\.\d{1,4}|unknown)$/
const osKinds: readonly string[] = ['linux', 'darwin', 'windows', 'other']
const databaseKinds: readonly string[] = ['sqlite', 'postgres']
const deploymentKinds: readonly string[] = ['docker', 'other']
const featureKeys: readonly string[] = ['email', 'sso', 'assistant']
const countKeys: readonly string[] = ['projects', 'members', 'publicationsPerWeek', 'platformKinds']
const pulseKeys: readonly string[] = [
    'schemaVersion',
    'week',
    'nonce',
    'versionFamily',
    'os',
    'databaseKind',
    'deploymentKind',
    'features',
    'labsEnabled',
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
    if (typeof value.databaseKind !== 'string' || !databaseKinds.includes(value.databaseKind))
        fail('Invalid pulse database kind')
    if (typeof value.deploymentKind !== 'string' || !deploymentKinds.includes(value.deploymentKind))
        fail('Invalid pulse deployment kind')
    if (!isRecord(value.features)) fail('Invalid pulse features')
    hasOnlyKeys(value.features, featureKeys, 'Usage pulse features have an unexpected field')
    for (const key of featureKeys) {
        if (typeof value.features[key] !== 'boolean') fail('Pulse feature values must be booleans')
    }
    if (!isBucket(value.labsEnabled)) fail('Pulse labsEnabled must use the coarse buckets')
    if (!isRecord(value.counts)) fail('Invalid pulse counts')
    hasOnlyKeys(value.counts, countKeys, 'Usage pulse counts have an unexpected field')
    for (const key of countKeys) {
        if (!isBucket(value.counts[key])) fail('Pulse counts must use the coarse buckets')
    }
    return value as unknown as UsagePulse
}

export function mapUsageOsKind(platform: string): UsageOsKind {
    if (platform === 'linux') return 'linux'
    if (platform === 'darwin') return 'darwin'
    if (platform === 'win32') return 'windows'
    return 'other'
}
