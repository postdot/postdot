import { describe, expect, it } from 'bun:test'

import {
    bucketUsageCount,
    buildUsagePulse,
    isoWeekOf,
    usageVersionFamily,
    validateUsagePulse,
    type UsagePulseInput,
} from './usage-telemetry'

const validInput: UsagePulseInput = {
    week: '2026-W50',
    nonce: '123e4567-e89b-12d3-a456-426614174000',
    versionFamily: '0.5',
    os: 'linux',
    databaseKind: 'sqlite',
    deploymentKind: 'docker',
    features: { email: true, sso: false, assistant: true },
    labsEnabled: 2,
    projects: 3,
    members: 12,
    publicationsPerWeek: 0,
    platformKinds: 3,
}

describe('bucketUsageCount', () => {
    it('maps boundary values to the coarse buckets', () => {
        expect(bucketUsageCount(0)).toBe('0')
        expect(bucketUsageCount(1)).toBe('1-5')
        expect(bucketUsageCount(5)).toBe('1-5')
        expect(bucketUsageCount(6)).toBe('6-20')
        expect(bucketUsageCount(20)).toBe('6-20')
        expect(bucketUsageCount(21)).toBe('21-100')
        expect(bucketUsageCount(100)).toBe('21-100')
        expect(bucketUsageCount(101)).toBe('100+')
        expect(bucketUsageCount(10_000)).toBe('100+')
    })

    it('rejects negative and fractional counts', () => {
        expect(() => bucketUsageCount(-1)).toThrow()
        expect(() => bucketUsageCount(1.5)).toThrow()
    })
})

describe('isoWeekOf', () => {
    it('names ISO weeks in UTC', () => {
        expect(isoWeekOf(new Date('2026-12-10T12:00:00Z'))).toBe('2026-W50')
        expect(isoWeekOf(new Date('2026-01-01T00:00:00Z'))).toBe('2026-W01')
        expect(isoWeekOf(new Date('2023-01-01T00:00:00Z'))).toBe('2022-W52')
    })
})

describe('usageVersionFamily', () => {
    it('keeps only major and minor', () => {
        expect(usageVersionFamily('0.5.0')).toBe('0.5')
        expect(usageVersionFamily('v1.2.3-beta.1')).toBe('1.2')
        expect(usageVersionFamily(null)).toBe('unknown')
        expect(usageVersionFamily('edge-abc1234')).toBe('unknown')
    })
})

describe('buildUsagePulse and validateUsagePulse', () => {
    it('builds a pulse with exactly the permitted fields', () => {
        const pulse = buildUsagePulse(validInput)
        expect(Object.keys(pulse).toSorted()).toEqual(
            [
                'counts',
                'databaseKind',
                'deploymentKind',
                'features',
                'labsEnabled',
                'nonce',
                'os',
                'schemaVersion',
                'versionFamily',
                'week',
            ].toSorted()
        )
        expect(pulse.labsEnabled).toBe('1-5')
        expect(pulse.counts).toEqual({
            projects: '1-5',
            members: '6-20',
            publicationsPerWeek: '0',
            platformKinds: '1-5',
        })
        expect(validateUsagePulse(pulse)).toEqual(pulse)
    })

    it('rejects forbidden and unknown top-level fields', () => {
        const pulse = buildUsagePulse(validInput) as unknown as Record<string, unknown>
        for (const forbidden of [
            'ip',
            'email',
            'name',
            'url',
            'hostname',
            'installationId',
            'userId',
            'projectId',
            'channelId',
            'userAgent',
            'content',
            'arch',
            'labs',
            'channelsByPlatform',
        ]) {
            expect(() => validateUsagePulse({ ...pulse, [forbidden]: 'x' })).toThrow()
        }
    })

    it('rejects forbidden fields nested in counts and features', () => {
        const pulse = buildUsagePulse(validInput)
        expect(() =>
            validateUsagePulse({ ...pulse, counts: { ...pulse.counts, installUrl: 'https://x' } })
        ).toThrow()
        expect(() =>
            validateUsagePulse({ ...pulse, features: { ...pulse.features, userAgent: 'x' } })
        ).toThrow()
        expect(() =>
            validateUsagePulse({
                ...pulse,
                counts: { ...pulse.counts, platformKinds: 'bluesky and telegram' },
            })
        ).toThrow()
        expect(() =>
            validateUsagePulse({ ...pulse, labsEnabled: { 'assistant-browser': true } })
        ).toThrow()
    })

    it('bounds the nonce and version family strings', () => {
        const pulse = buildUsagePulse(validInput)
        expect(() => validateUsagePulse({ ...pulse, nonce: 'a'.repeat(1000) })).toThrow()
        expect(() =>
            validateUsagePulse({
                ...pulse,
                nonce: '123e4567-e89b-12d3-a456-426614174000' + 'a'.repeat(29),
            })
        ).toThrow()
        expect(() => validateUsagePulse({ ...pulse, versionFamily: '12345.6.7' })).toThrow()
        expect(() =>
            validateUsagePulse({ ...pulse, versionFamily: `${'1'.repeat(100)}.2` })
        ).toThrow()
        expect(validateUsagePulse({ ...pulse, versionFamily: '1234.5678' })).toEqual({
            ...pulse,
            versionFamily: '1234.5678',
        })
    })

    it('rejects raw numbers and free text where buckets belong', () => {
        const pulse = buildUsagePulse(validInput)
        expect(() =>
            validateUsagePulse({ ...pulse, counts: { ...pulse.counts, projects: 3 } })
        ).toThrow()
        expect(() =>
            validateUsagePulse({
                ...pulse,
                counts: { ...pulse.counts, projects: 'three projects called Blog' },
            })
        ).toThrow()
        expect(() => validateUsagePulse({ ...pulse, week: 'next week sometime' })).toThrow()
        expect(() => validateUsagePulse({ ...pulse, nonce: 'not-a-nonce' })).toThrow()
        expect(() => validateUsagePulse({ ...pulse, schemaVersion: 2 })).toThrow()
    })

    it('never emits a string that looks like an email address or URL', () => {
        const pulse = buildUsagePulse(validInput)
        const strings: string[] = []
        const walk = (value: unknown) => {
            if (typeof value === 'string') strings.push(value)
            else if (typeof value === 'object' && value !== null) Object.values(value).forEach(walk)
        }
        walk(pulse)
        for (const value of strings) {
            expect(value).not.toContain('@')
            expect(value).not.toContain('://')
            expect(value).not.toContain('/')
        }
    })
})
