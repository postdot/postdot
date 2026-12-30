/**
 * Typed registry of experimental Labs features.
 *
 * Every Labs feature ships disabled by default and is toggled at runtime by an installation
 * administrator without a redeploy. Experimental features register themselves here with their
 * stable identifier, display name, one-line description and status.
 */

export type LabsFeatureStatus = 'experimental'

export type LabsFeatureScope = 'installation'

export interface LabsFeatureDefinition {
    readonly id: string
    readonly name: string
    readonly description: string
    readonly status: LabsFeatureStatus
}

export interface LabsFeatureState extends LabsFeatureDefinition {
    readonly enabled: boolean
    readonly scope: LabsFeatureScope
    /** null while the feature still uses its initial value (environment seed or default off). */
    readonly updatedAt: number | null
}

/**
 * Evaluation context for a Labs feature switch. Today every switch is installation-wide;
 * accepting an optional project identifier lets a future release narrow a switch to specific
 * projects without changing call sites.
 */
export interface LabsFeatureContext {
    readonly projectId?: string | null
}

export const labsFeatures = [
    {
        id: 'assistant-web-search',
        name: 'Assistant web search',
        description:
            'The Studio assistant can search the web and read public pages. Choose the search service in Settings > Assistant.',
        status: 'experimental',
    },
    {
        id: 'assistant-browser',
        name: 'Assistant browser',
        description:
            'The Studio assistant can browse websites, reuse saved sessions, and run scheduled browser publishing. Web pages are untrusted. Turning this on accepts that risk.',
        status: 'experimental',
    },
    {
        id: 'assistant-lent-tab',
        name: 'Assistant in your own tab',
        description:
            'With the browser extension, the Studio assistant works in the pages of a person’s own browser, signed in as them, and does what they ask, publishing included. What it reads goes to the AI model. Turning this on accepts that risk.',
        status: 'experimental',
    },
    {
        id: 'assistant-media-generation',
        name: 'Assistant image generation',
        description:
            'The Studio assistant can generate images with the configured provider connection. The person approves every generation, and generated images are recorded as AI-generated in the media library. Image generation spends the provider credits of the connection it uses.',
        status: 'experimental',
    },
    {
        id: 'shared-assistant-conversations',
        name: 'Shared Assistant conversations',
        description:
            'Project members share one Assistant conversation, its history and its project memory. New members who can read the project can read its retained history.',
        status: 'experimental',
    },
    {
        id: 'studio-page-tools',
        name: 'Studio for the agent of a browser',
        description:
            'Studio offers a few actions to an agent built into the browser, through WebMCP, a proposed web standard that still changes. The agent acts as the person signed in. It can search, open pages, fill the new-post page and save an idea. It cannot schedule or publish.',
        status: 'experimental',
    },
    {
        id: 'assistant-source-shell',
        name: 'Assistant shell over project sources',
        description:
            'The Studio assistant and bots can inspect a project’s reading copies with read-only shell commands (rg, cat, ls, jq, head) in a short-lived isolated process without network or server secrets.',
        status: 'experimental',
    },
] as const satisfies readonly LabsFeatureDefinition[]

export type LabsFeatureId = (typeof labsFeatures)[number] extends never
    ? string
    : (typeof labsFeatures)[number]['id']

export function getLabsFeatureDefinition(
    id: string,
    registry: readonly LabsFeatureDefinition[] = labsFeatures
): LabsFeatureDefinition | undefined {
    return registry.find(feature => feature.id === id)
}

export function isRegisteredLabsFeature(
    id: string,
    registry: readonly LabsFeatureDefinition[] = labsFeatures
): boolean {
    return getLabsFeatureDefinition(id, registry) !== undefined
}
