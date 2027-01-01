import { randomUUID } from 'node:crypto'
import { mkdir, opendir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

import type { JsonValue } from '@earendil-works/chord/json'
import type {
    Harness,
    HookApi,
    SignalKey,
    ToolExecutionResult,
    ToolHookCall,
} from '@earendil-works/pi-durable'
import { sourceRemovalGraceMs } from '@postdot/core'
import {
    extractTargetMediaReferences,
    extractUrlHostname,
    extractUrlOrigin,
    hostMatchesAllowedDomains,
    hostsShareRegistrableDomain,
    isAssistantMemorySnapshot,
    parseAssistantPublishedUrl,
    parseAssistantReferences,
    isProjectGuidelineSnapshot,
    type ChannelProfileDefinition,
    type ProjectGuidelineSnapshot,
    readAssistantBlock,
    type AssistantApprovalSnapshot,
    type AssistantApprovalTarget,
    type AssistantBrowserTargetKind,
    type AssistantBlock,
    type AssistantMemoryDecision,
    type AssistantMemorySnapshot,
    type BotChoice,
    type SourceRead,
    wroteWords,
} from '@postdot/core'
import { lentTabProfile, type LentTabPage } from '@postdot/core/assistant-browser'
import {
    defaultPermissions,
    isPermissionFamily,
    type PermissionFamily,
    type PermissionNote,
} from '@postdot/core/assistant-permissions'
import { namesSite } from '@postdot/core/page-actions'
import { asksToDestroy } from '@postdot/core/page-risk'
import {
    createCustomHttpEndpointAuthorizer,
    type CustomHttpEgressOptions,
    type PrivateDestinationRule,
} from '@postdot/custom-http'
// Type-only: erased at build time, so pi is not loaded until first use.
import { dotOfBrowserSession } from '@postdot/db'
import type {
    AssistantConversationRow,
    AssistantConversationStore,
    AssistantDueEvent,
    AssistantDueLease,
    AssistantDueRecoverableRun,
    AssistantDueStore,
    AssistantPermissionStore,
    AssistantSearchStore,
    AssistantUsageStore,
    ProjectSourceStore,
} from '@postdot/db'

import { createBotTool, createBotToolName, readBotChoice } from '../dots/bots'
import { onlyQuestion, saysYes } from '../dots/text'
import { methodLines } from '../methods/method-lines'
import { useMethodToolName } from '../methods/method-tools'
import type { MethodService } from '../methods/methods'
import { GuidelineError, type ProjectGuidelineService } from '../projects/guidelines'
import { isCreatedProject } from '../projects/project-tool'
import {
    structureAcknowledgementHeader,
    structuredTextHeader,
} from '../projects/structure-warnings'
import { addSourceToolName, setSourceOursToolName } from '../sources/source-manage-tools'
import { readSourceReads } from '../sources/source-reads'
import {
    exploreSourcesPromptSection,
    exploreSourcesToolDeclaration,
    projectSourcesContextSection,
    projectSourcesManagePromptLine,
    projectSourcesPromptSection,
    projectSourceToolNames,
    projectSourceToolDeclarations,
    runProjectSourceTool,
} from '../sources/source-tools'
import type { VoiceService } from '../voice/voice'
import { versionsText, voiceLines, withdrawnLine } from '../voice/voice-lines'
import {
    decideAction,
    decideOnPage,
    makesPublications,
    stillAllowed,
    writtenInPanel,
} from './action-decision'
import { ownWords, trustedWriteProjects } from './approval-scope'
import {
    AssistantToolError,
    assistantAllTools,
    assistantApprovalToolNames,
    captureApprovalSnapshot,
    projectOfCall,
    resolveAssistantToolProject,
    type AssistantApi,
} from './assistant-tools'
import type { AutomationPolicyGuard } from './automation-policy-guard'
import {
    AssistantBrowserError,
    assistantBrowserTools,
    assistantBrowserPrompt,
    prepareBrowserUpload,
    type AssistantBrowser,
} from './browser'
import { browserSetupUrl, type BrowserReadiness } from './browser-readiness'
import {
    companionSections,
    companionTurnMarker,
    type Companion,
    type CompanionDecision,
    type CompanionOutcome,
    type CompanionHost,
    type CompanionTurnInput,
    type CompanionTurnResult,
} from './companion'
import { indexAssistantTranscript } from './conversation-search'
import { conversationTitle } from './conversation-title'
import type { AssistantCredentials } from './credentials'
import { seeDesignToolName } from './design-tools'
import type { AssistantDueAuthorizationInput } from './due-authorization'
import { decideSettledDueRun, type AssistantDueRecoveryDecision } from './due-recovery'
import {
    escaped,
    guidelineAuthority,
    guidelineProposalRules,
    projectGuidelineSection,
} from './guideline-prompt'
import {
    captureGuidelineSnapshot,
    guidelineToolDeclaration,
    guidelineToolName,
    runGuidelineTool,
    type GuidelineUndo,
} from './guideline-tools'
import {
    generateImageToolDeclaration,
    generateImageToolName,
    generateImageToolSpec,
    runGenerateImageTool,
    type AssistantImageAccess,
} from './image-tools'
import { LentTabError, lentTabPaymentRefused, type LentTabs } from './lent-tab'
import {
    isLentTabApprovalTool,
    leavesForAnotherSite,
    lentTabApprovalTools,
    lentTabOffPrompt,
    lentTabPrompt,
    lentTabTools,
    readsOutside,
} from './lent-tab-tools'
import { AssistantMemoryError, type AssistantMemoryService } from './memory'
import {
    assistantMemorySection,
    assistantProjectMemorySection,
    type AssistantMemoryPromptState,
} from './memory-prompt'
import {
    AssistantMemoryGroundingError,
    assistantMemoryGroundingRefusal,
    assistantMemoryToolDeclarations,
    assistantMemoryWriteToolNames,
    captureAssistantMemorySnapshot,
    readAssistantMemoryDecision,
    readAssistantMemoryUndo,
    runAssistantMemoryTool,
} from './memory-tools'
import type { PostActionTransaction } from './post-action-transaction'
import {
    assistantSystemPrompt,
    compactionSystemPrompt,
    compactionUserPrompt,
    isLabeledToolResult,
    sanitizeCompactionSummary,
    sanitizeModelMessages,
    studioContextLine,
    studioContextMessageId,
    studioContextProjectId,
    untrustedData,
} from './prompt'
import {
    createModelAccess,
    getCatalogModelInfo,
    getModelReasoningLevels,
    modelAcceptsImages,
    nameConversation,
} from './provider'
import {
    isAssistantReasoningLevel,
    resolveAssistantSelection,
    type AssistantActiveConfig,
    type AssistantProviderConfig,
    type AssistantProviderKind,
    type AssistantReasoningLevel,
} from './settings'
import {
    dotWaitingToolNames,
    openToolsSpec,
    openToolsSpecForDot,
    toolsOfSubject,
    waitingToolNames,
} from './tool-loading'
import { isSourceToolResult, listProjects, withoutEmptyOptions } from './tool-support'
import { checkAssistantBudget, recordAssistantTurnUsage, usageFromModelResponse } from './usage'
import {
    assistantMessageMedia,
    buildAssistantUserContent,
    limitHistoryImages,
    loadAssistantMediaImage,
    loadAssistantMessageImages,
    type AssistantImageLoad,
} from './user-content'
import {
    generateVideoToolDeclaration,
    generateVideoToolName,
    generateVideoToolSpec,
    runGenerateVideoTool,
    type AssistantVideoAccess,
} from './video-tools'
import {
    approvalCallId,
    AssistantFrameTracker,
    latestAssistantMessageTime,
    renderEntry,
    type AssistantFrame,
    type AssistantEntryView,
} from './view'
import {
    assistantWebToolDeclarations,
    citedSources,
    readWebSources,
    runAssistantWebTool,
    givenPagePromptSection,
    givenPageToolDeclaration,
    webToolsPromptSection,
    type AssistantWebAccess,
    type WebSource,
} from './web-tools'

/**
 * The assistant (SPEC-018, ADR-104): one pi-durable harness per conversation, on a personal
 * SQLite file, opened on first use and closed after a quiet period. Tools are Postdot's MCP
 * tools, dispatched in process with the person's "Studio assistant" API key, so they act with
 * exactly that person's access, also when an answer resumes after a restart.
 *
 * pi is loaded on first use: an installation that never uses the assistant never imports it.
 */
export interface AssistantRuntimeOptions {
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly conversations: AssistantConversationStore
    /** Token ledger and budget caps (ADR-105 Phase 2); absent disables metering and caps. */
    readonly usage?: AssistantUsageStore
    readonly stopShared?: () => Promise<void>
    readonly expireSharedConversations?: (cutoff: number) => Promise<number>
    readonly search?: AssistantSearchStore
    readonly credentials: AssistantCredentials
    readonly directory: string
    /** On a shared volume, use rollback journaling so a successor can run on another host. */
    readonly sharedDirectory?: boolean
    /** The API's own origin, for in-process requests. */
    readonly origin: string
    readonly dispatch: (request: Request) => Promise<Response>
    /** Shares one database transaction across the pinned read and its in-process mutation. */
    readonly postActionTransaction?: PostActionTransaction
    readonly idleCloseMs?: number
    /** How long an approval card waits before its question closes. Default: one day. */
    readonly approvalWaitMs?: number
    /** Optional lookup of personal alert channels that can ring this person (e.g. `mobile`). */
    readonly alertChannels?: (userId: string) => Promise<readonly string[]>
    readonly now?: () => number
    readonly onError?: (error: unknown) => void
    /** Assistant memory (ADR-106): injected into the prompt and written through cards. */
    readonly memory?: AssistantMemoryService
    readonly guidelines?: ProjectGuidelineService
    /** Versions to choose from, and how each project speaks (ADR-121). */
    readonly voice?: VoiceService
    /** Ways of going about posts (ADR-122). */
    readonly methods?: MethodService
    readonly personLanguage?: ((userId: string) => Promise<string | null>) | undefined
    /** What each person lets their Assistant do without asking. Absent, every card asks. */
    readonly permissions?: Pick<AssistantPermissionStore, 'read' | 'allow'>
    /** Web search and page reading (SPEC-019): offered only while its Labs switch is on. */
    readonly web?: AssistantWebAccess
    /** Project sources: read-only search/read tools, plus optional shell behind Labs switch. */
    readonly sources?: {
        readonly store: ProjectSourceStore
        readonly canAccessProject: (userId: string, projectId: string) => Promise<boolean>
        /** Whether this person can edit project sources (used when accepting a session-only "It is ours" card). */
        readonly canManageProject?: (userId: string, projectId: string) => Promise<boolean>
        readonly shellEnabled: () => Promise<boolean>
    }
    /** Image generation (Track A1): offered only while its Labs switch is on; every call parks for approval. */
    readonly images?: AssistantImageAccess
    /** Video generation (Track A3): same Labs switch; every call parks for approval and queues a runner job. */
    readonly videos?: AssistantVideoAccess
    readonly browser?: AssistantBrowser
    /** Labs gate for the Assistant browser: checked before offering tools and on every call. */
    readonly browserEnabled?: () => Promise<boolean>
    readonly browserReadiness?: () => Promise<BrowserReadiness>
    /** Private destinations an administrator allows the browser to open, when they listed any. */
    readonly browserPrivateDestinations?: readonly PrivateDestinationRule[]
    /** This installation's own addresses, which the browser never opens. */
    readonly browserOwnOrigins?: readonly string[]
    readonly browserResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    /** The tab the person lent from their own browser (SPEC-031), offered only while Labs allows it. */
    readonly lentTabs?: LentTabs
    /** The dots, whose conversations run here with their own rules (ADR-118). */
    readonly companions?: CompanionHost
    readonly due?: AssistantDueStore
    readonly canPublishDue?: (grant: AssistantDueAuthorizationInput) => Promise<boolean>
    /**
     * This server's identity in the due run leases, shared with the scheduler that
     * drives them. Only the lease holder may resume a scheduled run's durable work
     * or send an action to the destination site.
     */
    readonly instanceId?: string
}

const postActionTools = new Set(['cancel_post', 'duplicate_post', 'delete_post', 'restore_post'])
/**
 * Browser actions that can change the destination site. A scheduled run records
 * the first of them durably, so a crash afterwards is never retried blindly.
 */
const sideEffectingBrowserActions: ReadonlySet<string> = new Set([
    'submit',
    'click',
    'press',
    'type',
    'upload',
])

export { AssistantBudgetError } from './usage'

export class AssistantBusyError extends Error {}
export class AssistantNotFoundError extends Error {}
export class AssistantModelError extends Error {}
export class AssistantChoiceError extends Error {}
export class AssistantOffError extends Error {}
export class AssistantStoppingError extends Error {}
export class AssistantRuntimeUnavailableError extends Error {}
export class AssistantUndoError extends Error {}

const dayMs = 24 * 60 * 60 * 1000

type Pi = Awaited<ReturnType<typeof loadPi>>

async function loadPi() {
    const [durable, sqlite, schema, chord] = await Promise.all([
        import('@earendil-works/pi-durable'),
        import('@earendil-works/pi-durable/storage/sqlite/node'),
        import('@earendil-works/pi-schema'),
        import('@earendil-works/chord/context'),
    ])
    const Approval = durable.defineSignal({
        name: 'postdot.approval',
        version: 1,
        // Memory cards also carry the person's edits (ADR-106 §7); other cards send `allow` only.
        schema: schema.obj({
            allow: schema.bool(),
            // When the person answered for good: the family of the card then stops asking.
            rememberedAt: schema.opt(schema.num()),
            statement: schema.opt(schema.str({ maxLength: 1_000 })),
            scope: schema.opt(schema.oneOf(['all_projects', 'project'])),
            remove: schema.opt(schema.arr(schema.str({ maxLength: 100 }), { maxItems: 50 })),
            // The card of a bot carries what the person changed on it, as JSON.
            bot: schema.opt(schema.str({ maxLength: 40_000 })),
        }),
    })
    return { durable, sqlite, chord, Approval }
}

/** Transcripts of dots carry this in their id, and never appear among the conversations. */
const companionPrefix = 'dot-'
export const isCompanionConversation = (id: string) => /^dot-[a-f0-9-]{36}$/.test(id)

interface OpenConversation {
    readonly harness: Harness
    readonly conversation: Awaited<ReturnType<Harness['root']>>
    readonly contextWindow: number | null
    readonly contextModel: { readonly provider: string; readonly id: string }
    lastUsed: number
    watchers: number
    readonly disconnect: Set<() => Promise<void>>
    stopIndexing?: () => Promise<unknown>
    /** The project whose preferences the prompt carries (ADR-106 §6). */
    readonly memoryContext: { projectId: string | null }
    /**
     * Mid-run policy guard while an automation turn runs in this conversation
     * (issue 573 step 4); null in ordinary person-driven turns.
     */
    automationGuard: AutomationPolicyGuard | null
    /** Re-checks the installation switches for memory and web tools before a message. */
    readonly refreshMemoryTools: () => Promise<void>
    /** Browser session keys (`projectId:name`) locked by this conversation during an active run. */
    readonly browserProfiles: Set<string>
    /** Reads and clears whether a due run hit a signed-out project browser this turn. */
    readonly takeBrowserSignedOut: () => boolean
    /** Releases any browser conversation locks held by this conversation. */
    readonly releaseBrowserLocks: () => Promise<void>
    /** Records a submit the person made in Studio during browser takeover. */
    readonly noteStudioSubmit: (pageUrl: string | null) => void
}

/** Reads stored transcript entries, as a harness hook or a conversation can. */
interface StoredEntryReader {
    entries(
        query: { readonly order: 'descending' },
        limit: number,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opaque pi cursor
        cursor: any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- chord context
        context: any
    ): Promise<{
        readonly items: readonly { readonly kind: string; readonly model?: readonly unknown[] }[]
        readonly next?: unknown
    }>
}

const toolText = (text: string) => ({
    output: [{ type: 'text' as const, text }],
    isError: true,
})

const APPROVAL_SNAPSHOT_MEMO = 'postdot.approvalSnapshot'
const MEMORY_DECISION_MEMO = 'postdot.memoryDecision'
const BOT_CHOICE_MEMO = 'postdot.botChoice'
/** Set only when the signed-in person explicitly accepted a card marking a source as theirs. */
const SOURCE_OURS_APPROVED_MEMO = 'postdot.sourceOursApproved'
/** Saved when `add_source` added the source right away and then parked to ask only "is it yours?". */
const SOURCE_ADDED_TEXT_MEMO = 'postdot.sourceAddedText'
const SOURCE_OURS_DECLINED_MEMO = 'postdot.sourceOursDeclined'
/** What the conversation says under the action, once it succeeded. */
const PERMISSION_MEMO = 'postdot.permission'
/** What a dot is told in the place of an action: a card waits, for one. */
const ANSWER_MEMO = 'postdot.answer'
/** Every tool that can wait for a card, memory included. */
const preferenceWriteTools = new Set([...assistantMemoryWriteToolNames, guidelineToolName])
const approvalToolNames: ReadonlySet<string> = new Set([
    ...assistantApprovalToolNames,
    ...preferenceWriteTools,
    generateImageToolName,
    generateVideoToolName,
    createBotToolName,
    'browser_submit',
    'browser_click',
    'browser_press',
    'browser_type',
    ...lentTabApprovalTools,
])
const blockedEnvelopeRe =
    /^Tool call blocked: Not done: <untrusted_data source="[^"]+">([\s\S]*)<\/untrusted_data>$/

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isApprovalSnapshot(value: unknown): value is AssistantApprovalSnapshot {
    return (
        isRecord(value) &&
        isRecord(value.project) &&
        typeof value.project.id === 'string' &&
        typeof value.project.name === 'string' &&
        typeof value.project.timeZone === 'string' &&
        Array.isArray(value.targets)
    )
}

function readBrowserUrlFromDetails(details: unknown): string | null {
    if (!isRecord(details)) return null
    return typeof details.browserUrl === 'string' && details.browserUrl.length > 0
        ? details.browserUrl
        : null
}

function readBrowserSubmittedFromDetails(details: unknown): boolean {
    return isRecord(details) && details.browserSubmitted === true
}

function extractPublicationMediaIds(editorBody: unknown): Set<string> {
    const ids = new Set<string>()
    if (!isRecord(editorBody)) return ids
    const editor = isRecord(editorBody.editor) ? editorBody.editor : editorBody
    const profileObj = isRecord(editor.selectedTargetProfile)
        ? editor.selectedTargetProfile
        : isRecord(editor.profile)
          ? editor.profile
          : null
    const profileDef =
        profileObj && isRecord(profileObj.definition)
            ? (profileObj.definition as unknown as ChannelProfileDefinition)
            : null
    const targetContent = isRecord(editor.selectedTarget)
        ? editor.selectedTarget.content
        : isRecord(editor.draft)
          ? editor.draft.content
          : null
    if (profileDef && isRecord(targetContent)) {
        try {
            for (const ref of extractTargetMediaReferences(profileDef, targetContent)) {
                ids.add(ref.assetId)
            }
        } catch {
            // Fall through to direct structural scan below.
        }
    }
    const collectFromMediaList = (list: unknown) => {
        if (!Array.isArray(list)) return
        for (const item of list) {
            if (isRecord(item) && typeof item.assetId === 'string' && item.assetId.length > 0) {
                ids.add(item.assetId)
            }
        }
    }
    if (isRecord(targetContent)) {
        collectFromMediaList(targetContent.media)
        collectFromMediaList(targetContent.attachments)
    }
    if (isRecord(editor.draft) && isRecord(editor.draft.content)) {
        collectFromMediaList(editor.draft.content.media)
        collectFromMediaList(editor.draft.content.attachments)
    }
    if (isRecord(editor.post) && isRecord(editor.post.sourceContent)) {
        collectFromMediaList(editor.post.sourceContent.media)
        collectFromMediaList(editor.post.sourceContent.attachments)
    }
    return ids
}

function extractChannelWebsiteHost(editorBody: unknown): string | null {
    if (!isRecord(editorBody)) return null
    const editor = isRecord(editorBody.editor) ? editorBody.editor : editorBody
    const channel = isRecord(editor.channel) ? editor.channel : null
    return typeof channel?.websiteUrl === 'string' ? extractUrlHostname(channel.websiteUrl) : null
}

function extractDueApprovalTarget(editorBody: unknown): AssistantApprovalTarget | null {
    if (!isRecord(editorBody)) return null
    const editor = isRecord(editorBody.editor) ? editorBody.editor : editorBody
    const publication = isRecord(editor.publication) ? editor.publication : null
    const channel = isRecord(editor.channel) ? editor.channel : null
    const post = isRecord(editor.post) ? editor.post : null
    if (!publication || typeof publication.id !== 'string') return null
    return {
        id: publication.id,
        ...(typeof post?.id === 'string' ? { postId: post.id } : {}),
        title: typeof post?.title === 'string' ? post.title : null,
        ...(typeof channel?.id === 'string' ? { channelId: channel.id } : {}),
        channelName: typeof channel?.name === 'string' ? channel.name : 'Channel',
        ...(typeof channel?.profileId === 'string' ? { channelProfileId: channel.profileId } : {}),
        ...(typeof channel?.imageUrl === 'string' || channel?.imageUrl === null
            ? { channelImageUrl: channel.imageUrl as string | null }
            : {}),
        state: typeof publication.state === 'string' ? publication.state : 'scheduled',
        scheduledAt: typeof publication.scheduledAt === 'number' ? publication.scheduledAt : null,
    }
}

function entryUserText(entry: {
    readonly kind: string
    readonly model?: readonly unknown[]
}): string | null {
    if (entry.kind !== 'pi.user') return null
    const message = entry.model?.[0]
    if (!isRecord(message) || message.role !== 'user') return null
    if (typeof message.content === 'string') return message.content
    if (!Array.isArray(message.content)) return null
    return message.content
        .filter(part => isRecord(part) && part.type === 'text' && typeof part.text === 'string')
        .map(part => (part as { text: string }).text)
        .join('')
}

/** What Postdot itself tells a dot: a success, in its own words and not somebody else's. */
/** What a dot can use besides Postdot, and what is missing here, with who can add it. */
function companionHands(has: {
    readonly browser: string
    readonly web: boolean
    readonly images: boolean
    readonly videos: boolean
    /** Without a search service, the pages whose address the person wrote. */
    readonly pages: boolean
    readonly sources: boolean
    readonly canManageSources: boolean
    readonly sourceShell: boolean
}): string {
    const missing = [
        has.web ? '' : 'searching the web (Settings, Assistant, Web search)',
        has.browser === 'connected'
            ? ''
            : has.browser === 'unreachable'
              ? `a browser: its service does not answer (${browserSetupUrl})`
              : `a browser (${browserSetupUrl})`,
        has.images
            ? ''
            : 'making pictures (Settings, Labs, then a connection that has image models in Settings, Assistant)',
        has.videos
            ? ''
            : 'making videos (Settings, Labs, then a Google connection in Settings, Assistant)',
    ].filter(item => item !== '')
    return [
        has.web ? webToolsPromptSection : has.pages ? givenPagePromptSection : '',
        has.sources
            ? projectSourcesPromptSection
            : has.canManageSources
              ? projectSourcesManagePromptLine
              : '',
        has.sources && has.sourceShell ? exploreSourcesPromptSection : '',
        has.browser === 'connected'
            ? `${assistantBrowserPrompt} The browser is yours alone, and they can watch it beside this conversation. What you type there leaves Postdot. Pressing what sends something takes a card.`
            : '',
        has.images || has.videos
            ? 'Making a picture or a video spends money, so it takes a card. Propose one when a post needs what no photo of theirs shows, not to decorate.'
            : '',
        missing.length === 0
            ? ''
            : `Not set up on this Postdot: ${missing.join('; ')}. An administrator can add it. When something they ask for needs one of these, say so once, with who can add it and where, then do what you can without it. Never bring it up by yourself, and never twice.`,
    ]
        .filter(part => part !== '')
        .join('\n\n')
}

const companionText = (text: string): ToolExecutionResult => ({
    output: [
        {
            type: 'text',
            text: isLabeledToolResult(text) ? text : `<harness>\n${text}\n</harness>`,
        },
    ],
})

function isDisplayToolResult(
    value: unknown
): value is { readonly text: string; readonly block: AssistantBlock } {
    return isRecord(value) && typeof value.text === 'string' && 'block' in value
}

/** Tools whose words the public may read. */
const writesPosts: ReadonlySet<string> = new Set([
    'create_draft',
    'edit_draft',
    'propose_versions',
    'take_version',
])
/** The words of a post in the arguments of a call. */
const postWordsOf = (value: unknown): string =>
    Array.isArray(value)
        ? value.map(postWordsOf).join('\n')
        : isRecord(value)
          ? Object.values(value).map(postWordsOf).join('\n')
          : typeof value === 'string'
            ? value
            : ''

export function createAssistantRuntime(options: AssistantRuntimeOptions) {
    const now = options.now ?? Date.now
    const idleCloseMs = options.idleCloseMs ?? 10 * 60_000
    /** Parks a call for its card. A card nobody answers would hold the conversation for good. */
    const waitForApproval = (api: HookApi, key: SignalKey<unknown>) => ({
        sleep: { signals: [key], until: api.now() + (options.approvalWaitMs ?? 24 * 60 * 60_000) },
    })
    const index = options.conversations
    const search = options.search
    const owner = options.instanceId ?? randomUUID()
    const browserAuthorizer = createCustomHttpEndpointAuthorizer({
        privateDestinations: options.browserPrivateDestinations ?? [],
        ...(options.browserResolveHostname === undefined
            ? {}
            : { resolveHostname: options.browserResolveHostname }),
    })
    const browserOwnHosts = new Set(
        (options.browserOwnOrigins ?? [options.origin]).map(origin => {
            try {
                return new URL(origin).hostname.replace(/\.$/, '').toLowerCase()
            } catch {
                return origin.replace(/\.$/, '').toLowerCase()
            }
        })
    )
    /** Whether the browser may open this address: a public one, never this installation's own. */
    async function publicBrowserAddress(raw: unknown): Promise<boolean> {
        if (typeof raw !== 'string' || raw === '') return false
        let url: URL
        try {
            url = new URL(raw)
        } catch {
            return false
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
        if (url.username !== '' || url.password !== '') return false
        const host = url.hostname.replace(/\.$/, '').toLowerCase()
        if (host === '' || browserOwnHosts.has(host)) return false
        const check = new URL(url.href)
        check.protocol = 'https:'
        try {
            await browserAuthorizer.authorize(check.origin)
            return true
        } catch {
            return false
        }
    }
    const browserPublicText = 'Not done: the browser opens only public web addresses.'
    let tail: Promise<unknown> = Promise.resolve()
    let closing: Promise<void> | undefined
    /** What is written after an answer: its use, its title. A shutdown waits for them a moment. */
    const writing = new Set<Promise<unknown>>()
    function inBackground(work: Promise<unknown>) {
        const kept = work.catch(report).finally(() => writing.delete(kept))
        writing.add(kept)
    }
    const written = () => Promise.race([Promise.allSettled(writing), Bun.sleep(500)])
    let storageCloseFailed = false
    const workspaceWatches = new Set<{
        userId: string
        notify: (event: 'status' | 'history') => void
        close: () => void
    }>()
    function notifyHistory(userId: string) {
        for (const watch of workspaceWatches) {
            if (watch.userId === userId) watch.notify('history')
        }
    }

    let appliedSettings = options.settings.current()
    function serialize<T>(run: () => Promise<T>): Promise<T> {
        if (closing !== undefined) return Promise.reject(new AssistantStoppingError())
        const operation = tail.then(() => {
            if (storageCloseFailed) throw new AssistantRuntimeUnavailableError()
            return run()
        })
        tail = operation.catch(() => undefined)
        return operation
    }
    const keyFor = (userId: string, id: string) => `${userId}/${id}`
    const openConversations = new Map<string, Promise<OpenConversation>>()
    let pi: Promise<Pi> | undefined
    const loadedPi = () => (pi ??= loadPi())

    async function closeStorage(close: () => Promise<void>) {
        try {
            await close()
        } catch (error) {
            storageCloseFailed = true
            report(error)
            throw error
        }
    }

    async function openStorage(lib: Pi, file: string) {
        if (!options.sharedDirectory) return lib.sqlite.openNodeSqliteStorage(file)
        const { SqliteStorage } = await import('@earendil-works/pi-durable/storage/sqlite')
        const database = new lib.sqlite.NodeSqliteDatabase(
            new DatabaseSync(file, { timeout: 5_000 })
        )
        try {
            await database.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL')
            return await SqliteStorage.open(database)
        } catch (error) {
            await closeStorage(() => database.close())
            throw error
        }
    }

    /** The message's library images; null when the conversation's model takes no images. */
    async function loadMessageImages(
        userId: string,
        id: string,
        text: string
    ): Promise<ReadonlyMap<string, AssistantImageLoad> | null> {
        const references = assistantMessageMedia(text)
        if (references.length === 0) return null
        const current = options.settings.current()
        const record =
            current === undefined
                ? null
                : isCompanionConversation(id)
                  ? ((await options.companions?.of(userId, id)) ?? null)
                  : await index.read(userId, id)
        const selection =
            current === undefined || record === null
                ? undefined
                : resolveAssistantSelection(current, record.connectionId, record.model)
        if (selection === undefined || !(await modelAcceptsImages(selection))) return null
        const token =
            (await options.credentials.stored(userId)) ??
            (await serialize(() => options.credentials.ensure(userId)))
        return loadAssistantMessageImages(references, (reference, signal) =>
            loadAssistantMediaImage(reference, options.origin, token, options.dispatch, signal)
        )
    }

    function config(): AssistantActiveConfig {
        const current = options.settings.current()
        if (current === undefined) throw new AssistantOffError('The assistant is not configured')
        return current
    }

    function storageFile(userId: string, id: string): string {
        if (!/^[A-Za-z0-9_-]+$/.test(userId)) throw new Error('Unexpected user identifier')
        if (id === 'legacy') return join(options.directory, `${userId}.sqlite`)
        if (id.startsWith(companionPrefix))
            return join(options.directory, 'dots', `${id.slice(companionPrefix.length)}.sqlite`)
        if (!/^[a-f0-9-]{36}$/.test(id)) throw new AssistantNotFoundError()
        return join(options.directory, userId, `${id}.sqlite`)
    }

    async function adopt(userId: string) {
        const file = await stat(storageFile(userId, 'legacy')).catch(error => {
            if (error.code !== 'ENOENT') throw error
            return null
        })
        if (file === null || (await index.read(userId, 'legacy'))) return
        const current = config()
        await index.create(
            userId,
            'legacy',
            current.defaultModel,
            Math.floor(file.mtimeMs),
            current.defaultConnectionId,
            null
        )
        await syncSearch({ userId, id: 'legacy' }).catch(report)
    }

    async function row(userId: string, id: string): Promise<AssistantConversationRow> {
        const record = await index.read(userId, id)
        if (record === null) throw new AssistantNotFoundError()
        return record
    }

    async function createAssistantApi(userId: string) {
        const token = await options.credentials.stored(userId)
        if (token === null) return null
        let revoked = false
        const api: AssistantApi = {
            removedSourceName: async (projectId, id) =>
                options.sources?.store.removedName(projectId, id, now() - sourceRemovalGraceMs) ??
                null,
            now,
            ...(options.alertChannels === undefined
                ? {}
                : { alertChannels: () => options.alertChannels!(userId) }),
            async call(method, path, body, structureAcknowledgement) {
                const request = new Request(`${options.origin}${path}`, {
                    method,
                    headers: {
                        authorization: `Bearer ${token}`,
                        accept: 'application/json',
                        // The assistant must write threads, replies and quotes in their fields.
                        [structuredTextHeader]: 'require',
                        ...(structureAcknowledgement === undefined
                            ? {}
                            : { [structureAcknowledgementHeader]: structureAcknowledgement }),
                        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
                const response = await options.dispatch(request)
                if (response.status === 401) revoked = true
                const type = response.headers.get('content-type') ?? ''
                if (response.ok && type.startsWith('image/'))
                    return {
                        status: response.status,
                        body: {
                            image: {
                                data: Buffer.from(await response.arrayBuffer()).toString('base64'),
                                mimeType: type,
                            },
                        },
                    }
                const text = await response.text()
                let parsed: unknown = null
                try {
                    parsed = text === '' ? null : JSON.parse(text)
                } catch {
                    parsed = null
                }
                return { status: response.status, body: parsed }
            },
        }
        return { api, isRevoked: () => revoked }
    }

    /**
     * The channel ids one automation tool call targets, resolved through the
     * owner's own API access (issue 573 step 4): channel names become ids,
     * and publication or post targets become their channels. Null when any
     * target cannot be resolved, which a scoped automation refuses.
     */
    async function resolveAutomationCallChannels(
        call: { readonly name: string; readonly arguments: Record<string, unknown> },
        userId: string,
        projectId: string
    ): Promise<readonly string[] | null> {
        const client = await createAssistantApi(userId)
        if (client === null) return null
        const api = client.api
        const args = call.arguments
        const wanted: string[] = []
        if (typeof args.channelId === 'string' && args.channelId.length > 0)
            wanted.push(args.channelId)
        for (const field of ['channelIds', 'channels'] as const) {
            const value = args[field]
            if (!Array.isArray(value)) continue
            for (const item of value) {
                if (typeof item === 'string' && item.length > 0) wanted.push(item)
            }
        }
        if (wanted.length > 0) {
            const response = await api.call(
                'GET',
                `/api/projects/${encodeURIComponent(projectId)}/channels`
            )
            if (response.status >= 400 || !isRecord(response.body)) return null
            const channels = (Array.isArray(response.body.channels) ? response.body.channels : [])
                .filter(isRecord)
                .map(channel => ({
                    id: String(channel.id ?? ''),
                    name: String(channel.name ?? ''),
                }))
            const resolved: string[] = []
            for (const nameOrId of wanted) {
                const match =
                    channels.find(channel => channel.id === nameOrId) ??
                    channels.find(channel => channel.name.toLowerCase() === nameOrId.toLowerCase())
                if (match === undefined || match.id.length === 0) return null
                resolved.push(match.id)
            }
            return resolved
        }
        const publicationIds: string[] = []
        if (typeof args.publication === 'string' && args.publication.length > 0)
            publicationIds.push(args.publication)
        if (Array.isArray(args.publications)) {
            for (const item of args.publications) {
                if (typeof item === 'string' && item.length > 0) publicationIds.push(item)
            }
        }
        if (publicationIds.length > 0) {
            const resolved: string[] = []
            for (const publicationId of publicationIds) {
                const response = await api.call(
                    'GET',
                    `/api/projects/${encodeURIComponent(projectId)}/publications/${encodeURIComponent(publicationId)}/editor`
                )
                const publication =
                    isRecord(response.body) && isRecord(response.body.editor)
                        ? response.body.editor.publication
                        : undefined
                if (response.status >= 400 || !isRecord(publication)) return null
                if (typeof publication.channelId !== 'string' || publication.channelId.length === 0)
                    return null
                resolved.push(publication.channelId)
            }
            return resolved
        }
        if (typeof args.post === 'string' && args.post.length > 0) {
            const response = await api.call(
                'GET',
                `/api/projects/${encodeURIComponent(projectId)}/posts/${encodeURIComponent(args.post)}`
            )
            if (response.status >= 400 || !isRecord(response.body) || !isRecord(response.body.post))
                return null
            const publications = Array.isArray(response.body.post.publications)
                ? response.body.post.publications
                : []
            const resolved: string[] = []
            for (const publication of publications) {
                if (!isRecord(publication)) continue
                if (typeof publication.channelId === 'string' && publication.channelId.length > 0)
                    resolved.push(publication.channelId)
            }
            return resolved.length > 0 ? resolved : null
        }
        return null
    }

    /** Runs one of Postdot's tools; those on a whole post share one transaction with their check. */
    async function runTool(
        userId: string,
        tool: (typeof assistantAllTools)[number],
        args: Record<string, unknown>,
        api: AssistantApi,
        snapshot: AssistantApprovalSnapshot | undefined
    ) {
        const run = async () => {
            const updated =
                tool.name === 'edit_draft' && snapshot
                    ? await api.beforeDraftEdit?.(snapshot)
                    : undefined
            const result = await tool.run(args, api, snapshot)
            await updated?.()
            if (tool.name === 'edit_draft' && snapshot?.post)
                await options.voice?.editedPost(userId, snapshot.project.id, snapshot.post.id)
            return result
        }
        return postActionTools.has(tool.name) && options.postActionTransaction
            ? options.postActionTransaction(
                  run,
                  snapshot?.post === undefined
                      ? undefined
                      : { projectId: snapshot.project.id, postId: snapshot.post.id }
              )
            : run()
    }

    async function loadApprovalSnapshots(
        harness: Harness,
        view: Parameters<AssistantFrameTracker['next']>[0],
        context: Pi['chord']['BACKGROUND_CONTEXT'],
        userId: string
    ): Promise<
        Map<string, AssistantApprovalSnapshot | AssistantMemorySnapshot | ProjectGuidelineSnapshot>
    > {
        const snapshots = new Map<
            string,
            AssistantApprovalSnapshot | AssistantMemorySnapshot | ProjectGuidelineSnapshot
        >()
        const live = isRecord(view.docs['pi.live']) ? view.docs['pi.live'] : {}
        const tools = Array.isArray(live.tools) ? live.tools : []
        for (const slot of tools) {
            if (
                !isRecord(slot) ||
                slot.status !== 'sleeping' ||
                !approvalToolNames.has(String(slot.name)) ||
                typeof slot.taskId !== 'number'
            )
                continue
            const task = await harness.getTask(
                slot.taskId as Parameters<Harness['getTask']>[0],
                context
            )
            const memo =
                task && 'memos' in task && isRecord(task.memos)
                    ? task.memos[APPROVAL_SNAPSHOT_MEMO]
                    : undefined
            if (
                isApprovalSnapshot(memo) ||
                isAssistantMemorySnapshot(memo) ||
                (isProjectGuidelineSnapshot(memo) &&
                    (await options.guidelines?.canManage(userId, memo.project.id)))
            )
                snapshots.set(String(slot.callId), memo)
        }
        return snapshots
    }

    /** The dot behind a transcript, with a record as every open conversation has one. */
    async function openCompanion(userId: string, id: string): Promise<OpenConversation> {
        const companion = isCompanionConversation(id)
            ? await options.companions?.of(userId, id)
            : undefined
        if (companion == null) throw new AssistantNotFoundError()
        const { connectionId, model, reasoningLevel } = companion
        return openConversation(
            {
                userId,
                id,
                connectionId,
                model,
                reasoningLevel,
                title: '',
                createdAt: now(),
                updatedAt: now(),
                lastMessageAt: now(),
                pinned: 0,
                named: 1,
                pending: 0,
                projectId: null,
            },
            companion
        )
    }

    async function openConversation(
        record: AssistantConversationRow,
        companion?: Companion
    ): Promise<OpenConversation> {
        const { userId, id, connectionId, model, reasoningLevel } = record
        const due = companion === undefined ? await options.due?.run(userId, id) : undefined
        const current = config()
        const selected = resolveAssistantSelection(current, connectionId, model)
        const enabled = selected !== undefined
        const settings: AssistantProviderConfig = selected ?? {
            provider: 'openai-compatible',
            baseUrl: 'http://127.0.0.1:0/v1',
            model: model || 'unavailable',
            contextWindow: null,
            limits: current.limits,
        }
        const lib = await loadedPi()
        const access = await createModelAccess(settings, id)
        const byName = new Map(assistantAllTools.map(tool => [tool.name, tool]))
        // Image generation parks through the same approval flow, keyed by its spec here;
        // its definition is installed separately below, only while Labs allows it.
        if (options.images !== undefined) byName.set(generateImageToolName, generateImageToolSpec)
        if (options.videos !== undefined) byName.set(generateVideoToolName, generateVideoToolSpec)
        for (const tool of companion?.specs ?? []) byName.set(tool.name, tool)
        // A dot keeps its browser when its transcript is renewed: the browser knows it by its name.
        const browserConversation = companion?.session ?? id
        // Set by background automation turns (issue 573 step 4) and cleared by
        // ordinary turns, so the hooks below enforce the run's grant mid-turn.
        const automationGuardRef: { current: AutomationPolicyGuard | null } = { current: null }
        const window = access.contextWindow
        const reserve = Math.min(16_384, Math.floor(window / 4))
        const thinkingLevel: AssistantReasoningLevel =
            reasoningLevel !== null &&
            isAssistantReasoningLevel(reasoningLevel) &&
            access.reasoningLevels.includes(reasoningLevel)
                ? reasoningLevel
                : 'off'

        // A model that reads no pictures would only be told that it was given one.
        const seesImages = access.model.input.includes('image')
        const offeredTools = [
            ...assistantAllTools.filter(
                tool =>
                    (seesImages || tool.name !== seeDesignToolName) &&
                    companion?.offers(tool.name) !== false
            ),
            ...(companion?.specs ?? []),
        ]
        const postdotTools = offeredTools.map(tool =>
            lib.durable.defineTool({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
                ...((companion !== undefined ? dotWaitingToolNames : waitingToolNames).has(
                    tool.name
                )
                    ? { deferred: true as const }
                    : {}),
                prepareArguments: (args: unknown) => {
                    const given = withoutEmptyOptions(args, tool.parameters)
                    return (tool.prepare?.(given) ?? given) as Record<string, unknown>
                },
                async execute(
                    args: Record<string, unknown>,
                    execApi,
                    context
                ): Promise<ToolExecutionResult> {
                    const answer = companion && (await execApi.memo(ANSWER_MEMO, context))
                    if (typeof answer === 'string') return companionText(answer)
                    const rawSnapshot = await execApi.memo(APPROVAL_SNAPSHOT_MEMO, context)
                    const snapshot = isApprovalSnapshot(rawSnapshot) ? rawSnapshot : undefined
                    // A granted automation action (issue 573 step 4) runs on the
                    // setup grant alone; every other approval tool still needs
                    // its pinned snapshot.
                    if (
                        tool.approval &&
                        snapshot === undefined &&
                        automationGuardRef.current?.allows(execApi.callId) !== true
                    )
                        return toolText('Not done: approval details are missing. Ask again.')
                    const client = await createAssistantApi(userId)
                    if (client === null)
                        return toolText(
                            'Not done: the assistant has no access for this person. They can send a new message to restore it.'
                        )
                    try {
                        if (
                            companion === undefined &&
                            (await execApi.memo(SOURCE_OURS_DECLINED_MEMO, context)) === true
                        ) {
                            const addedText = await execApi.memo(SOURCE_ADDED_TEXT_MEMO, context)
                            const base =
                                typeof addedText === 'string' && addedText !== ''
                                    ? `${addedText}\n`
                                    : ''
                            return {
                                output: [
                                    {
                                        type: 'text' as const,
                                        text: untrustedData(
                                            tool.name,
                                            `${base}The person declined marking it as theirs, so the source stays in place (not marked as ours).`
                                        ),
                                    },
                                ],
                            }
                        }
                        if (
                            companion === undefined &&
                            (tool.name === setSourceOursToolName ||
                                snapshot?.sourceOurs !== undefined)
                        ) {
                            const approved =
                                (await execApi.memo(SOURCE_OURS_APPROVED_MEMO, context)) === true
                            const ours = snapshot?.sourceOurs
                            if (
                                !approved ||
                                snapshot === undefined ||
                                ours === undefined ||
                                sourcesAccess === undefined ||
                                sourcesAccess.canManageProject === undefined
                            )
                                return toolText(
                                    'Not done: only a person can say that a source is theirs, on the confirmation card.'
                                )
                            if (
                                !(await sourcesAccess.canManageProject(userId, snapshot.project.id))
                            )
                                return toolText(
                                    'Not done: only project editors can manage sources.'
                                )
                            const live = await sourcesAccess.store.get(
                                snapshot.project.id,
                                ours.sourceId
                            )
                            if (live === null)
                                return toolText(
                                    'Not done: this source is no longer in the project.'
                                )
                            if (
                                live.kind !== ours.kind ||
                                (ours.address !== undefined && live.address !== ours.address)
                            )
                                return toolText(
                                    'Not done: this source changed since the card was shown. Review it and ask again.'
                                )
                            const updated = await sourcesAccess.store.setOurs(
                                snapshot.project.id,
                                ours.sourceId,
                                ours.ours ? { actorId: userId, at: now() } : null
                            )
                            if (updated === null)
                                return toolText(
                                    'Not done: this source is no longer in the project.'
                                )
                            const addedText = await execApi.memo(SOURCE_ADDED_TEXT_MEMO, context)
                            const resultText =
                                typeof addedText === 'string' && addedText !== ''
                                    ? `${addedText}\nMarked as yours.${updated.kind === 'repository' ? ' Open issues stay never covered.' : ''}`
                                    : ours.ours
                                      ? `${updated.name} (id ${updated.id}) is now marked as yours.${updated.kind === 'repository' ? ' Open issues stay never covered.' : ''}`
                                      : `${updated.name} (id ${updated.id}) is no longer marked as yours.`
                            return {
                                output: [
                                    {
                                        type: 'text' as const,
                                        text: untrustedData(tool.name, resultText),
                                    },
                                ],
                            }
                        }
                        const basis = tool.grounded?.(args)
                        if (basis !== undefined && !wroteWords(await personSaid(context), basis))
                            return toolText(
                                'Not done: copy the exact words they wrote. When they did not ask for this, leave it.'
                            )
                        // A lasting rule is written from their message alone.
                        if (basis !== undefined && (await conversationWork(context)).readOutside)
                            return toolText(
                                'Not kept: you read something from outside for this message. Do what they ask for this post; a rule for the next ones is kept when they say it on its own.'
                            )
                        const copied = await copiedFrom(tool.name, args, client.api, context)
                        if (copied !== null)
                            return toolText(
                                `Not done: “${copied.passage}” is word for word what ${copied.name} wrote. The method takes their way of doing, never their sentences: say it another way.`
                            )
                        const result = await runTool(
                            userId,
                            tool,
                            // Both texts of a trial come from the model of this conversation.
                            tool.name === useMethodToolName
                                ? { ...args, by: { connectionId, model } }
                                : args,
                            companion?.within(client.api) ?? client.api,
                            snapshot
                        )
                        const shown = isDisplayToolResult(result) ? result.block : undefined
                        const sourceMeta = isSourceToolResult(result) ? result.source : undefined
                        const baseText =
                            typeof result === 'string'
                                ? result
                                : isRecord(result) && typeof result.text === 'string'
                                  ? result.text
                                  : ''
                        const followUp =
                            tool.write === true || shown !== undefined
                                ? await companion?.did(
                                      { id: execApi.callId, name: tool.name, arguments: args },
                                      snapshot,
                                      baseText,
                                      shown,
                                      sourceMeta
                                  )
                                : undefined
                        const text =
                            typeof followUp === 'string' && followUp !== ''
                                ? `${baseText}\n${followUp}`
                                : baseText
                        const image =
                            isRecord(result) && isRecord(result.image) ? result.image : null
                        if (image !== null)
                            return {
                                output: [
                                    { type: 'text' as const, text: untrustedData(tool.name, text) },
                                    {
                                        type: 'image' as const,
                                        data: String(image.data),
                                        mimeType: String(image.mimeType),
                                    },
                                ],
                            }
                        if (isDisplayToolResult(result))
                            return {
                                output: [
                                    { type: 'text' as const, text: untrustedData(tool.name, text) },
                                ],
                                details: { block: result.block },
                            }
                        // A draft's cited web sources: kept only when this conversation read them.
                        const cited =
                            tool.name === 'create_draft' && Array.isArray(args.sources)
                                ? citedSources(args.sources, await retrievedWebSources(context))
                                : undefined
                        const note =
                            cited !== undefined && cited.dropped > 0
                                ? `\n${cited.dropped} source address(es) were not retrieved in this conversation and are not shown.`
                                : ''
                        const output = [
                            { type: 'text' as const, text: untrustedData(tool.name, text + note) },
                        ]
                        if (cited?.block !== undefined)
                            return { output, details: { block: cited.block } }
                        return { output }
                    } catch (error) {
                        if (client.isRevoked()) {
                            await options.credentials.invalidate(userId)
                            return toolText(
                                'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.'
                            )
                        }
                        if (error instanceof AssistantToolError) {
                            return {
                                ...toolText(`Not done: ${untrustedData(tool.name, error.message)}`),
                                details: {
                                    displayError: `Not done: ${error.message.slice(0, 400)}`,
                                },
                            }
                        }
                        report(error)
                        return toolText('Not done: Postdot could not complete this action.')
                    }
                },
            })
        )
        // Web search (SPEC-019): the tools exist while the Labs switch is on and a search service
        // is configured. Their results carry the retrieved addresses, so draft citations can be
        // checked later.
        const web = options.web
        let webTools = (await web?.current()) !== undefined
        // Set once the conversation opens; tools run only after that.
        let transcript: StoredEntryReader | undefined
        async function retrievedWebSources(
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ): Promise<Map<string, WebSource>> {
            const sources = new Map<string, WebSource>()
            const reader = transcript
            if (reader === undefined) return sources
            let cursor: unknown
            for (let pages = 0; pages < 10; pages += 1) {
                const page = await reader.entries({ order: 'descending' }, 200, cursor, context)
                for (const entry of page.items)
                    for (const message of entry.model ?? [])
                        if (isRecord(message) && message.role === 'toolResult')
                            for (const source of readWebSources(message.details))
                                if (!sources.has(source.url)) sources.set(source.url, source)
                if (page.next === undefined) break
                cursor = page.next
            }
            return sources
        }
        const webToolDefinitions =
            web === undefined
                ? []
                : [...assistantWebToolDeclarations, givenPageToolDeclaration].map(tool =>
                      lib.durable.defineTool({
                          name: tool.name,
                          description: tool.description,
                          parameters: tool.parameters as unknown as Record<string, unknown>,
                          async execute(
                              args: Record<string, unknown>,
                              _api: unknown,
                              context: Pi['chord']['BACKGROUND_CONTEXT']
                          ): Promise<ToolExecutionResult> {
                              try {
                                  const result = await runAssistantWebTool(
                                      tool.name,
                                      args,
                                      web,
                                      now,
                                      undefined,
                                      () => personSaid(context)
                                  )
                                  if (tool.name !== 'web_search' && result.sources.length > 0)
                                      await companion?.pagesRead(result.sources)
                                  const output = [{ type: 'text' as const, text: result.text }]
                                  if (result.sources.length === 0)
                                      return result.text.startsWith('Not done:')
                                          ? { output, isError: true }
                                          : { output }
                                  return {
                                      output,
                                      details: {
                                          webSources: result.sources.map(source => ({
                                              ...source,
                                          })),
                                      },
                                  }
                              } catch (error) {
                                  report(error)
                                  return toolText('Not done: Postdot could not read the web.')
                              }
                          },
                      })
                  )
        /** Searching where it is set up; else only the pages the person points at. */
        const offeredWebTools = () =>
            webToolDefinitions.filter((_, index) =>
                webTools
                    ? index < assistantWebToolDeclarations.length
                    : !due && index >= assistantWebToolDeclarations.length
            )
        /** A sentence of an account the methods in use were drawn from; they may quote it themselves. */
        async function copiedFrom(
            tool: string,
            args: Record<string, unknown>,
            api: AssistantApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) {
            if (options.methods === undefined || !writesPosts.has(tool)) return null
            const { id: projectId } = await resolveAssistantToolProject(api, args.project)
            const found = await options.methods.copied(projectId, postWordsOf(args))
            return found === null || wroteWords(await personSaid(context), found.passage)
                ? null
                : found
        }
        const personSaid = async (context: Pi['chord']['BACKGROUND_CONTEXT']): Promise<string> =>
            companion !== undefined
                ? companion.said()
                : transcript === undefined
                  ? ''
                  : ownWords(await storedUserTexts(transcript, context)).join('\n')
        /** The project the conversation is in, as its last message said. */
        const memoryContext: { projectId: string | null } = { projectId: null }
        const sourcesAccess = options.sources
        async function canAccessSourceProject(projectId: string): Promise<boolean> {
            if (sourcesAccess === undefined) return false
            if (companion !== undefined) {
                const open = await companion.openProjects()
                if (!open.includes(projectId)) return false
            }
            return sourcesAccess.canAccessProject(userId, projectId)
        }
        async function resolveSourceDefaultProject(): Promise<
            { readonly projectId: string } | { readonly error: string }
        > {
            if (companion !== undefined) {
                const open = await companion.openProjects()
                if (open.length === 1) return { projectId: open[0]! }
                if (open.length > 1)
                    return {
                        error: 'You work on several projects: pass projectId to choose which project’s sources to search.',
                    }
                return { error: 'No projects are open to this bot.' }
            }
            if (memoryContext.projectId !== null) return { projectId: memoryContext.projectId }
            return { error: 'Specify projectId to search a project’s sources.' }
        }
        async function hasAccessibleSources(): Promise<boolean> {
            if (sourcesAccess === undefined) return false
            try {
                if (companion !== undefined) {
                    const open = await companion.openProjects()
                    for (const pid of open) {
                        if (!(await sourcesAccess.canAccessProject(userId, pid))) continue
                        if ((await sourcesAccess.store.list(pid)).length > 0) return true
                    }
                    return false
                }
                const pid = memoryContext.projectId
                if (pid === null) return false
                if (!(await sourcesAccess.canAccessProject(userId, pid))) return false
                return (await sourcesAccess.store.list(pid)).length > 0
            } catch (error) {
                report(error)
                return false
            }
        }
        let sourceToolsOffered = await hasAccessibleSources()
        let sourceShellTools =
            sourceToolsOffered && ((await sourcesAccess?.shellEnabled()) ?? false)
        const sourceToolDefinitions =
            sourcesAccess === undefined
                ? []
                : projectSourceToolDeclarations.map(tool =>
                      lib.durable.defineTool({
                          name: tool.name,
                          description: tool.description,
                          parameters: tool.parameters as unknown as Record<string, unknown>,
                          async execute(
                              args: Record<string, unknown>
                          ): Promise<ToolExecutionResult> {
                              try {
                                  const result = await runProjectSourceTool(tool.name, args, {
                                      store: sourcesAccess.store,
                                      canAccessProject: canAccessSourceProject,
                                      defaultProjectId: memoryContext.projectId,
                                      resolveDefaultProject: resolveSourceDefaultProject,
                                      shellEnabled: sourcesAccess.shellEnabled,
                                  })
                                  const reads = result.reads ?? []
                                  if (reads.length > 0) await companion?.sourcesRead(reads)
                                  return {
                                      output: [{ type: 'text' as const, text: result.text }],
                                      details: { sourceReads: reads.map(read => ({ ...read })) },
                                      ...(result.isError ? { isError: true } : {}),
                                  }
                              } catch (error) {
                                  report(error)
                                  return toolText(
                                      'Not done: Postdot could not read the project sources.'
                                  )
                              }
                          },
                      })
                  )
        const exploreSourceToolDefinition =
            sourcesAccess === undefined
                ? []
                : [
                      lib.durable.defineTool({
                          name: exploreSourcesToolDeclaration.name,
                          description: exploreSourcesToolDeclaration.description,
                          parameters: exploreSourcesToolDeclaration.parameters as unknown as Record<
                              string,
                              unknown
                          >,
                          async execute(
                              args: Record<string, unknown>
                          ): Promise<ToolExecutionResult> {
                              try {
                                  const result = await runProjectSourceTool(
                                      exploreSourcesToolDeclaration.name,
                                      args,
                                      {
                                          store: sourcesAccess.store,
                                          canAccessProject: canAccessSourceProject,
                                          defaultProjectId: memoryContext.projectId,
                                          resolveDefaultProject: resolveSourceDefaultProject,
                                          shellEnabled: sourcesAccess.shellEnabled,
                                      }
                                  )
                                  return {
                                      output: [{ type: 'text' as const, text: result.text }],
                                      ...(result.isError ? { isError: true } : {}),
                                  }
                              } catch (error) {
                                  report(error)
                                  return toolText(
                                      'Not done: Postdot could not run the source shell.'
                                  )
                              }
                          },
                      }),
                  ]
        // Image generation (Track A1): like the web tools it exists only while its Labs
        // switch is on, but unlike them it writes and spends, so the approvals extension
        // parks every call (`generateImageToolSpec` in `byName` above) and this execute
        // refuses to run without the pinned snapshot. Scheduled due turns never offer it.
        const images = options.images
        let imageTools = (await images?.current({ connectionId, chatModel: model })) ?? false
        const imageToolDefinitions =
            images === undefined
                ? []
                : [
                      lib.durable.defineTool({
                          name: generateImageToolDeclaration.name,
                          description: generateImageToolDeclaration.description,
                          parameters: generateImageToolDeclaration.parameters as unknown as Record<
                              string,
                              unknown
                          >,
                          async execute(
                              args: Record<string, unknown>,
                              execApi,
                              context
                          ): Promise<ToolExecutionResult> {
                              const answer = companion && (await execApi.memo(ANSWER_MEMO, context))
                              if (typeof answer === 'string') return companionText(answer)
                              const rawSnapshot = await execApi.memo(
                                  APPROVAL_SNAPSHOT_MEMO,
                                  context
                              )
                              const snapshot = isApprovalSnapshot(rawSnapshot)
                                  ? rawSnapshot
                                  : undefined
                              if (snapshot === undefined)
                                  return toolText(
                                      'Not done: approval details are missing. Ask again.'
                                  )
                              const client = await createAssistantApi(userId)
                              if (client === null)
                                  return toolText(
                                      'Not done: the assistant has no access for this person. They can send a new message to restore it.'
                                  )
                              try {
                                  const result = await runGenerateImageTool(
                                      args,
                                      companion?.within(client.api) ?? client.api,
                                      snapshot,
                                      images,
                                      {
                                          userId,
                                          connectionId,
                                          chatModel: model,
                                          callId: execApi.callId,
                                      },
                                      now
                                  )
                                  await companion?.did(
                                      {
                                          id: execApi.callId,
                                          name: generateImageToolName,
                                          arguments: args,
                                      },
                                      snapshot,
                                      result.text,
                                      result.block
                                  )
                                  return {
                                      output: [
                                          {
                                              type: 'text' as const,
                                              text: untrustedData(
                                                  generateImageToolName,
                                                  result.text
                                              ),
                                          },
                                      ],
                                      details: { block: result.block },
                                  }
                              } catch (error) {
                                  if (client.isRevoked()) {
                                      await options.credentials.invalidate(userId)
                                      return toolText(
                                          'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.'
                                      )
                                  }
                                  if (error instanceof AssistantToolError) {
                                      return {
                                          ...toolText(
                                              `Not done: ${untrustedData(generateImageToolName, error.message)}`
                                          ),
                                          details: {
                                              displayError: `Not done: ${error.message.slice(0, 400)}`,
                                          },
                                      }
                                  }
                                  report(error)
                                  return toolText('Not done: Postdot could not generate the image.')
                              }
                          },
                      }),
                  ]
        // Video generation (Track A3): same shape as images, but execute only
        // queues a runner job — the provider call happens later in the leased
        // media generation runtime, never inside this turn.
        const videos = options.videos
        let videoTools = (await videos?.current({ connectionId, chatModel: model })) ?? false
        const videoToolDefinitions =
            videos === undefined
                ? []
                : [
                      lib.durable.defineTool({
                          name: generateVideoToolDeclaration.name,
                          description: generateVideoToolDeclaration.description,
                          parameters: generateVideoToolDeclaration.parameters as unknown as Record<
                              string,
                              unknown
                          >,
                          async execute(
                              args: Record<string, unknown>,
                              execApi,
                              context
                          ): Promise<ToolExecutionResult> {
                              const answer = companion && (await execApi.memo(ANSWER_MEMO, context))
                              if (typeof answer === 'string') return companionText(answer)
                              const rawSnapshot = await execApi.memo(
                                  APPROVAL_SNAPSHOT_MEMO,
                                  context
                              )
                              const snapshot = isApprovalSnapshot(rawSnapshot)
                                  ? rawSnapshot
                                  : undefined
                              if (snapshot === undefined)
                                  return toolText(
                                      'Not done: approval details are missing. Ask again.'
                                  )
                              const client = await createAssistantApi(userId)
                              if (client === null)
                                  return toolText(
                                      'Not done: the assistant has no access for this person. They can send a new message to restore it.'
                                  )
                              try {
                                  const result = await runGenerateVideoTool(
                                      args,
                                      companion?.within(client.api) ?? client.api,
                                      snapshot,
                                      videos,
                                      {
                                          userId,
                                          connectionId,
                                          callId: execApi.callId,
                                      },
                                      now
                                  )
                                  await companion?.did(
                                      {
                                          id: execApi.callId,
                                          name: generateVideoToolName,
                                          arguments: args,
                                      },
                                      snapshot,
                                      result.text,
                                      result.block
                                  )
                                  return {
                                      output: [
                                          {
                                              type: 'text' as const,
                                              text: untrustedData(
                                                  generateVideoToolName,
                                                  result.text
                                              ),
                                          },
                                      ],
                                      details: { block: result.block },
                                  }
                              } catch (error) {
                                  if (client.isRevoked()) {
                                      await options.credentials.invalidate(userId)
                                      return toolText(
                                          'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.'
                                      )
                                  }
                                  if (error instanceof AssistantToolError) {
                                      return {
                                          ...toolText(
                                              `Not done: ${untrustedData(generateVideoToolName, error.message)}`
                                          ),
                                          details: {
                                              displayError: `Not done: ${error.message.slice(0, 400)}`,
                                          },
                                      }
                                  }
                                  report(error)
                                  return toolText('Not done: Postdot could not queue the video.')
                              }
                          },
                      }),
                  ]
        // A bot of the person, proposed on a card (ADR-118 §12). Scheduled runs never offer it.
        const companions = due || companion !== undefined ? undefined : options.companions
        if (companions !== undefined) byName.set(createBotToolName, createBotTool)
        const botToolDefinitions =
            companions === undefined
                ? []
                : [
                      lib.durable.defineTool({
                          name: createBotTool.name,
                          description: createBotTool.description,
                          parameters: createBotTool.parameters,
                          async execute(
                              _args: Record<string, unknown>,
                              execApi,
                              context
                          ): Promise<ToolExecutionResult> {
                              const pinned = await execApi.memo(APPROVAL_SNAPSHOT_MEMO, context)
                              const choice = await execApi.memo(BOT_CHOICE_MEMO, context)
                              if (!isApprovalSnapshot(pinned) || pinned.bot === undefined)
                                  return toolText(
                                      'Not done: approval details are missing. Ask again.'
                                  )
                              try {
                                  const said =
                                      transcript === undefined
                                          ? []
                                          : ownWords(await storedUserTexts(transcript, context))
                                  const {
                                      id: dotId,
                                      name,
                                      face,
                                  } = await companions.create(
                                      userId,
                                      pinned,
                                      readBotChoice(choice),
                                      said[0] ?? ''
                                  )
                                  const block: AssistantBlock = { kind: 'bot', dotId, name, face }
                                  return {
                                      output: [
                                          {
                                              type: 'text' as const,
                                              text: `${name} exists now and writes to them first, in its own conversation. They see the way to it: say nothing more than a word.`,
                                          },
                                      ],
                                      details: { block },
                                  }
                              } catch (error) {
                                  if (error instanceof AssistantToolError)
                                      return {
                                          ...toolText(`Not done: ${error.message}`),
                                          details: {
                                              displayError: `Not done: ${error.message.slice(0, 400)}`,
                                          },
                                      }
                                  report(error)
                                  return toolText('Not done: Postdot could not create the bot.')
                              }
                          },
                      }),
                  ]
        /** A bot always waits for its card, whatever the person lets the Assistant do alone. */
        async function botBeforeTool(
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) {
            const state = await api.readSignal(lib.Approval, call.id, context)
            if (state?.kind === 'expired') return { block: 'Not done: nobody approved it.' }
            if (state?.kind === 'value') {
                if (!state.value.allow)
                    return { block: 'Not done: the person does not want this bot.' }
                const { bot } = state.value
                if (bot !== undefined)
                    await api.memo(BOT_CHOICE_MEMO, JSON.parse(bot) as JsonValue, context)
                return undefined
            }
            if (!isApprovalSnapshot(await api.memo(APPROVAL_SNAPSHOT_MEMO, context))) {
                try {
                    const said =
                        (await conversationWork(context)).everReadOutside || due != null
                            ? ''
                            : (ownWords((await storedUserTexts(api, context)).slice(0, 1))[0] ?? '')
                    const snapshot = await companions!.propose(userId, call.arguments, said)
                    await api.memo(
                        APPROVAL_SNAPSHOT_MEMO,
                        snapshot as unknown as JsonValue,
                        context
                    )
                } catch (error) {
                    if (error instanceof AssistantToolError)
                        return { block: `Not done: ${error.message}` }
                    report(error)
                    return { block: 'Not done: Postdot could not complete this action.' }
                }
            }
            return waitForApproval(api, lib.Approval.key(call.id))
        }
        const browser = options.browser
        const browserProfiles = new Set<string>()
        let browserSignedOut = false
        const browserSessionKey = (projectId: string, name: string) => `${projectId}:${name}`
        const lastBrowserPageByProfile = new Map<
            string,
            { readonly url: string | null; readonly origin: string | null }
        >()
        // Pages reached at or after a submit in this run anchor a recorded
        // publication address. Pages merely visited are tracked too, so a
        // submit the person made during takeover (which the browser routes
        // report through noteStudioSubmit) can anchor the pages after it.
        let browserSubmitSeen = false
        const pagesAfterBrowserSubmit = new Set<string>()
        const visitedBrowserUrls = new Set<string>()
        function recordBrowserPage(
            sessionKey: string,
            result: Record<string, unknown>,
            submitted = false
        ) {
            const url = typeof result.url === 'string' ? result.url : null
            const origin =
                (typeof result.origin === 'string' ? extractUrlOrigin(result.origin) : null) ??
                extractUrlOrigin(url)
            if (submitted) browserSubmitSeen = true
            if (url !== null) visitedBrowserUrls.add(url)
            if (browserSubmitSeen && url !== null) pagesAfterBrowserSubmit.add(url)
            if (url !== null || origin !== null) {
                lastBrowserPageByProfile.set(sessionKey, { url, origin })
            }
            return { url, origin }
        }
        function noteStudioSubmit(pageUrl: string | null) {
            browserSubmitSeen = true
            if (pageUrl !== null) {
                pagesAfterBrowserSubmit.add(pageUrl)
                visitedBrowserUrls.add(pageUrl)
            }
        }
        async function retrievedBrowserUrls(context: Pi['chord']['BACKGROUND_CONTEXT']): Promise<{
            readonly afterSubmit: Set<string>
            readonly observed: Set<string>
        }> {
            const afterSubmit = new Set<string>(pagesAfterBrowserSubmit)
            const observed = new Set<string>(visitedBrowserUrls)
            const reader = transcript
            if (reader === undefined) return { afterSubmit, observed }
            const results: { readonly submitted: boolean; readonly url: string | null }[] = []
            let cursor: unknown
            for (let pages = 0; pages < 10; pages += 1) {
                const page = await reader.entries({ order: 'descending' }, 200, cursor, context)
                for (const entry of page.items)
                    for (const message of entry.model ?? [])
                        if (isRecord(message) && message.role === 'toolResult') {
                            results.push({
                                submitted: readBrowserSubmittedFromDetails(message.details),
                                url: readBrowserUrlFromDetails(message.details),
                            })
                        }
                if (page.next === undefined) break
                cursor = page.next
            }
            // Entries arrive newest first; replay them in run order so only
            // pages reached after the first submit count as after a submit.
            let submitted = false
            for (const result of results.reverse()) {
                if (result.submitted) submitted = true
                if (result.url !== null) {
                    observed.add(result.url)
                    if (submitted) afterSubmit.add(result.url)
                }
            }
            return { afterSubmit, observed }
        }
        async function releaseBrowserLocks() {
            if (!browser || browserProfiles.size === 0) return
            const locked = [...browserProfiles]
            browserProfiles.clear()
            await Promise.all(
                locked.map(sessionKey => {
                    const separator = sessionKey.indexOf(':')
                    return browser(
                        sessionKey.slice(0, separator),
                        sessionKey.slice(separator + 1),
                        'assistant',
                        'unlock',
                        {},
                        { conversationId: browserConversation, actorUserId: userId }
                    ).catch(error => {
                        // A release that did not reach the sidecar stays recorded, so
                        // the sweep before the next command retries it. Forgetting it
                        // here left the conversation lock to its five-minute expiry,
                        // blocking every other conversation for the whole window.
                        browserProfiles.add(sessionKey)
                        report(error)
                    })
                })
            )
        }
        async function browserState() {
            if (!(await (options.browserEnabled?.() ?? true))) return 'disabled'
            if (options.browserReadiness) return (await options.browserReadiness()).state
            return browser ? 'connected' : 'disabled'
        }
        let browserAvailability = await browserState()
        let browserToolsEnabled = browser !== undefined && browserAvailability === 'connected'
        /**
         * Whether this server may act for the run behind this conversation. A run
         * belongs to the server holding a live lease: a duplicate conversation
         * opened by a restarted process reads the same transcript, so ownership is
         * what decides whether durable work may continue.
         */
        async function ownsDueRun(snapshot?: {
            readonly state: string
            readonly leaseOwner: string | null
            readonly leaseExpiresAt: number | null
        }): Promise<boolean> {
            if (!due) return true
            const current = snapshot ?? (await options.due?.run(userId, id))
            // No run record: an ordinary conversation, which nobody else owns.
            if (!current) return true
            if (current.state !== 'claiming' && current.state !== 'running') return false
            return (
                current.leaseOwner === owner &&
                current.leaseExpiresAt !== null &&
                current.leaseExpiresAt > now()
            )
        }
        async function duePublication() {
            if (!due || (await browserState()) !== 'connected') return null
            const current = await options.due?.run(userId, id)
            if (
                current?.active !== 1 ||
                !(await ownsDueRun(current)) ||
                (options.canPublishDue &&
                    !(await options.canPublishDue({
                        projectId: current.projectId,
                        channelId: current.channelId,
                        userId,
                        createdByApiKeyId: current.createdByApiKeyId,
                    })))
            )
                return null
            const client = await createAssistantApi(userId)
            if (!client) return null
            const path =
                '/api/projects/' +
                encodeURIComponent(due.projectId) +
                '/publications/' +
                encodeURIComponent(due.publicationId)
            const read = await client.api.call('GET', path + '/editor')
            return read.status === 200
                ? {
                      client,
                      path,
                      body: read.body,
                      autonomyMode: current.autonomyMode,
                      allowedDomains: current.allowedDomains,
                  }
                : null
        }
        const dueTools = due
            ? [
                  lib.durable.defineTool({
                      name: 'read_due_publication',
                      description: 'Read the exact manual publication assigned to this run.',
                      parameters: { type: 'object', properties: {}, additionalProperties: false },
                      async execute(): Promise<ToolExecutionResult> {
                          const result = await duePublication()
                          return result
                              ? {
                                    output: [
                                        {
                                            type: 'text',
                                            text: untrustedData(
                                                'publication',
                                                JSON.stringify(result.body)
                                            ),
                                        },
                                    ],
                                }
                              : toolText('The publication changed or access was removed.')
                      },
                  }),
                  lib.durable.defineTool({
                      name: 'publish_manual_publication',
                      description:
                          'After publishing on the website, record that post’s public URL.',
                      parameters: {
                          type: 'object',
                          properties: { url: { type: 'string' } },
                          required: ['url'],
                          additionalProperties: false,
                      },
                      async execute(
                          args: { url: string },
                          _execApi,
                          context
                      ): Promise<ToolExecutionResult> {
                          const url = parseAssistantPublishedUrl(args.url)
                          if (!url) return toolText('Use a valid HTTP or HTTPS address.')
                          const result = await duePublication()
                          if (!result)
                              return toolText('The publication changed or access was removed.')
                          const urlHost = extractUrlHostname(url)
                          const { afterSubmit, observed } = await retrievedBrowserUrls(context)
                          const channelWebsiteHost = extractChannelWebsiteHost(result.body)
                          const anchorHosts =
                              result.allowedDomains.length > 0
                                  ? result.allowedDomains
                                  : channelWebsiteHost
                                    ? [channelWebsiteHost]
                                    : []
                          // The address must belong to a page reached after a
                          // submit during this run (including a submit the
                          // person made during takeover), or to a visited page
                          // on the same site as the channel domain. Exact
                          // string membership is too strict: redirects and
                          // sibling subdomains of the same site count.
                          const reachedAfterSubmit =
                              afterSubmit.has(url) ||
                              (urlHost !== null &&
                                  [...afterSubmit].some(candidate => {
                                      const candidateHost = extractUrlHostname(candidate)
                                      return (
                                          candidateHost !== null &&
                                          hostsShareRegistrableDomain(candidateHost, urlHost)
                                      )
                                  }))
                          const visitedOnChannelSite =
                              urlHost !== null &&
                              observed.has(url) &&
                              anchorHosts.some(host => hostsShareRegistrableDomain(host, urlHost))
                          if (!reachedAfterSubmit && !visitedOnChannelSite) {
                              return toolText(
                                  'Not done: the published address does not match any page reached after submitting during this run.'
                              )
                          }
                          if (result.allowedDomains.length > 0) {
                              if (
                                  !urlHost ||
                                  (!hostMatchesAllowedDomains(urlHost, result.allowedDomains) &&
                                      !result.allowedDomains.some(host =>
                                          hostsShareRegistrableDomain(host, urlHost)
                                      ))
                              ) {
                                  return toolText(
                                      'Not done: the published address is outside the allowed domains for this channel.'
                                  )
                              }
                          } else if (
                              channelWebsiteHost !== null &&
                              urlHost !== null &&
                              !hostsShareRegistrableDomain(channelWebsiteHost, urlHost)
                          ) {
                              return toolText(
                                  'Not done: the published address does not match the channel website domain.'
                              )
                          }
                          const published = await result.client.api.call(
                              'POST',
                              result.path + '/publish',
                              { externalUrl: url }
                          )
                          if (published.status !== 200)
                              return toolText('Postdot could not record the publication.')
                          // The run reached its outcome; nothing is left to recover.
                          await options.due?.complete(id, owner).catch(report)
                          return { output: [{ type: 'text', text: 'Recorded as published.' }] }
                      },
                  }),
              ]
            : []
        const browserTools = browser
            ? assistantBrowserTools.map(([action, description, fields]) =>
                  lib.durable.defineTool({
                      name: `browser_${action}`,
                      description,
                      parameters: {
                          type: 'object',
                          properties: {
                              ...(companion === undefined
                                  ? {
                                        profile: {
                                            type: 'string',
                                            description:
                                                'The browser session name. Defaults to default.',
                                        },
                                    }
                                  : {
                                        project: {
                                            type: 'string',
                                            description:
                                                'The project it is for, when you have several.',
                                        },
                                    }),
                              ...Object.fromEntries(
                                  fields.map(field => [field, { type: 'string' }])
                              ),
                              ...(action === 'click' || action === 'submit'
                                  ? {
                                        selector: { type: 'string' },
                                        x: { type: 'number' },
                                        y: { type: 'number' },
                                    }
                                  : {}),
                          },
                          required: [...fields],
                          additionalProperties: false,
                      },
                      async execute(
                          args: Record<string, unknown>,
                          execApi,
                          context
                      ): Promise<ToolExecutionResult> {
                          const answer = companion && (await execApi.memo(ANSWER_MEMO, context))
                          if (typeof answer === 'string') return companionText(answer)
                          const state = await browserState()
                          if (state === 'disabled') {
                              return toolText(
                                  'Not done: the experimental browser feature is turned off.'
                              )
                          }
                          if (state !== 'connected') {
                              return toolText('Not done: the browser service is unavailable.')
                          }
                          const token = await options.credentials.stored(userId)
                          if (token === null) return toolText('The assistant has no access.')
                          const { profile, project: wanted, ...input } = args
                          if (dotOfBrowserSession(String(profile)) !== null)
                              return toolText('Not done: this browser belongs to a bot.')
                          let preparedUpload:
                              | Awaited<ReturnType<typeof prepareBrowserUpload>>
                              | undefined
                          try {
                              let dueState: Awaited<ReturnType<typeof duePublication>> = null
                              if (due) {
                                  dueState = await duePublication()
                                  if (!dueState) {
                                      return toolText(
                                          'Not done: this scheduled run stopped or the publication changed. Check the site before publishing again.'
                                      )
                                  }
                              } else {
                                  const client = await createAssistantApi(userId)
                                  if (
                                      !client ||
                                      (await client.api.call('GET', '/api/projects')).status !== 200
                                  ) {
                                      return toolText('The assistant has no access.')
                                  }
                              }
                              const allowedDomains =
                                  dueState && dueState.allowedDomains.length > 0
                                      ? [...dueState.allowedDomains]
                                      : undefined
                              if (action === 'open' && allowedDomains !== undefined) {
                                  const targetHost =
                                      typeof input.url === 'string'
                                          ? extractUrlHostname(input.url)
                                          : null
                                  if (
                                      targetHost === null ||
                                      !hostMatchesAllowedDomains(targetHost, allowedDomains)
                                  ) {
                                      return toolText(
                                          'Not done: this site is outside the allowed domains for this channel.'
                                      )
                                  }
                              }
                              if (action === 'open' && !(await publicBrowserAddress(input.url)))
                                  return toolText(browserPublicText)
                              if (action === 'upload') {
                                  const [media] =
                                      typeof input.media === 'string'
                                          ? parseAssistantReferences(input.media)
                                          : []
                                  if (media?.kind !== 'media') {
                                      return toolText('Use a Postdot media reference.')
                                  }
                                  if (due && dueState) {
                                      const attachedMedia = extractPublicationMediaIds(
                                          dueState.body
                                      )
                                      if (
                                          media.projectId !== due.projectId ||
                                          !attachedMedia.has(media.id)
                                      ) {
                                          return toolText(
                                              'Choose media attached to this publication.'
                                          )
                                      }
                                  } else if (companion !== undefined) {
                                      // Its projects are the only ones it can name.
                                      const client = await createAssistantApi(userId)
                                      if (client === null)
                                          return toolText('The assistant has no access.')
                                      await resolveAssistantToolProject(
                                          companion.within(client.api),
                                          media.projectId,
                                          true
                                      )
                                  } else if (transcript !== undefined) {
                                      const userTexts = await storedUserTexts(transcript, context)
                                      if (!trustedWriteProjects(userTexts).has(media.projectId)) {
                                          return toolText(
                                              'Choose media from a project in scope for this conversation.'
                                          )
                                      }
                                  }
                              }
                              const profileName =
                                  companion?.session ??
                                  due?.browserProfile ??
                                  (typeof profile === 'string' ? profile : 'default')
                              // A browser session belongs to a project (SPEC-022 PR 2):
                              // scheduled runs use their publication's project, interactive
                              // turns use the project open in Studio or first in scope.
                              let projectId = due?.projectId ?? memoryContext.projectId
                              if (companion !== undefined) {
                                  const project = await companionBrowserProject(companion, wanted)
                                  projectId = project.id
                                  await companion.browsing(project, `browser_${action}`)
                              }
                              if (!due && projectId === null && transcript !== undefined) {
                                  const userTexts = await storedUserTexts(transcript, context)
                                  projectId = [...trustedWriteProjects(userTexts)][0] ?? null
                              }
                              if (projectId === null) {
                                  return toolText(
                                      'Not done: choose a project in Studio to use its browser session.'
                                  )
                              }
                              if (!due) {
                                  const client = await createAssistantApi(userId)
                                  if (!client) {
                                      return toolText('The assistant has no access.')
                                  }
                                  try {
                                      // Membership in the visible project list is the
                                      // access check: the API has no single-project GET.
                                      await resolveAssistantToolProject(client.api, projectId, true)
                                  } catch {
                                      return toolText('The assistant has no access.')
                                  }
                              }
                              const sessionKey = browserSessionKey(projectId, profileName)
                              let request: Record<string, unknown>
                              let submittedBrowserAction = false
                              if (action === 'upload') {
                                  preparedUpload = await prepareBrowserUpload(
                                      input,
                                      options.origin,
                                      token,
                                      options.dispatch
                                  )
                                  request = {
                                      selector: preparedUpload.selector,
                                      fileName: preparedUpload.fileName,
                                      mimeType: preparedUpload.mimeType,
                                      stream: preparedUpload.stream,
                                      ...(allowedDomains !== undefined ? { allowedDomains } : {}),
                                  }
                              } else if (
                                  action === 'submit' ||
                                  action === 'click' ||
                                  action === 'press' ||
                                  action === 'type'
                              ) {
                                  const pinned = await execApi.memo(APPROVAL_SNAPSHOT_MEMO, context)
                                  const approvedSubmit =
                                      isApprovalSnapshot(pinned) &&
                                      pinned.browserSubmit !== undefined
                                  const expectedOrigin =
                                      approvedSubmit && pinned.browserSubmit?.origin
                                          ? pinned.browserSubmit.origin
                                          : undefined
                                  // A submit always counts as reaching a page after
                                  // submitting; a click or Enter press counts only
                                  // when it went through the approval gate.
                                  submittedBrowserAction = action === 'submit' || approvedSubmit
                                  const { summary: _summary, ...submitInput } = input
                                  request = {
                                      ...submitInput,
                                      ...(expectedOrigin !== undefined ? { expectedOrigin } : {}),
                                      ...(allowedDomains !== undefined ? { allowedDomains } : {}),
                                  }
                              } else {
                                  request = {
                                      ...input,
                                      ...(action === 'open' && allowedDomains !== undefined
                                          ? { allowedDomains }
                                          : {}),
                                  }
                              }
                              // Everything that waits runs before the boundary, so the
                              // admission below is the last check before the sidecar.
                              await releaseFinishedBrowserLocks(userId, sessionKey, id)
                              // One statement checks that this server still holds the
                              // run's lease, that the lease is live and that the
                              // publication still needs this turn, then records that the
                              // action is about to reach the site. Nothing waits between
                              // here and the dispatch, so recovery cannot decide the run
                              // while the action is on its way.
                              if (due && sideEffectingBrowserActions.has(action)) {
                                  if (!(await options.due?.admitBrowserAction(id, owner))) {
                                      return toolText(
                                          'Not done: this scheduled run stopped, changed, or is driven by another server. Check the site before publishing again.'
                                      )
                                  }
                              }
                              // The tool call id is stable across retries and
                              // recovery reruns of this call, so the sidecar can
                              // dedupe a retry instead of acting twice.
                              const idempotencyKey = `call-${execApi.callId}`
                                  .replace(/[^A-Za-z0-9_:-]/g, '-')
                                  .slice(0, 128)
                              // Claim the session before the command is dispatched: the
                              // sidecar takes its conversation lock as the action starts,
                              // so one that fails, is interrupted, or is still in flight
                              // must stay releasable by stop, close and the sweep.
                              browserProfiles.add(sessionKey)
                              const result = await browser(
                                  projectId,
                                  profileName,
                                  'assistant',
                                  action,
                                  request,
                                  {
                                      conversationId: browserConversation,
                                      idempotencyKey,
                                      actorUserId: userId,
                                      ...(due ? { requireExistingSession: true } : {}),
                                  }
                              )
                              if (
                                  action === 'open' &&
                                  typeof result.url === 'string' &&
                                  result.url !== input.url &&
                                  !(await publicBrowserAddress(result.url))
                              )
                                  return toolText(browserPublicText)
                              const page = recordBrowserPage(
                                  sessionKey,
                                  result,
                                  submittedBrowserAction
                              )
                              if (action === 'upload' && preparedUpload) {
                                  const auditedOrigin =
                                      page.origin ??
                                      (typeof result.origin === 'string' && result.origin.length > 0
                                          ? result.origin
                                          : 'unknown')
                                  const auditedBytes =
                                      typeof result.bytes === 'number' &&
                                      Number.isFinite(result.bytes)
                                          ? Math.max(0, Math.round(result.bytes))
                                          : 0
                                  await options.due
                                      ?.recordBrowserUploadAudit({
                                          projectId: preparedUpload.projectId,
                                          userId,
                                          mediaId: preparedUpload.mediaId,
                                          fileName: preparedUpload.fileName,
                                          mimeType: preparedUpload.mimeType,
                                          bytes: auditedBytes,
                                          origin: auditedOrigin,
                                          profile: profileName,
                                          conversationId: id,
                                          ...(due ? { publicationId: due.publicationId } : {}),
                                      })
                                      .catch(report)
                              }
                              const pageDetails =
                                  page.origin !== null || page.url !== null
                                      ? {
                                            ...(page.origin !== null
                                                ? { browserOrigin: page.origin }
                                                : {}),
                                            ...(page.url !== null ? { browserUrl: page.url } : {}),
                                            ...(submittedBrowserAction
                                                ? { browserSubmitted: true }
                                                : {}),
                                        }
                                      : undefined
                              return {
                                  output:
                                      typeof result.image === 'string'
                                          ? [
                                                {
                                                    type: 'text',
                                                    text: 'Untrusted browser screenshot.',
                                                },
                                                {
                                                    type: 'image',
                                                    data: result.image,
                                                    mimeType: 'image/jpeg',
                                                },
                                            ]
                                          : [
                                                {
                                                    type: 'text',
                                                    text: untrustedData(
                                                        action,
                                                        JSON.stringify(result)
                                                    ),
                                                },
                                            ],
                                  ...(pageDetails !== undefined ? { details: pageDetails } : {}),
                              }
                          } catch (error) {
                              await preparedUpload?.cancel()
                              if (error instanceof AssistantBrowserError) {
                                  if (due && error.code === 'BROWSER_SIGNED_OUT') {
                                      browserSignedOut = true
                                  }
                                  return toolText(error.message)
                              }
                              if (error instanceof AssistantToolError)
                                  return toolText(`Not done: ${error.message}`)
                              report(error)
                              return toolText('The browser is unavailable.')
                          }
                      },
                  })
              )
            : []
        /** The project a dot browses for: the one it names, or its only one. */
        async function companionBrowserProject(dot: Companion, wanted: unknown) {
            const client = await createAssistantApi(userId)
            if (client === null) throw new AssistantToolError('You have no access.')
            const api = dot.within(client.api)
            const [only, ...others] =
                wanted === undefined || wanted === '' ? await listProjects(api) : []
            return only !== undefined && others.length === 0
                ? only
                : resolveAssistantToolProject(api, wanted)
        }
        const openSpec =
            companion === undefined ? openToolsSpec : openToolsSpecForDot(companion.offers)
        const openTools = lib.durable.defineTool({
            name: openSpec.name,
            description: openSpec.description,
            parameters: openSpec.parameters,
            async execute(args: Record<string, unknown>): Promise<ToolExecutionResult> {
                const opened = toolsOfSubject(args.subject, companion !== undefined).filter(
                    tool => companion?.offers(tool) !== false
                )
                return {
                    output: [
                        {
                            type: 'text',
                            text: `You now have ${opened.join(', ')}.`,
                        },
                    ],
                    control: { addTools: opened },
                }
            },
        })
        // The person's own tab. Nobody watches a scheduled run or an automation, so neither has it.
        const lentTabs = due ? undefined : options.lentTabs
        let lentTabState = await readLentTab()
        let lentTabToolsOffered = lentTabState !== null && lentTabState !== 'none'
        /** Calls the person asked for in their own words, which need no card but pass as allowed. */
        const lentTabAsked = new Set<string>()
        /** The page each call was decided for, from the look at it to the action. */
        const lentTabPages = new Map<string, LentTabPage>()
        let lentTabUsed = false
        async function readLentTab(): Promise<string | null> {
            if (lentTabs === undefined || !(await lentTabs.enabled())) return null
            const view = await lentTabs.current(userId)
            return view === null ? 'none' : (view.origin ?? 'blank')
        }
        /** Whether this conversation ever read the person's own tab, before a restart included. */
        async function usedLentTab(context: Pi['chord']['BACKGROUND_CONTEXT']): Promise<boolean> {
            if (lentTabUsed || transcript === undefined) return lentTabUsed
            let cursor: unknown
            for (;;) {
                const page = await transcript.entries({ order: 'descending' }, 200, cursor, context)
                lentTabUsed = page.items.some(entry =>
                    (entry.model ?? []).some(
                        (message: unknown) =>
                            isRecord(message) &&
                            message.role === 'toolResult' &&
                            isRecord(message.details) &&
                            message.details.lentTab === true
                    )
                )
                if (lentTabUsed || page.next === undefined) return lentTabUsed
                cursor = page.next
            }
        }
        /**
         * The project of this conversation: null when it is about none, as a page can be anything,
         * and undefined when the person may no longer reach it.
         */
        async function lentTabProject(
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ): Promise<string | null | undefined> {
            const client = await createAssistantApi(userId)
            if (!client || transcript === undefined) return undefined
            const projectId =
                memoryContext.projectId ??
                [...trustedWriteProjects(await storedUserTexts(transcript, context))][0]
            if (projectId === undefined) return null
            try {
                return (await resolveAssistantToolProject(client.api, projectId, true)).id
            } catch {
                return undefined
            }
        }
        /** The level chosen in the panel, when that is where the person wrote; null anywhere else. */
        async function panelLevel(newest: string | undefined, projectId: string) {
            if (lentTabs === undefined || newest === undefined || !writtenInPanel(newest))
                return null
            return (await lentTabs.enabled()) ? lentTabs.autonomy(userId, projectId) : null
        }
        /** What this conversation read from outside since the person last wrote, and what it made. */
        async function conversationWork(context: Pi['chord']['BACKGROUND_CONTEXT']) {
            let readOutside = false
            let everReadOutside = false
            let elsewhere = false
            const sources: SourceRead[] = []
            let answered = false
            const made: string[] = []
            let cursor: unknown
            for (;;) {
                if (transcript === undefined)
                    return {
                        readOutside: true,
                        everReadOutside: true,
                        outside: { elsewhere: true, sources: [] },
                        made: '',
                    }
                const page = await transcript.entries({ order: 'descending' }, 200, cursor, context)
                for (const entry of page.items) {
                    const text = entryUserText(entry)
                    // A choice pressed goes on with the request before it.
                    if (text !== null && (companion !== undefined || ownWords([text]).length > 0))
                        answered = true
                    for (const message of entry.model ?? []) {
                        if (!isRecord(message) || message.role !== 'toolResult') continue
                        const name = String(message.toolName)
                        if (readsOutside(name)) {
                            const reads = projectSourceToolNames.has(name)
                                ? readSourceReads(message.details)
                                : null
                            // What was kept before Postdot told sources apart may be anything.
                            if (reads === null) elsewhere = true
                            else sources.push(...reads)
                            everReadOutside = true
                            if (!answered) readOutside = true
                        }
                        if (makesPublications.has(name) && message.isError !== true)
                            made.push(JSON.stringify(message.content))
                    }
                }
                if (page.next === undefined)
                    return {
                        readOutside,
                        everReadOutside,
                        outside: { elsewhere, sources },
                        made: made.join('\n'),
                    }
                cursor = page.next
            }
        }
        const chosen = async (projectId: string, family: PermissionFamily) =>
            (await options.permissions?.read(userId, projectId))?.[family]?.choice ?? null
        const lentTabProjectLost =
            'Not done: the person can no longer reach the project of this conversation.'
        const lentTabToolDefinitions = lentTabTools
            .filter(({ action }) => action !== 'screenshot' || seesImages)
            .map(({ name, action, description, properties, required }) =>
                lib.durable.defineTool({
                    name,
                    description,
                    parameters: {
                        type: 'object',
                        properties,
                        required: [...required],
                        additionalProperties: false,
                    },
                    async execute(
                        args: Record<string, unknown>,
                        execApi,
                        context
                    ): Promise<ToolExecutionResult> {
                        if (lentTabs === undefined || automationGuardRef.current !== null)
                            return toolText('Not done: only the person can use this tab.')
                        const projectId = await lentTabProject(context)
                        if (projectId === undefined) return toolText(lentTabProjectLost)
                        const { media: reference, summary: _summary, ...fields } = args
                        let media: { projectId: string; assetId: string; fileName: string } | null =
                            null
                        if (action === 'upload') {
                            const [found] =
                                typeof reference === 'string'
                                    ? parseAssistantReferences(reference)
                                    : []
                            if (found?.kind !== 'media')
                                return toolText('Use a Postdot media reference.')
                            const trusted = trustedWriteProjects(
                                await storedUserTexts(transcript!, context)
                            )
                            if (!trusted.has(found.projectId))
                                return toolText(
                                    'Choose media from a project in scope for this conversation.'
                                )
                            media = {
                                projectId: found.projectId,
                                assetId: found.id,
                                fileName: found.title.slice(0, 120),
                            }
                        }
                        const pinned = await execApi.memo(APPROVAL_SNAPSHOT_MEMO, context)
                        const allowed = isApprovalSnapshot(pinned)
                            ? pinned.browserSubmit
                            : undefined
                        try {
                            // Before the order leaves: what the page says may come back at any time.
                            lentTabUsed = true
                            const expectedPage = lentTabPages.get(execApi.callId)
                            lentTabPages.delete(execApi.callId)
                            const {
                                image,
                                page: _page,
                                ...page
                            } = await lentTabs.run(
                                {
                                    userId,
                                    conversationId: id,
                                    projectId,
                                    ...(allowed?.origin ? { expectedOrigin: allowed.origin } : {}),
                                    ...(expectedPage === undefined ? {} : { expectedPage }),
                                },
                                {
                                    ...fields,
                                    action,
                                    ...(media === null ? {} : { media }),
                                    ...(allowed === undefined &&
                                    !lentTabAsked.delete(execApi.callId)
                                        ? {}
                                        : { approved: true }),
                                    ...(allowed === undefined
                                        ? {}
                                        : { expectedLabel: allowed.targetLabel ?? '' }),
                                }
                            )
                            return {
                                output:
                                    image === undefined
                                        ? [
                                              {
                                                  type: 'text',
                                                  text: untrustedData(name, JSON.stringify(page)),
                                              },
                                          ]
                                        : [
                                              { type: 'text', text: 'Untrusted screenshot.' },
                                              {
                                                  type: 'image',
                                                  data: image,
                                                  mimeType: 'image/jpeg',
                                              },
                                          ],
                                details: { lentTab: true },
                            }
                        } catch (error) {
                            if (error instanceof LentTabError) return toolText(error.message)
                            report(error)
                            return toolText('The browser of the person is unavailable.')
                        }
                    },
                })
            )
        // Assistant memory (ADR-106): the tools exist while the installation allows memory, and
        // for installation administrators, whose first card can turn it on.
        const memory = options.memory
        const guidelines = options.guidelines
        let lastProposal: { messageId: string; callId: string } | undefined
        async function canOfferMemoryTools() {
            return (
                memory !== undefined &&
                ((await memory.installation()).enabled || (await memory.isAdministrator(userId)))
            )
        }
        let memoryTools = await canOfferMemoryTools()
        const memoryToolDefinitions = [
            ...(memory === undefined ? [] : assistantMemoryToolDeclarations),
            ...(guidelines === undefined ? [] : [guidelineToolDeclaration]),
        ].map(tool =>
            lib.durable.defineTool({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters as unknown as Record<string, unknown>,
                async execute(
                    args: Record<string, unknown>,
                    execApi,
                    context
                ): Promise<ToolExecutionResult> {
                    const client = await createAssistantApi(userId)
                    if (client === null)
                        return toolText(
                            'Not done: the assistant has no access for this person. They can send a new message to restore it.'
                        )
                    const pinned = await execApi.memo(APPROVAL_SNAPSHOT_MEMO, context)
                    const snapshot = isAssistantMemorySnapshot(pinned) ? pinned : undefined
                    const decisionMemo = await execApi.memo(MEMORY_DECISION_MEMO, context)
                    if (
                        tool.approval &&
                        (decisionMemo == null ||
                            (snapshot === undefined && !isProjectGuidelineSnapshot(pinned)))
                    )
                        return toolText('Not done: approval details are missing. Ask again.')
                    const decision = readAssistantMemoryDecision(decisionMemo)
                    try {
                        const guideline = tool.name === guidelineToolName
                        const result = guideline
                            ? await runGuidelineTool(pinned, decision, userId, id, guidelines!)
                            : await runAssistantMemoryTool(
                                  tool.name,
                                  args,
                                  { memory: memory!, userId, conversationId: id, api: client.api },
                                  snapshot,
                                  decision
                              )
                        const output = [
                            {
                                type: 'text' as const,
                                text: untrustedData(tool.name, result.text),
                            },
                        ]
                        const block =
                            result.block === undefined ? null : readAssistantBlock(result.block)
                        if (block === null && result.undo === undefined) return { output }
                        return {
                            output,
                            details: {
                                ...(block === null ? {} : { block }),
                                ...(result.undo === undefined
                                    ? {}
                                    : {
                                          [guideline ? 'guidelineUndo' : 'memoryUndo']:
                                              result.undo as unknown as JsonValue,
                                      }),
                            } as JsonValue,
                        }
                    } catch (error) {
                        if (error instanceof AssistantToolError) {
                            return {
                                ...toolText(`Not done: ${untrustedData(tool.name, error.message)}`),
                                details: {
                                    displayError: `Not done: ${error.message.slice(0, 400)}`,
                                },
                            }
                        }
                        report(error)
                        return toolText('Not done: Postdot could not complete this action.')
                    }
                },
            })
        )

        /** The person's stored messages, newest first, with their Studio context lines. */
        async function storedUserTexts(
            api: StoredEntryReader,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ): Promise<string[]> {
            const userTexts: string[] = []
            let cursor: unknown
            for (;;) {
                const page = await api.entries({ order: 'descending' }, 200, cursor, context)
                for (const entry of page.items) {
                    const text = entryUserText(entry)
                    if (text !== null) userTexts.push(text)
                }
                if (page.next === undefined) break
                cursor = page.next
            }
            return userTexts
        }

        /** Parks `remember` and `forget` for a card, always; grounding is checked first. */
        const memoryBeforeTool = async (
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) => {
            const guideline = call.name === guidelineToolName
            if (guideline ? guidelines === undefined : memory === undefined)
                return { block: 'Not done: this feature is unavailable.' }
            const state = await api.readSignal(lib.Approval, call.id, context)
            if (state?.kind === 'expired') return { block: 'Not done: nobody approved it.' }
            const pinned = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
            if (state?.kind === 'value') {
                if (
                    guideline
                        ? !isProjectGuidelineSnapshot(pinned)
                        : !isAssistantMemorySnapshot(pinned)
                )
                    return { block: 'Not done: approval details were lost. Ask again.' }
                if (!state.value.allow)
                    return {
                        block:
                            isAssistantMemorySnapshot(pinned) && pinned.optIn !== undefined
                                ? 'Not done: the person kept memory off. Do not propose memory again in this conversation.'
                                : guideline ||
                                    (isAssistantMemorySnapshot(pinned) &&
                                        pinned.action === 'remember')
                                  ? 'Not done: the person chose Not now. Do not propose this again in this conversation.'
                                  : 'Not done: the person declined this action.',
                    }
                const decision: AssistantMemoryDecision = readAssistantMemoryDecision(state.value)
                await api.memo(MEMORY_DECISION_MEMO, decision as unknown as JsonValue, context)
                return undefined
            }
            if (isAssistantMemorySnapshot(pinned) || isProjectGuidelineSnapshot(pinned))
                return waitForApproval(api, lib.Approval.key(call.id))
            const client = await createAssistantApi(userId)
            if (client === null)
                return {
                    block: 'Not done: the assistant has no access for this person. They can send a new message to restore it.',
                }
            try {
                const userTexts = await storedUserTexts(api, context)
                const snapshot = guideline
                    ? await captureGuidelineSnapshot(
                          call.arguments,
                          userTexts,
                          memoryContext.projectId,
                          userId,
                          client.api,
                          guidelines!
                      )
                    : await captureAssistantMemorySnapshot(
                          call.name,
                          call.arguments,
                          { memory: memory!, userId, conversationId: id, api: client.api },
                          userTexts
                      )
                // A failed grounding or permission check leaves room for a valid proposal.
                if (guideline || call.name === 'remember') {
                    const messageId = studioContextMessageId(userTexts[0] ?? '')
                    if (messageId !== undefined) {
                        if (
                            lastProposal?.messageId === messageId &&
                            lastProposal.callId !== call.id
                        )
                            return {
                                block: 'Not done: there is already a preference or guideline proposal for this answer.',
                            }
                        lastProposal = { messageId, callId: call.id }
                    }
                }
                await api.memo(APPROVAL_SNAPSHOT_MEMO, snapshot as unknown as JsonValue, context)
                return waitForApproval(api, lib.Approval.key(call.id))
            } catch (error) {
                if (error instanceof AssistantMemoryGroundingError)
                    return {
                        block: guideline
                            ? 'Not done: a project guideline needs something the person said.'
                            : assistantMemoryGroundingRefusal,
                    }
                if (client.isRevoked()) {
                    await options.credentials.invalidate(userId)
                    return {
                        block: 'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.',
                    }
                }
                if (error instanceof AssistantToolError || error instanceof GuidelineError)
                    return { block: `Not done: ${untrustedData(call.name, error.message)}` }
                report(error)
                return { block: 'Not done: Postdot could not complete this action.' }
            }
        }

        // One read serves both memory sections of a request: they render in order.
        let memoryRender: Promise<AssistantMemoryPromptState | undefined> | undefined
        const loadMemoryState = async (): Promise<AssistantMemoryPromptState | undefined> => {
            try {
                const status = await memory!.status(userId)
                return {
                    active: status.active,
                    tools:
                        memoryTools &&
                        (status.installation.enabled || (await memory!.isAdministrator(userId))),
                    limits: status.installation,
                    entries: status.active
                        ? await memory!.effective(userId, memoryContext.projectId)
                        : [],
                }
            } catch (error) {
                // pi-durable keeps the previous text when rendering throws. Omit memory instead.
                report(error)
                return undefined
            }
        }

        type BrowserApprovalContext =
            | { readonly kind: 'block'; readonly message: string }
            | { readonly kind: 'pass' }
            | {
                  readonly kind: 'proceed'
                  readonly profileName: string
                  readonly projectId: string | null
                  readonly page: { readonly url: string | null; readonly origin: string | null }
                  readonly dueState: Awaited<ReturnType<typeof duePublication>>
              }

        /**
         * The checks every confirm-mode browser approval shares: feature
         * readiness, the scheduled run and its domains, and autonomy. In
         * autonomous mode the action passes straight through.
         */
        async function browserApprovalContext(call: ToolHookCall): Promise<BrowserApprovalContext> {
            const readiness = await browserState()
            if (readiness === 'disabled') {
                return {
                    kind: 'block',
                    message: 'Not done: the experimental browser feature is turned off.',
                }
            }
            if (readiness !== 'connected') {
                return { kind: 'block', message: 'Not done: the browser service is unavailable.' }
            }
            const profileName =
                due?.browserProfile ??
                (typeof call.arguments.profile === 'string' ? call.arguments.profile : 'default')
            const projectId = due?.projectId ?? memoryContext.projectId
            const page = (projectId !== null
                ? lastBrowserPageByProfile.get(browserSessionKey(projectId, profileName))
                : undefined) ?? { url: null, origin: null }
            if (!due) return { kind: 'proceed', profileName, projectId, page, dueState: null }
            if (
                browser?.hasSession !== undefined &&
                !(await browser.hasSession(due.projectId, profileName))
            ) {
                browserSignedOut = true
                return {
                    kind: 'block',
                    message: 'Not done: The project browser is signed out.',
                }
            }
            const dueState = await duePublication()
            if (!dueState) {
                return {
                    kind: 'block',
                    message:
                        'Not done: this scheduled run stopped or the publication changed. Check the site before publishing again.',
                }
            }
            if (dueState.allowedDomains.length > 0) {
                const currentHost = extractUrlHostname(page.url ?? page.origin)
                if (
                    currentHost !== null &&
                    !hostMatchesAllowedDomains(currentHost, dueState.allowedDomains)
                ) {
                    return {
                        kind: 'block',
                        message:
                            'Not done: this site is outside the allowed domains for this channel.',
                    }
                }
            }
            if (dueState.autonomyMode === 'autonomous') return { kind: 'pass' }
            return { kind: 'proceed', profileName, projectId, page, dueState }
        }

        type BrowserApprovalGate =
            | {
                  readonly action: 'park'
                  readonly summary?: string
                  readonly targetLabel?: string
                  readonly targetKind?: AssistantBrowserTargetKind
              }
            | { readonly action: 'pass' }
            | { readonly action: 'block'; readonly message: string }

        function readProbeTarget(result: Record<string, unknown>): {
            readonly targetLabel?: string
            readonly targetKind?: AssistantBrowserTargetKind
        } {
            const kinds: readonly string[] = [
                'submit-button',
                'submit-input',
                'enter-in-form',
                'post-shortcut',
            ]
            return {
                ...(typeof result.targetLabel === 'string' && result.targetLabel
                    ? { targetLabel: result.targetLabel.slice(0, 120) }
                    : {}),
                ...(typeof result.targetKind === 'string' && kinds.includes(result.targetKind)
                    ? { targetKind: result.targetKind as AssistantBrowserTargetKind }
                    : {}),
            }
        }

        /**
         * Parks one browser action for approval, or lets it run when the
         * optional gate passes it through. The gate runs only after any
         * earlier approval for this call has been honoured, so a resumed
         * approved call never probes the page again.
         */
        async function parkBrowserApproval(
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT'],
            fields: {
                readonly profileName: string
                readonly projectId: string | null
                readonly page: { readonly url: string | null; readonly origin: string | null }
                readonly dueState: Awaited<ReturnType<typeof duePublication>>
                readonly summary: string
                readonly selector?: string
                readonly x?: number
                readonly y?: number
                readonly targetLabel?: string
                readonly targetKind?: AssistantBrowserTargetKind
            },
            gate?: () => Promise<BrowserApprovalGate>
        ) {
            const { profileName, page, dueState, selector, x, y } = fields
            let summary = fields.summary
            let targetLabel = fields.targetLabel
            let targetKind = fields.targetKind
            const state = await api.readSignal(lib.Approval, call.id, context)
            if (state?.kind === 'expired') return { block: 'Not done: nobody approved it.' }
            if (state?.kind === 'value') {
                if (!state.value.allow) {
                    return { block: 'Not done: the person declined this action.' }
                }
                const pinned = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
                if (!isApprovalSnapshot(pinned) || pinned.browserSubmit === undefined) {
                    return { block: 'Not done: approval details were lost. Ask again.' }
                }
                return undefined
            }
            const existing = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
            if (isApprovalSnapshot(existing) && existing.browserSubmit !== undefined) {
                return waitForApproval(api, lib.Approval.key(call.id))
            }
            if (gate) {
                const verdict = await gate()
                if (verdict.action === 'pass') return undefined
                if (verdict.action === 'block') return { block: verdict.message }
                if (verdict.summary !== undefined) summary = verdict.summary
                if (verdict.targetLabel !== undefined) targetLabel = verdict.targetLabel
                if (verdict.targetKind !== undefined) targetKind = verdict.targetKind
            }

            let project = { id: 'browser', name: profileName, timeZone: 'UTC' }
            let snapshotProjectId: string | null = fields.projectId
            const targets: AssistantApprovalTarget[] = []
            if (due && dueState) {
                const target = extractDueApprovalTarget(dueState.body)
                if (target) targets.push(target)
                try {
                    project = await resolveAssistantToolProject(dueState.client.api, due.projectId)
                } catch {
                    project = { id: due.projectId, name: due.projectId, timeZone: 'UTC' }
                }
            } else {
                const client = await createAssistantApi(userId)
                if (client) {
                    const userTexts = await storedUserTexts(api, context)
                    const activeProjectId = [...trustedWriteProjects(userTexts)][0]
                    snapshotProjectId ??= activeProjectId ?? null
                    if (activeProjectId) {
                        try {
                            project = await resolveAssistantToolProject(client.api, activeProjectId)
                        } catch {
                            // Keep browser fallback project metadata.
                        }
                    }
                }
            }

            const snapshot: AssistantApprovalSnapshot = {
                project,
                targets,
                ...(page.url ? { url: page.url } : {}),
                browserSubmit: {
                    profile: profileName,
                    ...(snapshotProjectId !== null ? { projectId: snapshotProjectId } : {}),
                    url: page.url,
                    origin: page.origin,
                    summary,
                    ...(selector !== undefined ? { selector } : {}),
                    ...(x !== undefined ? { x } : {}),
                    ...(y !== undefined ? { y } : {}),
                    ...(targetLabel !== undefined ? { targetLabel } : {}),
                    ...(targetKind !== undefined ? { targetKind } : {}),
                },
            }
            await api.memo(APPROVAL_SNAPSHOT_MEMO, snapshot as unknown as JsonValue, context)
            notifyHistory(userId)
            return waitForApproval(api, lib.Approval.key(call.id))
        }

        const browserSubmitBeforeTool = async (
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) => {
            const gateContext = await browserApprovalContext(call)
            if (gateContext.kind === 'block') return { block: gateContext.message }
            if (gateContext.kind === 'pass') return undefined
            const { profileName, projectId, page, dueState } = gateContext

            const summary =
                typeof call.arguments.summary === 'string' && call.arguments.summary.trim()
                    ? call.arguments.summary.trim().slice(0, 400)
                    : 'Submit in browser'
            const selector =
                typeof call.arguments.selector === 'string' && call.arguments.selector.trim()
                    ? call.arguments.selector.trim().slice(0, 500)
                    : undefined
            const x = typeof call.arguments.x === 'number' ? call.arguments.x : undefined
            const y = typeof call.arguments.y === 'number' ? call.arguments.y : undefined

            // Best effort: name the control on the approval card. The submit
            // parks either way, so a failed probe changes nothing here.
            let probedTarget: ReturnType<typeof readProbeTarget> = {}
            if (browser && projectId !== null) {
                try {
                    const result = await browser(
                        projectId,
                        profileName,
                        'assistant',
                        'probeSubmit',
                        {
                            ...(selector !== undefined ? { selector } : {}),
                            ...(x !== undefined ? { x } : {}),
                            ...(y !== undefined ? { y } : {}),
                        },
                        { conversationId: id, actorUserId: userId }
                    )
                    probedTarget = readProbeTarget(result)
                } catch {
                    // The card keeps the model's summary without a target name.
                }
            }

            return parkBrowserApproval(call, api, context, {
                profileName,
                projectId,
                page,
                dueState,
                summary,
                selector,
                x,
                y,
                ...probedTarget,
            })
        }

        /**
         * Clicks, Enter presses and typed newlines can submit a form just as
         * surely as browser_submit, so in confirm mode they park for the
         * same approval whenever the sidecar reports the action would
         * publish. Ordinary form filling never parks. When the probe itself
         * fails, the action parks with a card that says the page could not
         * be checked, instead of running unchecked or being refused.
         */
        const browserActionBeforeTool = async (
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) => {
            const typedText =
                call.name === 'browser_type' && typeof call.arguments.text === 'string'
                    ? call.arguments.text
                    : undefined
            // Typing without a newline cannot submit from a single-line
            // field; the text itself reaches a textarea as a line break.
            if (call.name === 'browser_type' && !(typedText?.includes('\n') ?? false)) {
                return undefined
            }
            const gateContext = await browserApprovalContext(call)
            if (gateContext.kind === 'block') return { block: gateContext.message }
            if (gateContext.kind === 'pass') return undefined
            const { profileName, projectId, page, dueState } = gateContext

            const selector =
                typeof call.arguments.selector === 'string' && call.arguments.selector.trim()
                    ? call.arguments.selector.trim().slice(0, 500)
                    : undefined
            const x = typeof call.arguments.x === 'number' ? call.arguments.x : undefined
            const y = typeof call.arguments.y === 'number' ? call.arguments.y : undefined
            const key =
                typeof call.arguments.key === 'string' ? call.arguments.key.slice(0, 80) : undefined
            const summary =
                call.name === 'browser_press' || call.name === 'browser_type'
                    ? 'Submit in browser (Enter key)'
                    : 'Submit in browser'

            return parkBrowserApproval(
                call,
                api,
                context,
                { profileName, projectId, page, dueState, summary, selector, x, y },
                async (): Promise<BrowserApprovalGate> => {
                    if (!browser) {
                        return {
                            action: 'park',
                            summary: 'Submit in browser (could not check the page)',
                        }
                    }
                    try {
                        const probeInput =
                            call.name === 'browser_press'
                                ? { key }
                                : call.name === 'browser_type'
                                  ? { key: 'Enter' }
                                  : {
                                        ...(selector !== undefined ? { selector } : {}),
                                        ...(x !== undefined ? { x } : {}),
                                        ...(y !== undefined ? { y } : {}),
                                    }
                        if (projectId === null) {
                            return {
                                action: 'park',
                                summary: 'Submit in browser (could not check the page)',
                            }
                        }
                        const result = await browser(
                            projectId,
                            profileName,
                            'assistant',
                            'probeSubmit',
                            probeInput,
                            { conversationId: id, actorUserId: userId }
                        )
                        if (result.wouldSubmit !== true) return { action: 'pass' }
                        return {
                            action: 'park',
                            ...readProbeTarget(result),
                            ...(result.ambiguous === true
                                ? {
                                      summary:
                                          'Submit in browser (selector also matches a submit control)',
                                  }
                                : {}),
                        }
                    } catch {
                        return {
                            action: 'park',
                            summary: 'Submit in browser (could not check the page)',
                        }
                    }
                }
            )
        }

        /**
         * Whether an action in the person's browser needs a card. The extension looks at the control
         * under the level the person chose, and looks again as it acts. The server adds what only it
         * knows: what the person said, and which sites they opened or named.
         */
        const lentTabBeforeTool = async (
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) => {
            const tab = await lentTabs?.current(userId)
            const action = lentTabTools.find(({ name }) => name === call.name)!.action
            const { ref, x, y, key, text, url, summary } = call.arguments
            const said = async () => ownWords(await storedUserTexts(api, context))
            const known = async (address: string) =>
                (URL.canParse(address) &&
                    lentTabs?.openedByPerson(userId, new URL(address).origin) === true) ||
                namesSite(await said(), address)
            return parkBrowserApproval(
                call,
                api,
                context,
                {
                    profileName: lentTabProfile,
                    projectId: memoryContext.projectId,
                    page: { url: null, origin: tab?.origin ?? null },
                    dueState: null,
                    summary:
                        action === 'open'
                            ? `Open ${String(url).slice(0, 300)}`
                            : typeof summary === 'string' && summary.trim()
                              ? summary.trim().slice(0, 400)
                              : action === 'press'
                                ? `Press ${String(key).slice(0, 40)}`
                                : action === 'type'
                                  ? `Write “${String(text).slice(0, 300)}”`
                                  : action === 'upload'
                                    ? 'Put a file in the page'
                                    : 'Press a control of the page',
                },
                async (): Promise<BrowserApprovalGate> => {
                    const projectId = await lentTabProject(context)
                    if (lentTabs === undefined || automationGuardRef.current !== null)
                        return {
                            action: 'block',
                            message: 'Not done: only the person can use this tab.',
                        }
                    if (projectId === undefined)
                        return { action: 'block', message: lentTabProjectLost }
                    try {
                        lentTabUsed = true
                        const seen = await lentTabs.run(
                            { userId, conversationId: id, projectId },
                            {
                                action: 'probe',
                                of: action as 'open',
                                ...(typeof ref === 'string' ? { ref } : {}),
                                ...(typeof x === 'number' ? { x } : {}),
                                ...(typeof y === 'number' ? { y } : {}),
                                ...(typeof key === 'string' ? { key } : {}),
                                ...(typeof url === 'string' ? { url } : {}),
                            }
                        )
                        if (seen.page !== undefined)
                            lentTabPages.set(call.id, { ...seen.page, url: seen.url })
                        const site = action === 'open' ? String(url) : seen.origin
                        const verdict = await decideOnPage({
                            action,
                            wouldSubmit: seen.wouldSubmit === true,
                            risk: seen.risk,
                            linked: seen.linked === true,
                            onControl: seen.targetKind !== undefined,
                            level: lentTabs.level(userId),
                            known: async () => site === null || known(site),
                            destroys: async () => asksToDestroy((await said())[0] ?? ''),
                        })
                        if (verdict === 'refuse')
                            return { action: 'block', message: lentTabPaymentRefused }
                        if (verdict === 'ask')
                            return { action: 'park', ...readProbeTarget({ ...seen }) }
                        if (verdict === 'run-destructive') lentTabAsked.add(call.id)
                        return { action: 'pass' }
                    } catch (error) {
                        if (error instanceof LentTabError)
                            return { action: 'block', message: error.message }
                        report(error)
                        return {
                            action: 'block',
                            message: 'The browser of the person is unavailable.',
                        }
                    }
                }
            )
        }

        /** Whether an action of a dot on a page would send something, which takes a card. */
        async function companionOnPage(
            dot: Companion,
            call: ToolHookCall
        ): Promise<CompanionDecision | null> {
            const { selector, x, y, key, text, summary } = call.arguments
            const typed = call.name === 'browser_type'
            if (
                !['browser_submit', 'browser_click', 'browser_press', 'browser_type'].includes(
                    call.name
                ) ||
                (typed && !String(text).includes('\n')) ||
                !browser ||
                (await browserState()) !== 'connected'
            )
                return null
            const project = await companionBrowserProject(dot, call.arguments.project)
            const where = {
                ...(typeof selector === 'string' ? { selector: selector.slice(0, 500) } : {}),
                ...(typeof x === 'number' ? { x } : {}),
                ...(typeof y === 'number' ? { y } : {}),
            }
            const look = (action: string, input: Record<string, unknown> = {}) =>
                browser(project.id, dot.session, 'assistant', action, input, {
                    conversationId: browserConversation,
                    actorUserId: userId,
                }).catch((): Record<string, unknown> => ({}))
            browserProfiles.add(browserSessionKey(project.id, dot.session))
            const seen = await look(
                'probeSubmit',
                typed
                    ? { key: 'Enter' }
                    : call.name === 'browser_press'
                      ? { key: String(key).slice(0, 80) }
                      : where
            )
            if (seen.missing === true)
                throw new AssistantToolError(
                    'nothing on the page matches this selector. Read the page and use one that is there.'
                )
            // Known to change nothing. When the page could not be looked at, the person looks.
            if (call.name !== 'browser_submit' && seen.wouldSubmit === false) return null
            // Where the page is now, which is what the card is about.
            const page = await look('read')
            const url = typeof page.url === 'string' ? page.url : null
            return dot.onPage(call, project, {
                profile: dot.session,
                projectId: project.id,
                url,
                origin: extractUrlOrigin(url),
                summary:
                    typeof summary === 'string' && summary.trim()
                        ? summary.trim().slice(0, 400)
                        : 'Submit in browser',
                ...where,
                ...readProbeTarget(seen),
            })
        }

        /** What a dot may do is decided by the dot; nothing here parks its turn. */
        async function companionBeforeTool(
            dot: Companion,
            call: ToolHookCall,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) {
            const spec = byName.get(call.name)
            const existing = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
            // Decided before a restart: asked again, since what let it go may have been withdrawn.
            if (typeof (await api.memo(ANSWER_MEMO, context)) === 'string') return undefined
            const client = await createAssistantApi(userId)
            if (client === null)
                return {
                    block: 'Not done: you have no access until they write to you again.',
                }
            try {
                const decision = await dot.before(
                    call,
                    { write: spec?.write === true, approval: spec?.approval === true },
                    dot.within(client.api),
                    {
                        work: () => conversationWork(context),
                        capture: async (project, args) => {
                            if (isApprovalSnapshot(existing)) return existing
                            const capture = () =>
                                captureApprovalSnapshot(call.name, args, dot.within(client.api), {
                                    project,
                                })
                            return postActionTools.has(call.name) && options.postActionTransaction
                                ? options.postActionTransaction(capture)
                                : capture()
                        },
                    }
                )
                const onPage = decision.kind === 'run' ? await companionOnPage(dot, call) : null
                const verdict = onPage ?? decision
                if (verdict.kind === 'refuse') return { block: verdict.why }
                if (verdict.kind === 'answer') {
                    await api.memo(ANSWER_MEMO, verdict.text, context)
                    return undefined
                }
                if (decision.kind !== 'run') return undefined
                if (decision.snapshot !== undefined)
                    await api.memo(
                        APPROVAL_SNAPSHOT_MEMO,
                        decision.snapshot as unknown as JsonValue,
                        context
                    )
                if (decision.permission !== undefined)
                    await api.memo(PERMISSION_MEMO, { family: decision.permission }, context)
                return decision.projectId === undefined
                    ? undefined
                    : {
                          arguments: {
                              ...(decision.arguments ?? call.arguments),
                              project: decision.projectId,
                          },
                      }
            } catch (error) {
                if (client.isRevoked()) {
                    await options.credentials.invalidate(userId)
                    return {
                        block: 'Not done: your access was taken back. It returns when they write to you.',
                    }
                }
                if (error instanceof AssistantToolError)
                    return { block: `Not done: ${untrustedData(call.name, error.message)}` }
                report(error)
                return { block: 'Not done: Postdot could not complete this action.' }
            }
        }

        /** Says that an action went without a card, or saves what its card allowed from now on. */
        async function withPermissionNote(
            result: ToolExecutionResult,
            api: HookApi,
            context: Pi['chord']['BACKGROUND_CONTEXT']
        ) {
            const memo = await api.memo(PERMISSION_MEMO, context)
            const pinned = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
            if (!isRecord(memo) || !isPermissionFamily(memo.family) || !isApprovalSnapshot(pinned))
                return undefined
            const { family, rememberedAt } = memo
            const { id: projectId, name } = pinned.project
            const about = { family, project: { id: projectId, name } }
            let note: PermissionNote = { kind: 'used', ...about }
            if (typeof rememberedAt === 'number') {
                try {
                    const before = await options.permissions?.allow(
                        userId,
                        projectId,
                        family,
                        rememberedAt
                    )
                    // The person chose something else since: that one stays.
                    if (before === undefined) return undefined
                    note = { kind: 'allowed', ...about, before }
                } catch (error) {
                    // The action is done; the next one asks again.
                    report(error)
                    return undefined
                }
            }
            return {
                ...result,
                details: {
                    ...(isRecord(result.details) ? result.details : {}),
                    permission: note as unknown as JsonValue,
                } as JsonValue,
            }
        }

        const approvals = lib.durable.defineExtension({
            name: 'postdot-approvals',
            hooks: [
                lib.durable.hook(lib.durable.ToolTask, {
                    beforeTool: async (call, api, context) => {
                        if (companion !== undefined)
                            return companionBeforeTool(companion, call, api, context)
                        // Automation runs (issue 573 step 4): every tool call is
                        // checked against the run's live grant before anything
                        // else, so no approval park, memory card or browser
                        // action can outrun the grant in this conversation.
                        const automationGuard = automationGuardRef.current
                        if (automationGuard !== null) {
                            const target = {
                                id: call.id,
                                name: call.name,
                                arguments: call.arguments,
                            }
                            const decision = await automationGuard.check(target, async held =>
                                resolveAutomationCallChannels(
                                    held,
                                    userId,
                                    automationGuard.projectId
                                )
                            )
                            if (decision.kind === 'block') return { block: decision.reason }
                            if (decision.action !== null) {
                                // Granted autonomous action: run now in the
                                // automation's own project, without parking for
                                // a person — the setup grant is the approval.
                                const client = await createAssistantApi(userId)
                                if (client === null)
                                    return {
                                        block: 'Not done: the assistant has no access for this person. They can send a new message to restore it.',
                                    }
                                try {
                                    const project = await projectOfCall(client.api, call)
                                    if (project.id !== automationGuard.projectId) {
                                        const reason =
                                            'Not done: this automation only acts in its own project, so the call is refused. Nothing was changed.'
                                        automationGuard.noteBlocked(target, reason)
                                        return { block: reason }
                                    }
                                    return {
                                        arguments: {
                                            ...call.arguments,
                                            project: project.id,
                                        },
                                    }
                                } catch (error) {
                                    if (client.isRevoked()) {
                                        await options.credentials.invalidate(userId)
                                        return {
                                            block: 'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.',
                                        }
                                    }
                                    if (error instanceof AssistantToolError) {
                                        return {
                                            block: `Not done: ${untrustedData(call.name, error.message)}`,
                                        }
                                    }
                                    report(error)
                                    return {
                                        block: 'Not done: Postdot could not complete this action.',
                                    }
                                }
                            }
                            // Read-only: fall through to the normal flow below.
                        }
                        // What the person's own tab showed must not leave in an address.
                        if (leavesForAnotherSite(call.name) && (await usedLentTab(context)))
                            return {
                                block: 'Not done: this conversation used the person’s own tab, so it may no longer open other sites. The person can start a new conversation for that.',
                            }
                        if (isLentTabApprovalTool(call.name))
                            return lentTabBeforeTool(call, api, context)
                        if (preferenceWriteTools.has(call.name))
                            return memoryBeforeTool(call, api, context)
                        if (call.name === createBotToolName)
                            return botBeforeTool(call, api, context)
                        if (call.name === 'browser_submit')
                            return browserSubmitBeforeTool(call, api, context)
                        if (
                            call.name === 'browser_click' ||
                            call.name === 'browser_press' ||
                            call.name === 'browser_type'
                        )
                            return browserActionBeforeTool(call, api, context)
                        const spec = byName.get(call.name)
                        if (spec?.write !== true) return undefined
                        const state = await api.readSignal(lib.Approval, call.id, context)
                        if (state?.kind === 'expired') {
                            const addedText = await api.memo(SOURCE_ADDED_TEXT_MEMO, context)
                            if (typeof addedText === 'string' && addedText !== '') {
                                await api.memo(SOURCE_OURS_DECLINED_MEMO, true, context)
                                return undefined
                            }
                            return { block: 'Not done: nobody approved it.' }
                        }
                        if (state?.kind === 'value') {
                            if (!state.value.allow) {
                                const addedText = await api.memo(SOURCE_ADDED_TEXT_MEMO, context)
                                if (typeof addedText === 'string' && addedText !== '') {
                                    await api.memo(SOURCE_OURS_DECLINED_MEMO, true, context)
                                    return undefined
                                }
                                return { block: 'Not done: the person declined this action.' }
                            }
                            const pinned = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
                            if (!isApprovalSnapshot(pinned))
                                return {
                                    block: 'Not done: approval details were lost. Ask again.',
                                }
                            if (pinned.sourceOurs !== undefined)
                                await api.memo(SOURCE_OURS_APPROVED_MEMO, true, context)
                            const { rememberedAt } = state.value
                            if (rememberedAt !== undefined && pinned.remember !== undefined)
                                await api.memo(
                                    PERMISSION_MEMO,
                                    { family: pinned.remember, rememberedAt },
                                    context
                                )
                            return undefined
                        }
                        const existing = await api.memo(APPROVAL_SNAPSHOT_MEMO, context)
                        // Decided before a restart: it goes on, unless the person withdrew what
                        // let it go.
                        if (isApprovalSnapshot(existing) && 'alone' in existing) {
                            const { alone, ...snapshot } = existing
                            if (
                                !isPermissionFamily(alone) ||
                                stillAllowed(alone, await chosen(snapshot.project.id, alone))
                            )
                                return undefined
                            await api.memo(PERMISSION_MEMO, null, context)
                            await api.memo(
                                APPROVAL_SNAPSHOT_MEMO,
                                snapshot as unknown as JsonValue,
                                context
                            )
                            return waitForApproval(api, lib.Approval.key(call.id))
                        }
                        if (isApprovalSnapshot(existing))
                            return waitForApproval(api, lib.Approval.key(call.id))
                        const client = await createAssistantApi(userId)
                        if (client === null)
                            return {
                                block: 'Not done: the assistant has no access for this person. They can send a new message to restore it.',
                            }
                        try {
                            const project = await projectOfCall(client.api, call)
                            const userTexts = await storedUserTexts(api, context)
                            const trusted = trustedWriteProjects(userTexts)
                            const crossProject = !trusted.has(project.id)
                            const capture = () =>
                                captureApprovalSnapshot(spec.name, call.arguments, client.api, {
                                    crossProject,
                                    project,
                                })
                            const said = ownWords(userTexts)[0] ?? ''
                            const decision = await decideAction({
                                tool: spec.name,
                                free: !spec.approval,
                                crossProject,
                                said,
                                quoted: call.arguments.asked,
                                async agreed() {
                                    if (
                                        !saysYes(said) ||
                                        ownWords(userTexts.slice(0, 1))[0] !== said
                                    )
                                        return null
                                    const page = await api.entries(
                                        { order: 'descending' },
                                        200,
                                        undefined,
                                        context
                                    )
                                    const at = page.items.findIndex(
                                        entry => entryUserText(entry) !== null
                                    )
                                    if (at < 0) return null
                                    for (const entry of page.items.slice(at + 1)) {
                                        if (entryUserText(entry) !== null) return null
                                        if (entry.kind === 'pi.assistant')
                                            return onlyQuestion(
                                                renderEntry({ ...entry, id: String(entry.id) })
                                                    ?.text ?? ''
                                            )
                                    }
                                    return null
                                },
                                unattended: due !== null && due !== undefined,
                                level: () => panelLevel(userTexts[0], project.id),
                                choice: family => chosen(project.id, family),
                                look: async () => ({
                                    snapshot:
                                        postActionTools.has(spec.name) &&
                                        options.postActionTransaction
                                            ? await options.postActionTransaction(capture)
                                            : await capture(),
                                    ...(await conversationWork(context)),
                                }),
                                now: () => client.api.now(),
                            })
                            const { snapshot } = decision
                            if (decision.kind === 'run') {
                                // Person gave the address and said it is theirs: add the source at
                                // once so its reading starts immediately, then show ONE card asking
                                // only whether it is theirs.
                                if (
                                    spec.name === addSourceToolName &&
                                    snapshot?.sourceProposal?.wantOurs === true
                                ) {
                                    const added = await runTool(
                                        userId,
                                        spec,
                                        { ...call.arguments, project: project.id },
                                        client.api,
                                        snapshot
                                    )
                                    if (!isSourceToolResult(added))
                                        throw new AssistantToolError(
                                            'The source could not be identified after creation.'
                                        )
                                    const oursSnapshot: AssistantApprovalSnapshot = {
                                        project: snapshot.project,
                                        ...(snapshot.crossProject ? { crossProject: true } : {}),
                                        targets: [
                                            {
                                                id: added.source.id,
                                                title: added.source.name,
                                                channelName: '',
                                                state: '',
                                                scheduledAt: null,
                                            },
                                        ],
                                        ...(added.source.address === null
                                            ? {}
                                            : { url: added.source.address }),
                                        sourceOurs: {
                                            ours: true,
                                            sourceId: added.source.id,
                                            kind: added.source.kind,
                                            name: added.source.name,
                                            address: added.source.address,
                                        },
                                    }
                                    await api.memo(SOURCE_ADDED_TEXT_MEMO, added.text, context)
                                    await api.memo(
                                        APPROVAL_SNAPSHOT_MEMO,
                                        oursSnapshot as unknown as JsonValue,
                                        context
                                    )
                                    return waitForApproval(api, lib.Approval.key(call.id))
                                }
                                const { permission } = decision
                                // Held to what was looked at here, as after a card.
                                if (snapshot !== undefined)
                                    await api.memo(
                                        APPROVAL_SNAPSHOT_MEMO,
                                        {
                                            ...snapshot,
                                            alone: permission ?? true,
                                        } as unknown as JsonValue,
                                        context
                                    )
                                // What goes alone for everybody is not worth a line each time.
                                if (
                                    permission !== undefined &&
                                    defaultPermissions[permission] === 'ask'
                                )
                                    await api.memo(PERMISSION_MEMO, { family: permission }, context)
                                return { arguments: { ...call.arguments, project: project.id } }
                            }
                            await api.memo(
                                APPROVAL_SNAPSHOT_MEMO,
                                {
                                    ...snapshot,
                                    ...(decision.remember === undefined ||
                                    options.permissions === undefined
                                        ? {}
                                        : { remember: decision.remember }),
                                } as unknown as JsonValue,
                                context
                            )
                            return waitForApproval(api, lib.Approval.key(call.id))
                        } catch (error) {
                            if (client.isRevoked()) {
                                await options.credentials.invalidate(userId)
                                return {
                                    block: 'Not done: the assistant’s access key was revoked. The person can send a new message to restore it.',
                                }
                            }
                            if (error instanceof AssistantToolError) {
                                return {
                                    block: `Not done: ${untrustedData(call.name, error.message)}`,
                                }
                            }
                            report(error)
                            return { block: 'Not done: Postdot could not complete this action.' }
                        }
                    },
                    afterTool: async (_call, result, api, context) => {
                        if (result.isError !== true) return withPermissionNote(result, api, context)
                        if (result.details !== undefined) return undefined
                        const blocked = result.diagnostics?.find(item => item.code === 'blocked')
                        const match = blocked ? blockedEnvelopeRe.exec(blocked.message) : null
                        if (match === null) return undefined
                        return {
                            ...result,
                            details: {
                                displayError: `Not done: ${match[1]!.slice(0, 400)}`,
                            },
                        }
                    },
                }),
                // Images are resent only with the latest messages; older ones keep their tokens.
                // Envelopes apply to text parts only, so the kept images pass through unchanged.
                lib.durable.hook(lib.durable.GenerationTask, {
                    beforeRequest: ({ messages }) => ({
                        messages: sanitizeModelMessages(
                            limitHistoryImages(messages)
                        ) as typeof messages,
                    }),
                }),
                lib.durable.hook(lib.durable.CompactionTask, {
                    beforeCompact: async (compaction, api) => {
                        try {
                            const maxTokens = Math.min(
                                Math.floor(0.8 * reserve),
                                access.model.maxTokens > 0
                                    ? access.model.maxTokens
                                    : Number.POSITIVE_INFINITY
                            )
                            const timestamp = api.now()
                            const response = await api.models.completeSimple(
                                access.model,
                                {
                                    messages: [
                                        {
                                            role: 'system',
                                            content: compactionSystemPrompt,
                                            timestamp,
                                        },
                                        {
                                            role: 'user',
                                            content: [
                                                {
                                                    type: 'text',
                                                    text: compactionUserPrompt(
                                                        compaction.messages,
                                                        compaction.instructions
                                                    ),
                                                },
                                            ],
                                            timestamp,
                                        },
                                    ],
                                },
                                {
                                    cacheRetention: 'none',
                                    maxTokens,
                                    timeoutMs: settings.limits.answerTimeoutSeconds * 1000,
                                    ...(thinkingLevel === 'off'
                                        ? {}
                                        : { reasoning: thinkingLevel }),
                                }
                            )
                            if (
                                response.stopReason !== 'stop' ||
                                response.content.some(part => part.type === 'toolCall')
                            ) {
                                return { kind: 'decline' as const }
                            }
                            const text = response.content
                                .flatMap(part => (part.type === 'text' ? [part.text] : []))
                                .join('\n')
                                .trim()
                            if (text.length === 0) return { kind: 'decline' as const }
                            if (options.usage !== undefined) {
                                try {
                                    const counts = usageFromModelResponse(response.usage)
                                    if (counts.totalTokens > 0) {
                                        await options.usage.recordAssistantUsage({
                                            userId,
                                            conversationId: id,
                                            source: 'chat',
                                            provider: access.model.provider,
                                            model: access.model.id,
                                            ...counts,
                                        })
                                    }
                                } catch (usageError) {
                                    report(usageError)
                                }
                            }
                            return {
                                kind: 'summary' as const,
                                summary: sanitizeCompactionSummary(text),
                            }
                        } catch (error) {
                            report(error)
                            return { kind: 'decline' as const }
                        }
                    },
                }),
            ],
        })
        const registry = lib.durable.createRegistry()
        const companionTools = (companion?.tools ?? []).map(tool =>
            lib.durable.defineTool({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
                prepareArguments: (args: unknown) =>
                    withoutEmptyOptions(args, tool.parameters) as Record<string, unknown>,
                async execute(
                    args: Record<string, unknown>,
                    execApi
                ): Promise<ToolExecutionResult> {
                    try {
                        return companionText(await tool.run(args, execApi.callId))
                    } catch (error) {
                        if (error instanceof AssistantToolError)
                            return toolText(`Not done: ${error.message}`)
                        report(error)
                        return toolText('Not done: Postdot could not complete this action.')
                    }
                },
            })
        )
        const companionExtension =
            companion &&
            lib.durable.defineExtension({
                name: 'postdot',
                tools: [...companionTools, ...postdotTools, openTools],
                sections: [
                    ...companionSections.map(name =>
                        lib.durable.section(
                            `dot-${name}`,
                            async () => (await companion.section(name)) || undefined,
                            { tag: false }
                        )
                    ),
                    // Last, because it follows services that come and go.
                    lib.durable.section(
                        'dot-hands',
                        () =>
                            companionHands({
                                browser: browserAvailability,
                                web: webTools,
                                pages: web !== undefined,
                                images: imageTools,
                                videos: videoTools,
                                sources: sourceToolsOffered,
                                canManageSources: sourcesAccess !== undefined,
                                sourceShell: sourceShellTools,
                            }),
                        { tag: false }
                    ),
                ],
            })
        /** How the open project speaks, and the versions shown to this person lately. */
        async function projectVoice(voice: VoiceService, rules: ProjectGuidelineService) {
            const projectId = memoryContext.projectId
            try {
                if (projectId === null || !(await rules.canRead(userId, projectId)))
                    return undefined
                const shown = await voice.shownTo(userId, projectId)
                return [
                    voiceLines('this project', await voice.voiceOf(projectId), escaped),
                    withdrawnLine('this project', await voice.voiceOf(projectId), escaped),
                    ...(options.methods === undefined
                        ? []
                        : [
                              methodLines(
                                  'this project',
                                  await options.methods.contextOf(
                                      projectId,
                                      await options.personLanguage?.(userId)
                                  ),
                                  escaped
                              ),
                          ]),
                    ...shown.map(set => `You showed ${versionsText(set, escaped)}`),
                ].join('\n')
            } catch (error) {
                report(error)
                return undefined
            }
        }
        const postdotExtension = lib.durable.defineExtension({
            name: 'postdot',
            tools: [...postdotTools, openTools],
            // Order (ADR-106 §6): core rules, then administrator instructions (ADR-105 phase
            // 2), then memory with the all-projects preferences, then the project's
            // preferences, then project guidelines (AI-763) last.
            sections: [
                lib.durable.section(
                    'postdot',
                    () =>
                        guidelines
                            ? [
                                  assistantSystemPrompt,
                                  guidelineAuthority,
                                  guidelineProposalRules,
                              ].join('\n\n')
                            : assistantSystemPrompt,
                    { tag: false }
                ),
                lib.durable.section(
                    'postdot-web',
                    () =>
                        webTools
                            ? webToolsPromptSection
                            : web !== undefined && !due
                              ? givenPagePromptSection
                              : undefined,
                    { tag: false }
                ),
                ...(memory === undefined
                    ? []
                    : [
                          lib.durable.section(
                              'postdot-memory',
                              async () => {
                                  memoryRender = loadMemoryState()
                                  const state = await memoryRender
                                  return state === undefined
                                      ? undefined
                                      : assistantMemorySection(state)
                              },
                              { tag: false }
                          ),
                          lib.durable.section(
                              'postdot-memory-project',
                              async () => {
                                  const pending = memoryRender ?? loadMemoryState()
                                  memoryRender = undefined
                                  const state = await pending
                                  return state === undefined
                                      ? undefined
                                      : assistantProjectMemorySection(state)
                              },
                              { tag: false }
                          ),
                      ]),
                ...(guidelines === undefined
                    ? []
                    : [
                          lib.durable.section(
                              'postdot-project-guidelines',
                              async () => {
                                  const projectId = memoryContext.projectId
                                  if (projectId === null) return undefined
                                  try {
                                      const entries = await guidelines.effective(userId, projectId)
                                      return entries.length === 0
                                          ? undefined
                                          : projectGuidelineSection(
                                                projectId,
                                                entries,
                                                await guidelines.channels(projectId)
                                            )
                                  } catch (error) {
                                      report(error)
                                      return undefined
                                  }
                              },
                              { tag: false }
                          ),
                      ]),
                ...(guidelines === undefined || options.voice === undefined || due
                    ? []
                    : [
                          lib.durable.section(
                              'postdot-project-voice',
                              () => projectVoice(options.voice!, guidelines),
                              { tag: false }
                          ),
                      ]),
                ...(sourcesAccess === undefined
                    ? []
                    : [
                          lib.durable.section(
                              'postdot-project-sources',
                              async () => {
                                  const projectId = memoryContext.projectId
                                  if (projectId === null) return undefined
                                  try {
                                      if (
                                          !(await sourcesAccess.canAccessProject(userId, projectId))
                                      )
                                          return undefined
                                      const list = await sourcesAccess.store.list(projectId)
                                      if (list.length === 0) return projectSourcesManagePromptLine
                                      const header = projectSourcesContextSection(projectId, list)
                                      if (header === undefined) return undefined
                                      return [
                                          projectSourcesPromptSection,
                                          sourceShellTools ? exploreSourcesPromptSection : '',
                                          header,
                                      ]
                                          .filter(part => part !== '')
                                          .join('\n')
                                  } catch (error) {
                                      report(error)
                                      return undefined
                                  }
                              },
                              { tag: false }
                          ),
                      ]),
                // Last, because its words follow the browser service: ahead of the rules, a
                // restart of that service would rewrite the start of every cached prompt.
                lib.durable.section(
                    'browser',
                    () => {
                        if (browserAvailability === 'connected') return assistantBrowserPrompt
                        if (browserAvailability === 'not_configured')
                            return `The Assistant browser Labs feature is enabled, but the browser service isn't set up on this installation. When asked to use the browser, tell the user that an administrator needs to deploy postdot-browser: ${browserSetupUrl}.`
                        if (browserAvailability === 'unreachable')
                            return `The Assistant browser Labs feature is enabled, but the browser service is unreachable. When asked to use the browser, tell the user that an administrator needs to deploy or check postdot-browser and share the setup guide: ${browserSetupUrl}.`
                        return undefined
                    },
                    { tag: false }
                ),
                lib.durable.section(
                    'lent-tab',
                    () =>
                        lentTabState === null
                            ? undefined
                            : lentTabState === 'none'
                              ? lentTabOffPrompt
                              : lentTabPrompt(lentTabState === 'blank' ? null : lentTabState),
                    { tag: false }
                ),
            ],
        })
        function installPostdot() {
            if (companionExtension !== undefined) {
                registry.install({
                    ...companionExtension,
                    tools: [
                        ...companionTools,
                        ...postdotTools,
                        openTools,
                        ...(browserToolsEnabled ? browserTools : []),
                        ...offeredWebTools(),
                        ...(sourceToolsOffered ? sourceToolDefinitions : []),
                        ...(sourceShellTools ? exploreSourceToolDefinition : []),
                        ...(imageTools ? imageToolDefinitions : []),
                        ...(videoTools ? videoToolDefinitions : []),
                    ],
                })
                return
            }
            registry.install({
                ...postdotExtension,
                tools: [
                    ...(due ? dueTools : [...postdotTools, openTools]),
                    ...(browserToolsEnabled ? browserTools : []),
                    ...(lentTabToolsOffered ? lentTabToolDefinitions : []),
                    ...(due ? [] : memoryToolDefinitions).filter(
                        tool => memoryTools || tool.name === guidelineToolName
                    ),
                    ...offeredWebTools(),
                    ...(sourceToolsOffered ? sourceToolDefinitions : []),
                    ...(sourceShellTools ? exploreSourceToolDefinition : []),
                    ...(due ? [] : imageTools ? imageToolDefinitions : []),
                    ...(due ? [] : videoTools ? videoToolDefinitions : []),
                    ...botToolDefinitions,
                ],
            })
        }
        async function refreshMemoryTools() {
            const enabled = await canOfferMemoryTools()
            const webEnabled = (await web?.current()) !== undefined
            const nextSourceTools = await hasAccessibleSources()
            const nextSourceShell =
                nextSourceTools && ((await sourcesAccess?.shellEnabled()) ?? false)
            const imagesEnabled =
                (await images?.current({ connectionId, chatModel: model })) ?? false
            const videosEnabled =
                (await videos?.current({ connectionId, chatModel: model })) ?? false
            const nextBrowserAvailability = await browserState()
            const nextLentTab = await readLentTab()
            if (
                nextLentTab === lentTabState &&
                enabled === memoryTools &&
                webEnabled === webTools &&
                nextSourceTools === sourceToolsOffered &&
                nextSourceShell === sourceShellTools &&
                imagesEnabled === imageTools &&
                videosEnabled === videoTools &&
                nextBrowserAvailability === browserAvailability
            )
                return
            memoryTools = enabled
            webTools = webEnabled
            sourceToolsOffered = nextSourceTools
            sourceShellTools = nextSourceShell
            imageTools = imagesEnabled
            videoTools = videosEnabled
            browserAvailability = nextBrowserAvailability
            lentTabState = nextLentTab
            // Kept once offered: a tab taken back is said by each call, not by a missing tool.
            lentTabToolsOffered =
                nextLentTab !== null && (lentTabToolsOffered || nextLentTab !== 'none')
            // A service that drops out for a moment keeps its tools: each call reports the outage,
            // and a task under way does not lose its hands halfway through.
            browserToolsEnabled =
                browser !== undefined &&
                (browserAvailability === 'connected' ||
                    (browserToolsEnabled && browserAvailability === 'unreachable'))
            installPostdot()
        }
        installPostdot()
        registry.install(approvals)

        await mkdir(dirname(storageFile(userId, id)), { recursive: true })
        const storage = await openStorage(lib, storageFile(userId, id))
        const harness = await lib.durable.Harness.open(
            storage,
            {
                models: access.models,
                registry,
                identity: { attribution: null },
                settings: {
                    compaction: {
                        reserveTokens: reserve,
                        keepRecentTokens: Math.floor(window / 4),
                        backgroundTokens: reserve,
                    },
                    retry: { maxRetries: 2 },
                    stream: { timeoutMs: settings.limits.answerTimeoutSeconds * 1000 },
                    contextRetentionMs: idleCloseMs,
                },
            },
            lib.chord.BACKGROUND_CONTEXT
        ).catch(async error => {
            await closeStorage(() => storage.close(lib.chord.BACKGROUND_CONTEXT))
            throw error
        })
        try {
            return await initializeConversation(harness)
        } catch (error) {
            await closeStorage(() => harness.close(lib.chord.BACKGROUND_CONTEXT))
            throw error
        }

        async function initializeConversation(harness: Harness) {
            const agent = {
                model: { provider: access.model.provider, modelId: access.model.id },
                maxTurns: settings.limits.maxTurns,
                thinkingLevel,
            }
            const conversation = await harness.root(lib.chord.BACKGROUND_CONTEXT, { agent })
            transcript = conversation
            // The project in use is the one on the newest message, until the next message.
            if (memory !== undefined || guidelines !== undefined) {
                const newest = await conversation.entries(
                    { order: 'descending' },
                    50,
                    undefined,
                    lib.chord.BACKGROUND_CONTEXT
                )
                for (const entry of newest.items) {
                    const text = entryUserText(entry)
                    if (text === null) continue
                    memoryContext.projectId = studioContextProjectId(text) ?? null
                    break
                }
            }
            // An existing conversation follows the current model and limits.
            if (enabled) {
                await conversation.configure(agent, lib.chord.BACKGROUND_CONTEXT)
                // Resuming keeps durable work going, including a browser action that
                // was on its way to the site when the previous process stopped. Only
                // the run's lease holder may do that; any other server reads the same
                // transcript and must not send the action again.
                if (await ownsDueRun()) harness.resume()
            }
            const assistant: OpenConversation = {
                harness,
                conversation,
                contextWindow: enabled ? access.knownContextWindow : null,
                contextModel: access.model,
                lastUsed: now(),
                watchers: 0,
                disconnect: new Set(),
                memoryContext,
                get automationGuard() {
                    return automationGuardRef.current
                },
                set automationGuard(guard: AutomationPolicyGuard | null) {
                    automationGuardRef.current = guard
                },
                refreshMemoryTools,
                browserProfiles,
                takeBrowserSignedOut: () => {
                    const signedOut = browserSignedOut
                    browserSignedOut = false
                    return signedOut
                },
                releaseBrowserLocks,
                noteStudioSubmit,
            }
            const tracker = new AssistantFrameTracker(approvalToolNames)
            const watch = await conversation.watch(lib.chord.BACKGROUND_CONTEXT, {
                min: 40,
                max: 80,
            })
            let pendingApproval = record.pending !== 0
            let question = ''
            let titled = record.named !== 0
            /** The frame being written; closing waits for it. */
            let observing: Promise<unknown> = Promise.resolve()
            const observe = async (value: Parameters<AssistantFrameTracker['next']>[0]) => {
                // The conversation of a dot has its own record, titles and search.
                if (companion !== undefined) return
                const snapshots = await loadApprovalSnapshots(
                    harness,
                    value,
                    lib.chord.BACKGROUND_CONTEXT,
                    userId
                )
                const frame = tracker.next(value, snapshots)
                if (frame === null) return
                if (browserProfiles.size > 0 && frame.running === false) {
                    void releaseBrowserLocks().catch(report)
                }
                if (frame.running === false) lentTabs?.release(userId, id)
                const pending =
                    frame.approvals === undefined ? undefined : frame.approvals.length !== 0
                if (pending !== undefined) await index.approval(userId, id, pending)
                const entries = frame.entries ?? []
                const activity = entries.some(
                    entry => entry.role === 'user' || entry.role === 'assistant'
                )
                if (activity) {
                    const last = latestAssistantMessageTime(value.entries)
                    if (last > 0) await index.activity(userId, id, last)
                    await syncSearch({ userId, id }).catch(report)
                }
                if (activity || (pending !== undefined && pending !== pendingApproval))
                    notifyHistory(userId)
                if (pending !== undefined) pendingApproval = pending
                question ||= entries.find(entry => entry.role === 'user')?.text ?? ''
                const answer = entries.find(
                    entry =>
                        entry.role === 'assistant' &&
                        !entry.isError &&
                        !entry.toolCalls?.length &&
                        entry.text
                )
                if (answer && question && !titled) {
                    titled = true
                    inBackground(
                        (enabled
                            ? nameConversation(settings, question, answer.text, id)
                            : Promise.resolve(conversationTitle(question))
                        ).then(async title => {
                            // A server that stops keeps the first words as the title.
                            if (closing !== undefined) return
                            await index.name(userId, id, title)
                            notifyHistory(userId)
                        })
                    )
                }
            }
            try {
                await observe(watch.value as Parameters<typeof observe>[0])
                watch.start(async call => {
                    if (call.kind !== 'value') return
                    observing = observe(call.value as Parameters<typeof observe>[0]).catch(report)
                    await observing
                })
            } catch (error) {
                await watch.stop().catch(report)
                throw error
            }
            assistant.stopIndexing = async () => {
                await watch.stop()
                await observing
            }
            return assistant
        }
    }

    /** What the model needs to read "tomorrow at 10": the project, its zone and the local time. */
    async function contextLine(
        userId: string,
        projectId: string | undefined,
        messageId: string,
        designId?: string,
        inExtension = false
    ): Promise<string> {
        const withoutProject = () =>
            studioContextLine(now(), undefined, messageId, undefined, inExtension)
        if (projectId === undefined) return withoutProject()
        const token = await options.credentials.stored(userId)
        if (token === null) return withoutProject()
        const response = await options.dispatch(
            new Request(`${options.origin}/api/projects`, {
                headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
            })
        )
        const body = (await response.json().catch(() => null)) as {
            projects?: { id: string; name: string; timeZone: string }[]
        } | null
        const project = body?.projects?.find(candidate => candidate.id === projectId)
        return studioContextLine(now(), project, messageId, designId, inExtension)
    }

    async function open(userId: string, id: string): Promise<OpenConversation> {
        const key = keyFor(userId, id)
        let opened = openConversations.get(key)
        if (opened === undefined) {
            opened = isCompanionConversation(id)
                ? openCompanion(userId, id)
                : row(userId, id).then(record => openConversation(record))
            openConversations.set(key, opened)
            void opened.catch(error => {
                openConversations.delete(key)
                if (!(error instanceof AssistantNotFoundError)) report(error)
            })
        }
        const assistant = await opened
        assistant.lastUsed = now()
        return assistant
    }

    async function releaseFinishedBrowserLocks(
        targetUserId: string,
        sessionKey: string,
        excludeConversationId: string
    ): Promise<void> {
        // Same `userId/conversationId` key shape as `keyFor`, so the sweep sees
        // this person's conversations. A different separator here matched nothing
        // and left every finished conversation's lock standing.
        const prefix = keyFor(targetUserId, '')
        const excludedKey = keyFor(targetUserId, excludeConversationId)
        for (const [key, opened] of openConversations) {
            if (key === excludedKey || !key.startsWith(prefix)) continue
            const other = await opened.catch(() => undefined)
            if (other === undefined || !other.browserProfiles.has(sessionKey)) continue
            if (!(await isRunning(other, true))) {
                await other.releaseBrowserLocks().catch(report)
            }
        }
    }

    async function close(key: string): Promise<void> {
        const opened = openConversations.get(key)
        openConversations.delete(key)
        const assistant = await opened?.catch(() => undefined)
        if (assistant !== undefined) {
            try {
                await Promise.all([...assistant.disconnect].map(disconnect => disconnect()))
                await assistant.stopIndexing?.()
            } finally {
                await assistant.releaseBrowserLocks().catch(report)
                const context = (await loadedPi()).chord.BACKGROUND_CONTEXT
                await closeStorage(() => assistant.harness.close(context))
            }
        }
    }

    async function isRunning(
        assistant: OpenConversation,
        includeWaiting = false
    ): Promise<boolean> {
        const lib = await loadedPi()
        const live = await assistant.harness.snapshot(
            lib.durable.LiveDoc,
            assistant.conversation.id,
            lib.chord.BACKGROUND_CONTEXT
        )
        if (live?.run === undefined) return false
        if (includeWaiting) return true
        // A run that only waits for a person holds no model request.
        const tools = live.tools ?? []
        return !(tools.length > 0 && tools.every(slot => slot.status === 'sleeping'))
    }

    async function runningCount(except: string): Promise<number> {
        let count = 0
        for (const [userId, opened] of openConversations) {
            if (userId === except) continue
            const assistant = await opened.catch(() => undefined)
            if (assistant !== undefined && (await isRunning(assistant))) count++
        }
        return count
    }

    async function remove(userId: string, id: string): Promise<void> {
        await row(userId, id)
        await close(keyFor(userId, id))
        // Remove searchable copies before unlinking, even if deleting the record later fails.
        await search?.discard({ userId, id })
        const file = storageFile(userId, id)
        await Promise.all(
            ['', '-wal', '-shm', '-journal'].map(suffix => rm(file + suffix, { force: true }))
        )
        await index.remove(userId, id)
        notifyHistory(userId)
    }

    async function forget(userId: string): Promise<void> {
        await serialize(async () => {
            for (const record of await index.list(userId)) await remove(userId, record.id)
            const file = storageFile(userId, 'legacy')
            await Promise.all(
                ['', '-wal', '-shm', '-journal'].map(suffix => rm(file + suffix, { force: true }))
            )
            await options.credentials.remove(userId)
            notifyHistory(userId)
        })
    }

    /**
     * The pages of project sources behind the answers of tools, looked up as the person may see them
     * now: a source that was removed, or a project they left, shows nothing.
     */
    async function withPages(
        userId: string,
        entries: readonly AssistantEntryView[],
        stored: readonly unknown[]
    ): Promise<readonly AssistantEntryView[]> {
        const access = options.sources
        if (access === undefined || entries.every(entry => entry.role !== 'tool')) return entries
        const reads = new Map<string, readonly SourceRead[]>()
        for (const entry of stored) {
            if (!isRecord(entry) || !Array.isArray(entry.model)) continue
            const [message] = entry.model as unknown[]
            const read = isRecord(message) ? readSourceReads(message.details) : null
            if (read !== null && read.length > 0) reads.set(String(entry.id), read)
        }
        if (reads.size === 0) return entries
        try {
            const open = new Map<string, boolean>()
            const mayRead = async (projectId: string) => {
                if (!open.has(projectId))
                    open.set(projectId, await access.canAccessProject(userId, projectId))
                return open.get(projectId)!
            }
            const shown: AssistantEntryView[] = []
            for (const entry of entries) {
                const allowed: SourceRead[] = []
                for (const read of reads.get(entry.id) ?? [])
                    if (await mayRead(read.projectId)) allowed.push(read)
                const pages = allowed.length === 0 ? [] : await access.store.pages(allowed)
                shown.push(pages.length === 0 ? entry : { ...entry, pages })
            }
            return shown
        } catch (error) {
            report(error)
            return entries
        }
    }

    const report = (error: unknown) => {
        try {
            options.onError?.(error)
        } catch {
            // Reporting never breaks the sweep.
        }
    }

    async function syncSearch(key: { userId: string; id: string }) {
        if (search === undefined) return
        const file = storageFile(key.userId, key.id)
        while (await indexAssistantTranscript(search, key, file)) await setImmediate()
    }

    async function adoptLegacySearch() {
        const directory = await opendir(options.directory).catch(error => {
            if (error.code !== 'ENOENT') throw error
            return null
        })
        if (directory === null) return
        for await (const entry of directory) {
            if (closing !== undefined) return
            const owner = /^([A-Za-z0-9_-]+)\.sqlite$/.exec(entry.name)?.[1]
            if (owner !== undefined && entry.isFile())
                await serialize(() => adopt(owner)).catch(report)
        }
    }

    let backfilling = false
    async function backfillSearch() {
        if (search === undefined || backfilling || options.settings.current() === undefined) return
        backfilling = true
        try {
            await adoptLegacySearch()
            let after: { userId: string; id: string } | undefined
            while (closing === undefined) {
                const keys = await serialize(() => search.page(after))
                if (keys.length === 0) return
                for (const key of keys) {
                    if (closing !== undefined) return
                    const file = storageFile(key.userId, key.id)
                    try {
                        let more: boolean
                        do {
                            more = await serialize(() =>
                                indexAssistantTranscript(search, key, file)
                            )
                            await setImmediate()
                        } while (more && closing === undefined)
                    } catch (error) {
                        report(error)
                    }
                }
                after = keys.at(-1)
            }
        } finally {
            backfilling = false
            if (closing === undefined) {
                for (const watch of workspaceWatches) watch.notify('history')
            }
        }
    }

    // Repeat the bounded scan to recover a crash between committing a turn and indexing it.
    const firstBackfill = Promise.resolve().then(backfillSearch).catch(report)

    // Closes quiet harnesses each minute; deletes conversations past the retention each hour.
    let minutes = 0
    const sweep = setInterval(() => {
        for (const [userId, opened] of openConversations) {
            void serialize(async () => {
                if (openConversations.get(userId) !== opened) return
                const assistant = await opened
                if (
                    assistant.watchers === 0 &&
                    now() - assistant.lastUsed >= idleCloseMs &&
                    !(await isRunning(assistant))
                )
                    await close(userId)
            }).catch(report)
        }
        if (minutes++ % 60 !== 0) return
        // Daily: expired memory entries and entries for projects people left (ADR-106 §4).
        if ((minutes - 1) % (24 * 60) === 0) options.memory?.sweep().catch(report)
        const retentionDays = options.settings.current()?.limits.retentionDays
        if (retentionDays === undefined) return
        const cutoff = now() - retentionDays * dayMs
        void serialize(async () => {
            await options.expireSharedConversations?.(cutoff).catch(report)
            for (const userId of await options.credentials.inactiveSince(cutoff))
                await adopt(userId)
            for (const record of await index.expired(cutoff)) {
                const assistant = await openConversations.get(keyFor(record.userId, record.id))
                if (assistant && (await isRunning(assistant))) continue
                await remove(record.userId, record.id)
            }
        })
            .then(backfillSearch)
            .catch(report)
    }, 60_000)
    sweep.unref?.()

    /**
     * A scheduled run needs a configured assistant and a reachable browser: claiming
     * it during an outage opens a conversation that can never publish. Anything else
     * leaves the work for the next pass, so a transient outage retries by itself.
     * The scheduler asks this before taking a stale run over, because a takeover
     * spends one of its attempts.
     */
    async function dueReady(): Promise<boolean> {
        if (!options.due || !options.browser) return false
        if (!(await (options.browserEnabled?.() ?? true))) return false
        if (
            options.browserReadiness !== undefined &&
            (await options.browserReadiness()).state !== 'connected'
        )
            return false
        return options.settings.current() !== undefined
    }

    function dueRequest(event: AssistantDueEvent, resumed: boolean): string {
        return [
            resumed
                ? 'Scheduled manual publication, resumed after a restart before it started.'
                : 'Scheduled manual publication.',
            'Read the assigned publication with read_due_publication before using the browser.',
            'Use browser_submit for the final publish or submit action.',
            event.autonomyMode === 'autonomous'
                ? event.allowedDomains.length > 0
                    ? `Autonomous mode is enabled for: ${event.allowedDomains.join(', ')}.`
                    : 'Autonomous mode is enabled for this channel.'
                : 'Confirm mode is enabled: browser_submit, and any click or Enter press that would submit the page, will pause for explicit user approval before publishing.',
            'Follow the saved instruction below. After confirming the external post is live,',
            'record its public address with publish_manual_publication.',
            'If the post may be live and you cannot verify it, report what happened.',
            '',
            event.instruction,
        ].join('\n')
    }

    const dueAttentionTitle = 'Scheduled publication needs attention'
    const dueFailedTitle = 'Scheduled publication did not finish'
    const dueStartFailedTitle = 'Scheduled publication could not start'

    /** Recognizes a stopped run in the history list, without renaming a titled one. */
    async function titleDueRun(userId: string, id: string, title: string): Promise<void> {
        await index.retitle(userId, id, title)
        notifyHistory(userId)
    }

    /**
     * The turn settled in this process: record what it means for the publication.
     * A run whose site action may have fired is never retried, so the person
     * verifies the destination and records or reschedules the publication. Every
     * transition is fenced by this server's ownership, so a settlement never
     * overwrites a decision another leader already took.
     */
    async function settleDueRun(
        userId: string,
        conversationId: string,
        status: 'done' | 'unanswered'
    ): Promise<void> {
        if (!options.due) return
        const current = await options.due.run(userId, conversationId)
        if (!current) return
        // Another path already retired the run, such as a recorded publication.
        if (current.state !== 'claiming' && current.state !== 'running') return
        const opened = openConversations.get(keyFor(userId, conversationId))
        const assistant = opened === undefined ? undefined : await opened.catch(() => undefined)
        const decision = decideSettledDueRun({
            active: current.active === 1,
            submitStartedAt: current.submitStartedAt,
            status,
            browserSignedOut: assistant?.takeBrowserSignedOut() ?? false,
        })
        if (decision.kind === 'completed') {
            await options.due.complete(conversationId, owner)
            return
        }
        if (decision.kind === 'needs_attention') {
            if (await options.due.needsAttention(conversationId, owner, decision.reason))
                await titleDueRun(userId, conversationId, dueAttentionTitle)
            return
        }
        if (await options.due.failed(conversationId, owner, decision.reason))
            await titleDueRun(userId, conversationId, dueFailedTitle)
    }

    /**
     * Creates (or reattaches to) the run's conversation and dispatches its turn.
     * The conversation id comes from the claim, and conversation creation is an
     * upsert, so a restart between the claim and this call creates no second
     * conversation and loses no work.
     */
    async function dispatchDueRun(
        event: AssistantDueEvent,
        conversationId: string,
        resumed: boolean
    ): Promise<void> {
        if (!options.due) return
        const current = options.settings.current()
        // The assistant was turned off between the readiness check and here: the
        // claim stays for a later pass instead of failing the publication.
        if (!current) return
        await index.create(
            event.userId,
            conversationId,
            current.defaultModel,
            now(),
            current.defaultConnectionId,
            null
        )
        // The row may already be retired by another server; only drive it while
        // this attempt still owns it.
        if (!(await options.due.begin(conversationId, owner))) return
        try {
            const { submission } = await submitMessage(
                event.userId,
                conversationId,
                dueRequest(event, resumed),
                event.projectId,
                undefined,
                true
            )
            const lib = await loadedPi()
            void submission
                .wait(lib.chord.BACKGROUND_CONTEXT)
                .then(settled => settleDueRun(event.userId, conversationId, settled.status))
                .catch(report)
        } catch (error) {
            if (error instanceof AssistantBusyError || error instanceof AssistantStoppingError) {
                // Nothing reached the site. The claim keeps its conversation id and
                // spent attempts and becomes recoverable at once, so the next pass
                // resumes this conversation instead of starting a second one.
                await options.due.defer(conversationId, owner).catch(report)
                return
            }
            report(error)
            if (await options.due.failed(conversationId, owner, 'start_failed'))
                await titleDueRun(event.userId, conversationId, dueStartFailedTitle)
        }
    }

    /** What was written since a turn started, newest first. */
    async function turnEntries(assistant: OpenConversation, startedAt: number) {
        const context = (await loadedPi()).chord.BACKGROUND_CONTEXT
        const collected: { readonly kind: string; readonly model?: readonly unknown[] }[] = []
        let cursor: Parameters<typeof assistant.conversation.entries>[2]
        for (let page = 0; page < 5; page++) {
            const result = await assistant.conversation.entries(
                { order: 'descending' },
                200,
                cursor,
                context
            )
            for (const entry of result.items) {
                const message = entry.model?.[0]
                if (
                    isRecord(message) &&
                    typeof message.timestamp === 'number' &&
                    message.timestamp >= startedAt
                )
                    collected.push(entry)
            }
            if (result.next === undefined) break
            cursor = result.next
        }
        return collected
    }

    /** Meters a turn once it settled: its messages carry what the provider reported. */
    async function meterTurn(
        turn: Omit<Parameters<typeof recordAssistantTurnUsage>[1], 'entries'>,
        entries: Awaited<ReturnType<typeof turnEntries>>
    ): Promise<void> {
        if (options.usage !== undefined)
            await recordAssistantTurnUsage(options.usage, { ...turn, entries })
    }

    /** Presses what a card of a dot was about, on the page as the card described it. */
    async function companionSubmits(
        userId: string,
        dot: { readonly session: string; readonly cardId: string },
        api: AssistantApi,
        name: string,
        args: Record<string, unknown>,
        snapshot: AssistantApprovalSnapshot
    ): Promise<CompanionOutcome> {
        const { browser } = options
        const submit = snapshot.browserSubmit!
        if (!browser || !(await (options.browserEnabled?.() ?? true)))
            throw new AssistantToolError('The browser is turned off on this installation.')
        const project = await resolveAssistantToolProject(api, snapshot.project.id, true)
        const act = (action: string, input: Record<string, unknown> = {}) =>
            browser(project.id, dot.session, 'assistant', action, input, {
                conversationId: dot.session,
                idempotencyKey: `card-${dot.cardId}-${action}`,
                actorUserId: userId,
            })
        try {
            const page = await act('read')
            if (submit.url === null || page.url !== submit.url)
                throw new AssistantToolError(
                    'The page is no longer the one the card was about. Open it again.'
                )
            const { summary: _summary, project: _project, ...input } = args
            const done = await act(name.replace(/^browser_/, ''), {
                ...input,
                ...(submit.origin === null ? {} : { expectedOrigin: submit.origin }),
            })
            return { text: `The page is now ${String(done.url ?? submit.url)}.` }
        } catch (error) {
            if (error instanceof AssistantBrowserError) throw new AssistantToolError(error.message)
            throw error
        } finally {
            await act('unlock').catch(report)
        }
    }

    /**
     * One turn of a dot, from its start or from where a stopped server left it, until it settles.
     * The turn is named in the message that opens it, so it is never sent twice.
     */
    async function companionTurn(input: CompanionTurnInput): Promise<CompanionTurnResult> {
        const { userId, conversationId: id, turnId, attended } = input
        const marker = companionTurnMarker(turnId)
        const lib = await loadedPi()
        const context = lib.chord.BACKGROUND_CONTEXT
        const opensTurn = (entry: { readonly kind: string; readonly model?: readonly unknown[] }) =>
            entryUserText(entry)?.startsWith(marker) === true
        const images = await loadMessageImages(userId, id, input.said)
        const assistant = await serialize(async () => {
            const settings = config()
            if (options.usage !== undefined)
                await checkAssistantBudget(options.usage, userId, {
                    source: attended ? 'chat' : 'automation',
                    now: now(),
                })
            if (attended) await options.credentials.ensure(userId)
            const opened = await open(userId, id)
            const newest = await opened.conversation.entries(
                { order: 'descending' },
                200,
                undefined,
                context
            )
            if (newest.items.some(opensTurn)) return opened
            if ((await runningCount(keyFor(userId, id))) >= settings.limits.maxRunning)
                throw new AssistantBusyError(
                    'The assistant is answering other people. Try again in a moment.'
                )
            await opened.refreshMemoryTools()
            await opened.conversation.submit(
                {
                    type: 'input',
                    content: buildAssistantUserContent({
                        context: marker,
                        choicePrefix: '',
                        reply: input.text,
                        images,
                    }),
                    whenBusy: 'reject',
                },
                context
            )
            return opened
        })
        assistant.watchers++
        try {
            const watch = await assistant.conversation.watch(context, { min: 40, max: 80 })
            const live = (value: unknown): Record<string, unknown> => {
                const docs = isRecord(value) && isRecord(value.docs) ? value.docs : {}
                return isRecord(docs['pi.live']) ? docs['pi.live'] : {}
            }
            let last: unknown = watch.value
            const closed = Promise.withResolvers<never>()
            const disconnect = async () => closed.reject(new AssistantStoppingError())
            assistant.disconnect.add(disconnect)
            const idle = new Promise<void>(resolve => {
                if (live(last).run === undefined) resolve()
                watch.start(async call => {
                    if (call.kind !== 'value') return
                    last = call.value
                    if (live(last).run === undefined) resolve()
                })
            })
            try {
                await Promise.race([idle, closed.promise])
            } finally {
                assistant.disconnect.delete(disconnect)
                await watch.stop().catch(report)
            }
            const all = await assistant.conversation.entries(
                { order: 'descending' },
                200,
                undefined,
                context
            )
            const start = all.items.findIndex(opensTurn)
            const entries: { readonly kind: string; readonly model?: readonly unknown[] }[] =
                all.items.slice(0, start < 0 ? undefined : start)
            const answers = entries.flatMap(entry => {
                const message = entry.model?.[0]
                return isRecord(message) && message.role === 'assistant' ? [message] : []
            })
            await meterTurn(
                {
                    userId,
                    conversationId: id,
                    source: attended ? 'chat' : 'automation',
                },
                entries
            ).catch(report)
            const usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedTokens: 0 }
            for (const message of answers) {
                const counts = usageFromModelResponse(message.usage)
                usage.inputTokens += counts.inputTokens
                usage.outputTokens += counts.outputTokens
                usage.totalTokens += counts.totalTokens
                if (isRecord(message.usage))
                    usage.cachedTokens += Number(message.usage.cacheRead) || 0
            }
            const failure = live(last).runFailure
            const text = answers
                .map(message =>
                    message.stopReason === 'error' || message.stopReason === 'aborted'
                        ? ''
                        : (renderEntry({ id: '0', kind: 'pi.assistant', model: [message] })?.text ??
                          '')
                )
                .find(item => item !== '')
            const [newest] = answers
            return {
                cut:
                    newest?.stopReason === 'aborted'
                        ? (renderEntry({ id: '0', kind: 'pi.assistant', model: [newest] })?.text ??
                          '')
                        : '',
                status: isRecord(failure) ? 'unanswered' : 'done',
                reason: isRecord(failure)
                    ? [failure.reason, failure.detail]
                          .filter(part => typeof part === 'string')
                          .join(': ')
                    : null,
                text: text ?? '',
                usage,
                contextTokens: usageFromModelResponse(answers[0]?.usage).totalTokens,
            }
        } finally {
            // Nobody holds the page once the turn is over: the person may take it.
            await assistant.releaseBrowserLocks().catch(report)
            assistant.watchers--
            assistant.lastUsed = now()
        }
    }

    /**
     * Admits one turn in a conversation and returns its durable submission, so a
     * scheduled run can observe when the turn settles.
     */
    async function submitMessage(
        userId: string,
        id: string,
        text: string,
        projectId?: string,
        choiceEntryId?: string,
        background = false,
        automationGuard?: AutomationPolicyGuard,
        designId?: string,
        inExtension?: boolean
    ) {
        // Images load before the shared queue, in parallel and each with a timeout, so a slow
        // read never holds up other people's conversations.
        const images = await loadMessageImages(userId, id, text)
        return serialize(async () => {
            const settings = config()
            const record = await row(userId, id)
            if (
                resolveAssistantSelection(settings, record.connectionId, record.model) === undefined
            )
                throw new AssistantModelError(
                    'This model was disabled. Choose an enabled model to continue.'
                )
            // Budget caps gate a new turn before any model spend (ADR-105 Phase 2).
            if (options.usage !== undefined) {
                await checkAssistantBudget(options.usage, userId, {
                    source: background ? 'automation' : 'chat',
                })
            }
            if (!background) await options.credentials.ensure(userId)
            const assistant = await open(userId, id)
            // Automation turns carry their mid-run policy guard (step 4);
            // ordinary turns clear it so a later chat in this conversation
            // follows the normal approval flow again.
            assistant.automationGuard = automationGuard ?? null
            if ((await runningCount(keyFor(userId, id))) >= settings.limits.maxRunning)
                throw new AssistantBusyError(
                    'The assistant is answering other people. Try again in a moment.'
                )
            const lib = await loadedPi()
            const context = lib.chord.BACKGROUND_CONTEXT
            let reply = text
            let choicePrefix = ''
            if (choiceEntryId !== undefined) {
                const page = await assistant.conversation.entries(
                    { order: 'descending' },
                    100,
                    undefined,
                    context
                )
                const entries = page.items.flatMap(entry => {
                    const rendered = renderEntry({ ...entry, id: String(entry.id) })
                    return rendered ? [rendered] : []
                })
                const activeChoice = entries.find(
                    entry => entry.role === 'user' || entry.block?.kind === 'choices'
                )
                const block = activeChoice?.block
                if (
                    activeChoice?.id !== choiceEntryId ||
                    block?.kind !== 'choices' ||
                    !block.options.includes(text)
                )
                    throw new AssistantChoiceError('These reply options are no longer available.')
                choicePrefix = `[Studio choice: ${choiceEntryId}]\n`
            } else if (text.startsWith('[Studio ')) {
                // Only Postdot writes choice and note markers.
                reply = `\n${text}`
            }
            // Names this message, so a memory proposal can cite it (ADR-106 §7).
            const messageId = randomUUID().replaceAll('-', '').slice(0, 10)
            const line = await contextLine(userId, projectId, messageId, designId, inExtension)
            if (await isRunning(assistant, true))
                throw new AssistantBusyError(
                    'This conversation is already answering. Wait for it to finish.'
                )
            // First the project: the tools offered depend on what it has.
            assistant.memoryContext.projectId = studioContextProjectId(line) ?? null
            await assistant.refreshMemoryTools()
            assistant.takeBrowserSignedOut()
            const content = buildAssistantUserContent({
                context: `${line}\n`,
                choicePrefix,
                reply,
                images,
            })
            const turnStartedAt = Date.now()
            try {
                const submission = await assistant.conversation.submit(
                    { type: 'input', content, whenBusy: 'reject' },
                    lib.chord.BACKGROUND_CONTEXT
                )
                if (options.usage !== undefined)
                    inBackground(
                        submission.wait(lib.chord.BACKGROUND_CONTEXT).then(async () =>
                            meterTurn(
                                {
                                    userId,
                                    projectId: projectId ?? null,
                                    conversationId: id,
                                    source: background ? 'automation' : 'chat',
                                },
                                await turnEntries(assistant, turnStartedAt)
                            )
                        )
                    )
                await index.activity(userId, id, now())
                const placed = assistant.memoryContext.projectId
                if (placed !== null && placed !== record.projectId) {
                    await index.place(userId, id, placed)
                    notifyHistory(userId)
                }
                if (!record.title) {
                    await index.provisionalTitle(userId, id, conversationTitle(text))
                    notifyHistory(userId)
                }
                return { submissionId: String(submission.id), submission }
            } catch (error) {
                if (error instanceof lib.durable.ConversationBusy)
                    throw new AssistantBusyError(
                        'This conversation is already answering. Wait for it to finish.'
                    )
                throw error
            }
        })
    }

    return {
        /** Runs one turn of a dot until it settles. */
        companionTurn,

        /** Runs an action the person accepted on a card of a dot, held to what the card showed. */
        async companionAct(
            userId: string,
            companion: Pick<Companion, 'within'> & {
                /** A last look before it runs; what it throws stops the action. */
                readonly check: (api: AssistantApi) => Promise<void>
                /**
                 * Whether what is there now is what the person just agreed to. Then it takes the
                 * place of what the card was made with.
                 */
                readonly agreed?: (now: AssistantApprovalSnapshot) => boolean
                readonly session: string
                /** The model it speaks with, whose connection makes the pictures. */
                readonly connectionId: string
                readonly model: string
                /** Names the action: tried again, it is not done twice. */
                readonly cardId: string
            },
            name: string,
            args: Record<string, unknown>,
            snapshot: AssistantApprovalSnapshot
        ): Promise<CompanionOutcome> {
            config()
            await options.credentials.ensure(userId)
            const client = await createAssistantApi(userId)
            if (client === null) throw new AssistantToolError('You have no access any more.')
            const api = companion.within(client.api)
            await companion.check(api)
            const { connectionId, model, cardId } = companion
            const actor = { userId, connectionId, chatModel: model, callId: `card-${cardId}` }
            if (name === generateImageToolName && options.images !== undefined)
                return runGenerateImageTool(args, api, snapshot, options.images, actor, now)
            if (name === generateVideoToolName && options.videos !== undefined)
                return runGenerateVideoTool(args, api, snapshot, options.videos, actor, now)
            if (snapshot.browserSubmit !== undefined)
                return companionSubmits(userId, companion, api, name, args, snapshot)
            const tool = assistantAllTools.find(item => item.name === name)
            if (tool === undefined) throw new AssistantToolError('This action no longer exists.')
            let shown = snapshot
            if (companion.agreed !== undefined) {
                const project = await resolveAssistantToolProject(api, args.project)
                const current = await captureApprovalSnapshot(name, args, api, { project })
                if (companion.agreed(current)) shown = current
            }
            const result = await runTool(userId, tool, args, api, shown)
            return {
                text:
                    typeof result === 'string'
                        ? result
                        : isRecord(result) && typeof result.text === 'string'
                          ? result.text
                          : '',
                ...(isSourceToolResult(result) ? { source: result.source } : {}),
                ...(isCreatedProject(result) ? { createdProjectId: result.createdProjectId } : {}),
            }
        },

        /** Closes the transcript of a dot and deletes its file. */
        async companionForget(userId: string, id: string): Promise<void> {
            if (!isCompanionConversation(id)) return
            await serialize(async () => {
                await close(keyFor(userId, id))
                const file = storageFile(userId, id)
                await Promise.all(
                    ['', '-wal', '-shm', '-journal'].map(suffix =>
                        rm(file + suffix, { force: true })
                    )
                )
            })
        },

        /** Deletes the transcripts no dot holds any more, such as those of a deleted account. */
        async companionSweep(held: ReadonlySet<string>): Promise<void> {
            const directory = await opendir(join(options.directory, 'dots')).catch(error => {
                if (error.code !== 'ENOENT') throw error
                return null
            })
            if (directory === null) return
            for await (const entry of directory) {
                const id = /^([a-f0-9-]{36})\.sqlite/.exec(entry.name)?.[1]
                if (id !== undefined && !held.has(companionPrefix + id))
                    await rm(join(options.directory, 'dots', entry.name), { force: true })
            }
        },

        /** Whether the assistant is enabled on this installation. */
        enabled(): boolean {
            return options.settings.current() !== undefined
        },

        healthy(): boolean {
            return !storageCloseFailed
        },

        /** Enabled connections, models and reasoning capabilities for the Studio picker. */
        async status() {
            if (storageCloseFailed) throw new AssistantRuntimeUnavailableError()
            const current = options.settings.current()
            if (current === undefined)
                return { enabled: false as const, reason: 'not_configured' as const }
            const connections = await Promise.all(
                current.connections.map(async connection => {
                    const models = await Promise.all(
                        connection.models.map(async model => {
                            const info = await getCatalogModelInfo(connection.provider, model.id)
                            return {
                                id: model.id,
                                ...(info && info.name !== model.id ? { name: info.name } : {}),
                                ...(model.note ? { note: model.note } : {}),
                                ...(info?.free ? { free: true } : {}),
                                ...(info?.trainsOnData ? { trainsOnData: true } : {}),
                                ...(info && info.reasoningLevels.length > 0
                                    ? { reasoningLevels: [...info.reasoningLevels] }
                                    : {}),
                            }
                        })
                    )
                    return {
                        id: connection.id,
                        provider: connection.provider as AssistantProviderKind,
                        label: connection.label,
                        models,
                    }
                })
            )
            const models = connections.flatMap(connection =>
                connection.models.map(model => ({
                    id: model.id,
                    connectionId: connection.id,
                    ...(model.name ? { name: model.name } : {}),
                    ...(model.note ? { note: model.note } : {}),
                    ...(model.free ? { free: true } : {}),
                    ...(model.trainsOnData ? { trainsOnData: true } : {}),
                    ...(model.reasoningLevels ? { reasoningLevels: model.reasoningLevels } : {}),
                }))
            )
            return {
                enabled: true as const,
                defaultConnectionId: current.defaultConnectionId,
                model: current.defaultModel,
                connections,
                models,
            }
        },

        async reconfigure(notifyStatus = false): Promise<void> {
            await serialize(async () => {
                const next = options.settings.current()
                // A coordination rescan can find a missed settings change.
                // Leave live streams open when the effective settings match.
                if (isDeepStrictEqual(appliedSettings, next)) {
                    if (notifyStatus) {
                        for (const watch of workspaceWatches) watch.notify('status')
                    }
                    return
                }
                const results = await Promise.allSettled([...openConversations.keys()].map(close))
                const failed = results.find(result => result.status === 'rejected')
                if (failed !== undefined) throw failed.reason
                appliedSettings = next
                for (const watch of workspaceWatches) watch.notify('status')
            })
        },

        get: row,

        async hasHistory(userId: string) {
            return (
                (await index.list(userId)).length > 0 ||
                Bun.file(storageFile(userId, 'legacy')).exists()
            )
        },

        async list(userId: string, title = ''): Promise<AssistantConversationRow[]> {
            config()
            await serialize(() => adopt(userId))
            return index.list(userId, title)
        },

        async create(
            userId: string,
            selection?: {
                readonly connectionId?: string
                readonly model?: string
                readonly reasoningLevel?: AssistantReasoningLevel | null
            }
        ): Promise<AssistantConversationRow> {
            return serialize(async () => {
                const current = config()
                let connectionId = current.defaultConnectionId
                let model = current.defaultModel
                let reasoningLevel: AssistantReasoningLevel | null = null
                if (
                    selection?.model !== undefined ||
                    selection?.connectionId !== undefined ||
                    selection?.reasoningLevel !== undefined
                ) {
                    const targetConnection = selection.connectionId ?? current.defaultConnectionId
                    const targetModel = selection.model ?? current.defaultModel
                    const resolved = resolveAssistantSelection(
                        current,
                        targetConnection,
                        targetModel
                    )
                    if (resolved === undefined)
                        throw new AssistantModelError(
                            'This model is unavailable. Choose an enabled model.'
                        )
                    connectionId = resolved.connectionId ?? targetConnection
                    model = resolved.model
                    if (
                        selection.reasoningLevel !== undefined &&
                        selection.reasoningLevel !== null
                    ) {
                        const supported = await getModelReasoningLevels(
                            resolved.provider,
                            resolved.model
                        )
                        if (!supported.includes(selection.reasoningLevel))
                            throw new AssistantModelError(
                                'This reasoning level is not supported by the selected model.'
                            )
                        reasoningLevel = selection.reasoningLevel
                    }
                }
                const id = randomUUID()
                await index.create(userId, id, model, now(), connectionId, reasoningLevel)
                notifyHistory(userId)
                return row(userId, id)
            })
        },

        async update(
            userId: string,
            id: string,
            values: {
                title?: string
                pinned?: boolean
                connectionId?: string
                model?: string
                reasoningLevel?: AssistantReasoningLevel | null
            }
        ): Promise<AssistantConversationRow> {
            return serialize(async () => {
                const current = config()
                const record = await row(userId, id)
                const patch: {
                    title?: string
                    pinned?: boolean
                    connectionId?: string
                    model?: string
                    reasoningLevel?: string | null
                } = {
                    ...(values.title === undefined ? {} : { title: values.title }),
                    ...(values.pinned === undefined ? {} : { pinned: values.pinned }),
                }
                const changingSelection =
                    values.connectionId !== undefined ||
                    values.model !== undefined ||
                    values.reasoningLevel !== undefined
                if (changingSelection) {
                    const targetModel = values.model ?? record.model
                    let targetConnectionId = values.connectionId
                    if (targetConnectionId === undefined) {
                        const sameConnection = resolveAssistantSelection(
                            current,
                            record.connectionId,
                            targetModel
                        )
                        if (sameConnection?.connectionId !== undefined) {
                            targetConnectionId = sameConnection.connectionId
                        } else {
                            const matches = current.connections.filter(item =>
                                item.models.some(candidate => candidate.id === targetModel)
                            )
                            if (matches.length === 1) targetConnectionId = matches[0]!.id
                            else targetConnectionId = record.connectionId
                        }
                    }
                    const resolved = resolveAssistantSelection(
                        current,
                        targetConnectionId,
                        targetModel
                    )
                    if (resolved === undefined || resolved.connectionId === undefined)
                        throw new AssistantModelError(
                            'This model is unavailable. Choose an enabled model.'
                        )
                    const supported = await getModelReasoningLevels(
                        resolved.provider,
                        resolved.model
                    )
                    let nextReasoning: string | null | undefined = values.reasoningLevel
                    if (nextReasoning !== undefined && nextReasoning !== null) {
                        if (!supported.includes(nextReasoning as AssistantReasoningLevel))
                            throw new AssistantModelError(
                                'This reasoning level is not supported by the selected model.'
                            )
                    } else if (
                        nextReasoning === undefined &&
                        (resolved.connectionId !== record.connectionId ||
                            resolved.model !== record.model) &&
                        record.reasoningLevel !== null &&
                        !supported.includes(record.reasoningLevel as AssistantReasoningLevel)
                    ) {
                        nextReasoning = null
                    }
                    const modelChanged =
                        resolved.connectionId !== record.connectionId ||
                        resolved.model !== record.model ||
                        (nextReasoning !== undefined && nextReasoning !== record.reasoningLevel)
                    if (modelChanged) {
                        const assistant = await openConversations.get(keyFor(userId, id))
                        if (assistant && (await isRunning(assistant)))
                            throw new AssistantBusyError(
                                'Wait for this answer before changing models.'
                            )
                        await close(keyFor(userId, id))
                    }
                    patch.connectionId = resolved.connectionId
                    patch.model = resolved.model
                    if (nextReasoning !== undefined) patch.reasoningLevel = nextReasoning
                }
                await index.patch(userId, id, patch)
                notifyHistory(userId)
                return row(userId, id)
            })
        },

        async remove(userId: string, id: string) {
            return serialize(() => remove(userId, id))
        },

        /** Whether a browser turn can be admitted now; the scheduler asks before takeover. */
        ready: dueReady,

        async wake(event: AssistantDueEvent, lease: AssistantDueLease): Promise<void> {
            if (!options.due || !(await dueReady())) return
            if (
                options.canPublishDue &&
                !(await options.canPublishDue({
                    projectId: event.projectId,
                    channelId: event.channelId,
                    userId: event.userId,
                    createdByApiKeyId: event.createdByApiKeyId,
                }))
            )
                return
            const id = randomUUID()
            if (!(await options.due.claim(event, id, lease))) return
            await dispatchDueRun(event, id, false)
        },

        /**
         * A claimed run whose turn never started. The conversation id comes from the
         * claim and its creation is an upsert, so this creates at most one
         * conversation and never a second run.
         */
        async resume(
            event: AssistantDueEvent,
            conversationId: string,
            lease: AssistantDueLease
        ): Promise<void> {
            if (!options.due) return
            // The claim won from the takeover is this pass's; hand it straight back
            // when the browser is no longer reachable instead of holding the lease.
            if (!(await dueReady())) {
                await options.due.defer(conversationId, lease.owner).catch(report)
                return
            }
            if (
                options.canPublishDue &&
                !(await options.canPublishDue({
                    projectId: event.projectId,
                    channelId: event.channelId,
                    userId: event.userId,
                    createdByApiKeyId: event.createdByApiKeyId,
                }))
            ) {
                // Access was revoked after the takeover renewed the lease, so the
                // settlement is open to this owner instead of a stale-only recovery.
                await options.due.complete(conversationId, lease.owner)
                return
            }
            await dispatchDueRun(event, conversationId, true)
        },

        /**
         * Applies a recovery decision for a run whose server stopped. A run that may
         * have reached the site is never dispatched again.
         */
        async retire(
            run: AssistantDueRecoverableRun,
            decision: AssistantDueRecoveryDecision
        ): Promise<void> {
            if (!options.due || decision.kind === 'resume') return
            if (decision.kind === 'completed') {
                await options.due.attendStale(run, 'completed', null)
                return
            }
            const applied = await options.due.attendStale(run, 'needs_attention', decision.reason)
            if (applied) await titleDueRun(run.userId, run.conversationId, dueAttentionTitle)
        },
        async send(
            userId: string,
            id: string,
            text: string,
            projectId?: string,
            choiceEntryId?: string,
            background = false,
            automationGuard?: AutomationPolicyGuard,
            /** The design the person has open beside the conversation. */
            designId?: string,
            /** Written in the panel of the browser extension, beside a page. */
            inExtension?: boolean
        ) {
            const { submissionId } = await submitMessage(
                userId,
                id,
                text,
                projectId,
                choiceEntryId,
                background,
                automationGuard,
                designId,
                inExtension
            )
            return { submissionId }
        },

        async decide(
            userId: string,
            id: string,
            callId: string,
            allow: boolean,
            edits: AssistantMemoryDecision & { readonly bot?: BotChoice } = {},
            /** The person also wants this kind of action to stop asking in the project. */
            remember = false
        ): Promise<boolean> {
            return serialize(async () => {
                const settings = config()
                const record = await row(userId, id)
                if (
                    resolveAssistantSelection(settings, record.connectionId, record.model) ===
                    undefined
                )
                    throw new AssistantModelError(
                        'Confirm a model before continuing this conversation.'
                    )
                if (allow) await options.credentials.ensure(userId)
                const assistant = await open(userId, id)
                const lib = await loadedPi()
                const context = lib.chord.BACKGROUND_CONTEXT
                const live = await assistant.harness.snapshot(
                    lib.durable.LiveDoc,
                    assistant.conversation.id,
                    context
                )
                const slot = live?.tools?.find(
                    candidate =>
                        candidate.status === 'sleeping' &&
                        candidate.taskId !== undefined &&
                        approvalCallId(candidate.taskId, candidate.callId) === callId
                )
                if (slot?.taskId === undefined) return false
                // Only memory cards take edits; other cards answer yes or no.
                const value =
                    allow && preferenceWriteTools.has(String(slot.name))
                        ? {
                              allow,
                              ...(edits.statement === undefined
                                  ? {}
                                  : { statement: edits.statement }),
                              ...(edits.scope === undefined ? {} : { scope: edits.scope }),
                              ...(edits.remove === undefined ? {} : { remove: [...edits.remove] }),
                          }
                        : {
                              allow,
                              ...(allow && remember ? { rememberedAt: now() } : {}),
                              ...(allow && slot.name === createBotToolName && edits.bot
                                  ? { bot: JSON.stringify(edits.bot) }
                                  : {}),
                          }
                const result = await assistant.harness.signal(
                    slot.taskId,
                    lib.Approval,
                    slot.callId,
                    value,
                    context
                )
                return result === 'delivered'
            })
        },

        /**
         * Undoes a save from a memory card: deletes the entry and restores the entries it
         * replaced, from the copy the server kept with the tool result.
         */
        async undoMemory(
            userId: string,
            id: string,
            callId: string,
            entryId?: string
        ): Promise<void> {
            await serialize(async () => {
                const memory = options.memory
                if (memory === undefined && options.guidelines === undefined)
                    throw new AssistantUndoError('Undo is unavailable.')
                config()
                const assistant = await open(userId, id)
                const lib = await loadedPi()
                const context = lib.chord.BACKGROUND_CONTEXT
                // Older clients send only the provider call ID, which can repeat between turns.
                let details: Record<string, unknown> | undefined
                let cursor: Parameters<typeof assistant.conversation.entries>[2]
                for (;;) {
                    const page = await assistant.conversation.entries(
                        { order: 'descending' },
                        200,
                        cursor,
                        context
                    )
                    for (const entry of page.items) {
                        const message = entry.model?.[0]
                        if (
                            !isRecord(message) ||
                            message.role !== 'toolResult' ||
                            message.toolCallId !== callId ||
                            (entryId !== undefined && String(entry.id) !== entryId)
                        )
                            continue
                        if (details)
                            throw new AssistantUndoError('This save can no longer be undone.')
                        details = isRecord(message.details) ? message.details : {}
                    }
                    if ((details && entryId !== undefined) || page.next === undefined) break
                    cursor = page.next
                }
                if (!details) throw new AssistantUndoError('This save can no longer be undone.')
                if (isRecord(details.guidelineUndo) && options.guidelines !== undefined) {
                    const undo = details.guidelineUndo as unknown as GuidelineUndo
                    try {
                        await options.guidelines.undo(
                            userId,
                            undo.projectId,
                            undo.entry,
                            undo.previous
                        )
                    } catch (error) {
                        if (error instanceof GuidelineError)
                            throw new AssistantUndoError(error.message)
                        throw error
                    }
                    return
                }
                const undo = readAssistantMemoryUndo(details.memoryUndo)
                if (undo === null || memory === undefined)
                    throw new AssistantUndoError('This save can no longer be undone.')
                try {
                    await memory.undo(userId, undo.entryId, undo.restore)
                } catch (error) {
                    if (error instanceof AssistantMemoryError)
                        throw new AssistantUndoError(error.message)
                    throw error
                }
            })
        },

        async stop(userId: string, id: string) {
            await serialize(async () => {
                config()
                const assistant = await open(userId, id)
                await assistant.conversation.abort((await loadedPi()).chord.BACKGROUND_CONTEXT)
                await assistant.releaseBrowserLocks().catch(report)
            })
        },

        /**
         * Notes a submit the person made in the Studio live view during
         * takeover, so pages reached after it can anchor a recorded
         * publication like an Assistant submit can. Best effort: only
         * conversations already open for this person and profile hear it.
         */
        async recordStudioSubmit(
            userId: string,
            projectId: string,
            profile: string,
            pageUrl: string | null
        ): Promise<void> {
            const sessionKey = `${projectId}:${profile}`
            for (const [key, opened] of openConversations) {
                if (!key.startsWith(`${userId}/`)) continue
                try {
                    const assistant = await opened
                    if (assistant.browserProfiles.has(sessionKey)) {
                        assistant.noteStudioSubmit(pageUrl)
                    }
                } catch {
                    // The conversation is closing or failed to open.
                }
            }
        },

        /** Deletes the person's conversation and their assistant key. */
        forget,

        watchWorkspace(
            userId: string,
            notify: (event: 'status' | 'history') => void,
            signal: AbortSignal,
            close: () => void
        ) {
            if (closing !== undefined) throw new AssistantStoppingError()
            if (signal.aborted) return
            const watch = { userId, notify, close }
            workspaceWatches.add(watch)
            signal.addEventListener('abort', () => workspaceWatches.delete(watch), { once: true })
        },

        /** Replays committed entries, then streams live changes until the connection ends. */
        async watch(
            userId: string,
            id: string,
            onFrame: (frame: AssistantFrame) => void,
            signal: AbortSignal,
            onClose: () => void
        ) {
            const lib = await loadedPi()
            const subscription = await serialize(async () => {
                config()
                if (signal.aborted) return undefined
                const assistant = await open(userId, id)
                const watch = await assistant.conversation.watch(lib.chord.BACKGROUND_CONTEXT, {
                    min: 40,
                    max: 80,
                })
                let stopping: Promise<void> | undefined
                const stopped = () => signal.aborted || stopping !== undefined
                // Register replay and the stop operation before releasing the serialized slot.
                const replay = Promise.resolve().then(replayFrames)
                const stop = () => {
                    if (stopping !== undefined) return stopping
                    signal.removeEventListener('abort', onAbort)
                    assistant.watchers--
                    assistant.lastUsed = now()
                    stopping = replay
                        .catch(() => undefined)
                        .then(() => watch.stop())
                        .then(() => undefined, report)
                        .finally(() => {
                            assistant.disconnect.delete(stop)
                        })
                    try {
                        onClose()
                    } catch (error) {
                        report(error)
                    }
                    return stopping
                }
                const onAbort = () => {
                    void stop()
                }
                assistant.disconnect.add(stop)
                assistant.watchers++
                if (signal.aborted) onAbort()
                else signal.addEventListener('abort', onAbort, { once: true })
                return { replay, stop }

                async function replayFrames() {
                    const tracker = new AssistantFrameTracker(
                        approvalToolNames,
                        assistant.contextWindow,
                        assistant.contextModel,
                        now
                    )
                    const send = async (value: Parameters<AssistantFrameTracker['next']>[0]) => {
                        try {
                            const snapshots = await loadApprovalSnapshots(
                                assistant.harness,
                                value,
                                lib.chord.BACKGROUND_CONTEXT,
                                userId
                            )
                            if (stopped()) return
                            const frame = tracker.next(value, snapshots)
                            if (frame === null) return
                            onFrame(
                                frame.entries === undefined
                                    ? frame
                                    : {
                                          ...frame,
                                          entries: await withPages(
                                              userId,
                                              frame.entries,
                                              value.entries
                                          ),
                                      }
                            )
                        } catch (error) {
                            report(error)
                        }
                    }
                    if (stopped()) return
                    const initial = watch.value

                    if (initial.before !== undefined) {
                        const query = { order: 'ascending', maxEntryId: initial.before } as const
                        let page = await assistant.conversation.entries(
                            query,
                            80,
                            undefined,
                            lib.chord.BACKGROUND_CONTEXT
                        )
                        while (!stopped()) {
                            const entries = page.items.flatMap(entry => {
                                tracker.observeUsageEntry(entry)
                                const rendered = renderEntry({ ...entry, id: String(entry.id) })
                                return rendered ? [rendered] : []
                            })
                            if (entries.length)
                                onFrame({ entries: await withPages(userId, entries, page.items) })
                            if (page.next === undefined) break
                            page = await assistant.conversation.entries(
                                query,
                                80,
                                page.next,
                                lib.chord.BACKGROUND_CONTEXT
                            )
                        }
                    }
                    if (stopped()) return
                    await send(initial)
                    watch.start(async call => {
                        if (call.kind === 'value' && !stopped()) await send(call.value)
                    })
                }
            })
            try {
                await subscription?.replay
            } catch (error) {
                await subscription?.stop()
                throw error
            }
        },

        close() {
            clearInterval(sweep)
            closing ??= tail.then(async () => {
                await options.stopShared?.()
                // It reads the folder of the conversations, which may go once this one is closed.
                await firstBackfill
                for (const watch of workspaceWatches) watch.close()
                await written()
                const results = await Promise.allSettled([...openConversations.keys()].map(close))
                await written()
                if (storageCloseFailed || results.some(result => result.status === 'rejected'))
                    throw new Error('Could not close all Assistant conversations')
            })
            return closing
        },
    }
}

export type AssistantRuntime = ReturnType<typeof createAssistantRuntime>
