import {
    createManualChannelProfile,
    type ChannelProfileDefinition,
    type ChannelProfilePreset,
} from '@postdot/core'

import { serverProviders } from '../../providers/registry'

export interface ChannelProfileShippedPresetSummary {
    readonly id: string
    readonly version: number
}

export interface ChannelProfileUpgradeStatus {
    readonly shippedPreset: ChannelProfileShippedPresetSummary | null
    readonly upgradeAvailable: boolean
}

function presetFor(profile: ChannelProfilePreset['profile']): ChannelProfilePreset {
    return {
        id: profile.id,
        version: profile.version,
        profile,
    }
}

/**
 * Composition-only catalog of the profiles currently shipped by Postdot.
 * Provider packages remain the owners of the profile definitions; this module
 * only makes those definitions discoverable to the API and profile resolver.
 */
export const builtInChannelProfilePresets = [
    presetFor(createManualChannelProfile()),
    ...serverProviders.map(provider => presetFor(provider.profile)),
] as const satisfies readonly ChannelProfilePreset[]

const builtInPresetsById = new Map(
    builtInChannelProfilePresets.map(preset => [preset.id, preset] as const)
)

const builtInProfilesById = new Map(
    builtInChannelProfilePresets.map(preset => [preset.id, preset.profile] as const)
)

export function resolveBuiltInChannelProfile(id: string) {
    return builtInProfilesById.get(id)
}

export function resolveBuiltInChannelProfilePreset(active: {
    readonly origin: ChannelProfileDefinition['origin']
    readonly profileId: string
}): ChannelProfilePreset | null {
    if (active.origin !== 'built_in') return null
    return builtInPresetsById.get(active.profileId) ?? null
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
        return `{${entries.join(',')}}`
    }
    return JSON.stringify(value)
}

function editableProfileDefinition(profile: ChannelProfileDefinition) {
    return {
        contentSchema: profile.contentSchema,
        fieldBindings: profile.fieldBindings,
        capabilities: profile.capabilities,
        execution: profile.execution,
    }
}

/**
 * Compare a channel's active profile against the current shipped preset.
 * Comparing functional content plus capability/execution revisions ensures
 * multi-version jumps settle cleanly (even though channel-local versions
 * increment by one) and avoids flagging custom rule edits on the current
 * shipped revision as pending upgrades.
 */
export function describeChannelProfileUpgrade(active: {
    readonly origin: ChannelProfileDefinition['origin']
    readonly profileId: string
    readonly version: number
    readonly profile: ChannelProfileDefinition
}): ChannelProfileUpgradeStatus {
    const preset = resolveBuiltInChannelProfilePreset(active)
    if (preset === null) {
        return { shippedPreset: null, upgradeAvailable: false }
    }

    const shippedPreset: ChannelProfileShippedPresetSummary = {
        id: preset.id,
        version: preset.version,
    }

    const matchesShipped =
        canonicalJson(editableProfileDefinition(active.profile)) ===
        canonicalJson(editableProfileDefinition(preset.profile))
    if (matchesShipped) {
        return { shippedPreset, upgradeAvailable: false }
    }

    const capabilitiesRevisionChanged =
        active.profile.capabilities.revision !== preset.profile.capabilities.revision
    const executionRevisionChanged =
        active.profile.execution.kind === 'built_in' &&
        preset.profile.execution.kind === 'built_in' &&
        active.profile.execution.revision !== preset.profile.execution.revision

    return {
        shippedPreset,
        upgradeAvailable:
            capabilitiesRevisionChanged ||
            executionRevisionChanged ||
            active.version < preset.version,
    }
}
