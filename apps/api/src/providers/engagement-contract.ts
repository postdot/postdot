import type { ExternalEffectOutcome } from '@postdot/core'
import type {
    PublicationFirstComment,
    PublicationReplyWork,
    PublisherConnection,
} from '@postdot/db'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { SessionOverrides } from './engagement-registry'

export interface EngagementContext extends SessionOverrides {
    readonly publisher: PublisherRuntime
    readonly connection?: PublisherConnection
    readonly signal: AbortSignal
    readonly now: number
    readonly stillEligible: () => Promise<boolean>
    readonly onDispatch: () => void
}
export type PreparedFirstComment = PublicationFirstComment & {
    rootUri: string
    accountId: string
    credentialId: string
}
export interface ProviderEngagement {
    readonly id: string
    readonly allowsDelegatedDestination?: boolean
    readonly canReply?: (
        publisher: PublisherRuntime,
        connection: PublisherConnection
    ) => Promise<boolean>
    readonly textValid: (text: string) => boolean
    readonly resolveReply: (
        externalId: string,
        externalUrl: string | null
    ) => { rootUri: string; accountId: string | null; origin: string | null } | null
    readonly parentAllowed: (parentUri: string, origin: string | null) => boolean
    readonly recordKey: (requestId: string) => string
    readonly firstComment?: (
        work: PreparedFirstComment,
        context: EngagementContext
    ) => Promise<ExternalEffectOutcome>
    readonly reply: (
        work: PublicationReplyWork,
        context: EngagementContext
    ) => Promise<ExternalEffectOutcome>
}
