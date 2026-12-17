import type { RemoteEditContent, TextCountUnit } from '@postdot/core'
import type { ComponentType, ReactNode } from 'react'

import type { api } from '@/lib/api'
import type {
    ChannelListItem,
    MediaReference,
    ProviderAnalyticsPage,
    ProviderApplication,
    ProviderApplicationProvider,
    PublisherConnection,
} from '@/lib/api'
import type { MediaSelection } from '@/lib/target-media'
import type { Locale } from '@/paraglide/runtime.js'

import type { ProviderApplicationDefinition } from './application-contract'
import type { ProviderEditorProfile } from './editor-dialects'

/** The destination's own counting and the point where its feed hides the rest. */
export interface PreviewTextRule {
    readonly count: (text: string) => number | null
    readonly unit: Extract<TextCountUnit, 'graphemes' | 'weighted'>
    /** Where the feed stops showing text, in `count`'s unit; absent folds on the limit. */
    readonly foldAt?: number
}

export interface ProviderConnectionProps {
    readonly channel: ChannelListItem
    readonly disabled: boolean
    readonly reconnect: boolean
    readonly applications: readonly ProviderApplication[]
    readonly applicationId?: string
    readonly onApplicationChange: (id: string) => void
    readonly onConnected: () => Promise<boolean>
}

export interface ProviderDefinition {
    readonly id: string
    readonly name: string
    readonly suggestedName?: string
    readonly profileLabel: () => string
    readonly editor: 'plain' | 'article' | ProviderEditorProfile
    readonly supportsRemoteRemoval?: boolean
    readonly supportsRemoteEdit?: boolean
    readonly supportsRemotePin?: boolean
    readonly threadReceiptNeedsCid?: boolean
    /** Platform vocabulary for engagement actions; the shared wording applies otherwise. */
    readonly engagementLabel?: (action: 'like' | 'repost', active: boolean) => string
    readonly projectRemoteEdit?: (
        content: Record<string, unknown>,
        edit: RemoteEditContent
    ) => Record<string, unknown>
    readonly remoteEditUnavailable?: (
        content: Readonly<Record<string, unknown>>
    ) => string | undefined
    readonly unpublishesOnRemoteRemoval?: boolean
    readonly remoteRemovalUnsupported?: (
        connection: PublisherConnection | null
    ) => string | undefined
    readonly remoteRemovalWindow?: {
        readonly durationMs: number
        readonly unavailable: () => string
    }
    readonly remoteRemovalNote?: () => string
    readonly application?: ProviderApplicationDefinition
    readonly applicationProvider?: ProviderApplicationProvider
    readonly loadConnection: () => Promise<{ default: ComponentType<ProviderConnectionProps> }>
    readonly accountLabel: (connection: PublisherConnection) => string
    readonly accountDetails?: (connection: PublisherConnection) => string
    readonly connectionHint?: () => string
    readonly Glyph?: ComponentType<{ readonly action: 'reply' | 'repost' | 'like' | 'share' }>
    readonly glyphs?: Partial<
        Record<
            'reply' | 'repost' | 'like' | 'share',
            { readonly viewBox: string; readonly path: string }
        >
    >
    readonly preview: {
        readonly layout: 'professional' | 'article' | 'message' | 'social'
        readonly accountDriven: boolean
        readonly Media?: ComponentType<{
            readonly target?: Readonly<Record<string, unknown>>
            readonly renderFallback: () => ReactNode
            readonly media: readonly MediaReference[]
            readonly mediaSelections?: readonly MediaSelection[]
        }>
        readonly mosaic?: 'tight' | 'spaced'
        readonly Footer?: ComponentType
        readonly Body?: ComponentType<{ readonly body: string }>
        readonly BeforeTitle?: ComponentType<{
            readonly target?: Readonly<Record<string, unknown>>
        }>
        readonly AfterTitle?: ComponentType<{ readonly target?: Readonly<Record<string, unknown>> }>
        readonly Poll?: ComponentType<{ readonly poll: unknown }>
        readonly footerClassName?: string
        /**
         * How the platform draws its post menu: a horizontal "…" (the default), a vertical ⋮,
         * or none in the header (Mastodon keeps it in the action row, Telegram has none).
         */
        readonly menu?: 'horizontal' | 'vertical' | 'none'
        /**
         * The platform draws the post as a card: text across the full width under the header
         * and media edge to edge (Facebook, Instagram, Telegram), not in an avatar column.
         */
        readonly card?: boolean
        /** The media comes before the text, which reads as its caption (Instagram, Telegram). */
        readonly mediaFirst?: boolean
        /** The caption starts with the account name in bold (Instagram). */
        readonly captionAuthor?: boolean
        /** false: the platform shows no reply, repost or like row under the post (Telegram). */
        readonly actions?: boolean
        /** The frame of one image under the text, such as X's rounded border. */
        readonly mediaClassName?: string
        /**
         * How the platform counts the text and where its feed stops showing it. Declared by
         * the provider package, so the preview cuts text where the platform itself does.
         */
        readonly text?: PreviewTextRule
        /**
         * How the feed lays out several images: how many it shows at once, whether the rest
         * become a count on the last tile, and whether it swipes through them instead.
         */
        readonly gallery?: {
            readonly maxVisible: number
            readonly countOverlay?: boolean
            readonly carousel?: boolean
        }
        /**
         * Where the feed draws the card it makes from the first link in the text. A platform
         * that shows no card keeps the link as plain text.
         */
        readonly linkCard?: 'card' | 'none'
    }
    /** Native quotes: how the quoted card names its author, and why quotes may be off. */
    readonly quote?: {
        readonly author: (url: URL) => string | null
        /**
         * Why quotes are off: the connected server does not accept them, or the provider
         * application has them off because the platform grants them only on some API plans.
         */
        readonly unavailable?: (
            reason: 'server_unsupported' | 'plan_unavailable',
            locale?: Locale
        ) => string
    }
    readonly fields?: readonly ProviderFieldDefinition[]
    readonly validationMessages?: Readonly<Record<string, () => string>>
    /** Localized names for content fields whose schema has no title, by JSON pointer. */
    readonly fieldLabels?: Readonly<Record<string, (locale?: Locale) => string>>
    /** Localized names for enum values, by field JSON pointer then value. */
    readonly optionLabels?: Readonly<
        Record<string, Readonly<Record<string, (locale?: Locale) => string>>>
    >
    readonly textLimit?: (profile: unknown, target?: unknown) => number | null
    readonly templateUpgrade?: {
        readonly revision: string
        readonly presetId: string
        readonly loadLabel?: () => string
    }
    readonly authoring?: { readonly preserveEmptyHeadline: boolean }
    readonly text?: {
        readonly algorithm: string
        readonly parse: (value: string) => ProviderTextValidation
        readonly Count: ComponentType<{
            readonly id: string
            readonly invalid: boolean
            readonly result: ProviderTextValidation
        }>
    }
    readonly analytics?: {
        readonly disabledHelp?: () => string
        readonly assistantHistory?: boolean
        readonly listHistory: (
            reader: Partial<typeof api>,
            projectId: string,
            publicationId: string,
            metricName: string,
            cursor?: string,
            range?: { readonly from?: number; readonly to?: number }
        ) => Promise<ProviderAnalyticsPage>
        readonly metrics: readonly { readonly key: string; readonly label: () => string }[]
        readonly accountMetrics?: readonly { readonly key: string; readonly label: () => string }[]
        readonly legacyProfileIdentity?: boolean
        readonly listLatest: (
            reader: Partial<typeof api>,
            projectId: string,
            ids: readonly string[]
        ) => Promise<ProviderAnalyticsPage>
        readonly collect: (
            reader: Partial<typeof api>,
            projectId: string,
            channelId: string,
            publicationId: string
        ) => Promise<unknown>
        readonly listAccountLatest?: (
            reader: Partial<typeof api>,
            projectId: string,
            channelId: string
        ) => Promise<ProviderAnalyticsPage>
        readonly collectAccount?: (
            reader: Partial<typeof api>,
            projectId: string,
            channelId: string
        ) => Promise<unknown>
        readonly requiresReconnectForInsights?: (connection: PublisherConnection | null) => boolean
    }
    readonly legacyText?: {
        readonly bindingId: string
        readonly maxWeightedLength: number
        readonly weightedLengthAlgorithm: string
    }
    readonly comments?: {
        readonly readOnly?: boolean
        readonly firstComment?: false
        readonly textLimit: number
        readonly countUnit: 'graphemes' | 'utf16' | 'weighted'
        readonly disabledHelp?: () => string
        /** Replaces the generic limited-view note when the platform bounds what it returns. */
        readonly viewHelp?: () => string
        readonly inspectable: (externalId: string, externalUrl: string | null) => boolean
        readonly maxLength: number
        readonly count: (text: string) => number
        readonly linkAllowed: (url: string, origin: string | null) => boolean
    }
}

/** Where a field is being edited, for controls that read the channel's own posts. */
export interface ProviderFieldContext {
    readonly projectId: string
    readonly channelId: string
}

export interface ProviderFieldProps {
    readonly context?: ProviderFieldContext
    readonly target?: Readonly<Record<string, unknown>>
    readonly value: unknown
    readonly disabled: boolean
    readonly fieldId: string
    readonly question: string
    readonly onChange: (value: unknown | undefined) => void
    readonly error?: string
}
export interface ProviderFieldDefinition {
    readonly inlineFields?: readonly string[]
    readonly kind: `provider:${string}`
    readonly path: string
    readonly label: (locale?: Locale) => string
    readonly supports: (profile: unknown) => boolean
    readonly loadControl: () => Promise<{ default: ComponentType<ProviderFieldProps> }>
    readonly summarize: (value: unknown, target?: Readonly<Record<string, unknown>>) => string
    /**
     * How many attachments one message of this field takes, declared by the provider package
     * that owns the limit. Absent when the field carries text only.
     */
    readonly maxMedia?: number
    /**
     * Splits one text written for this field into the messages it becomes, in the platform's
     * own counting, or null when it cannot be split honestly. Absent for a text-only field.
     */
    readonly splitText?: (text: string) => readonly string[] | null
}

export interface ProviderTextValidation {
    readonly valid: boolean
    readonly weightedLength: number | null
    readonly hasInvalidCharacters: boolean
}
export type { ProviderAnalyticsPage }
