import type { LabsFeatureContext, LabsFeatureId } from '@postdot/core'
import type { InstallationLabsSettingsStore } from '@postdot/db'

export interface LabsFeatureDisabledPayload {
    readonly error: {
        readonly code: 'labs_feature_disabled'
        readonly message: string
        readonly featureId: string
    }
}

/**
 * Checks whether an experimental Labs feature is enabled in the given context.
 * Unknown or unregistered features always evaluate to false.
 */
export async function isLabsFeatureEnabled(
    labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>,
    featureId: LabsFeatureId,
    context?: LabsFeatureContext
): Promise<boolean> {
    return labsSettings.isEnabled(featureId, context)
}

/**
 * Standard error body for a gated API route called while its Labs feature is turned off.
 */
export function labsFeatureDisabledError(featureId: string): LabsFeatureDisabledPayload {
    return {
        error: {
            code: 'labs_feature_disabled',
            message: `The experimental feature "${featureId}" is turned off. An installation administrator can turn it on in Settings > General > Labs.`,
            featureId,
        },
    }
}

/**
 * Convenience guard for gated API routes: returns null when the feature is enabled, or the
 * standard 403 error payload when it is off.
 */
export async function requireLabsFeature(
    labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>,
    featureId: LabsFeatureId,
    context?: LabsFeatureContext
): Promise<LabsFeatureDisabledPayload | null> {
    if (await isLabsFeatureEnabled(labsSettings, featureId, context)) {
        return null
    }
    return labsFeatureDisabledError(featureId)
}
