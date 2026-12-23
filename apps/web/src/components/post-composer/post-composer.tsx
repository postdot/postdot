import type { ComposerAssistProposal } from '@postdot/core'
import { composerAssistApplyProposal, composerAssistTargetText } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { cn } from '@postdot/ui/lib/utils'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { useQuery } from '@tanstack/react-query'
import {
    lazy,
    Suspense,
    useDeferredValue,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ComponentProps,
    type ReactNode,
} from 'react'

import { useAssistantWorkspaceOptional } from '@/components/assistant-workspace-context'
import {
    ComposerAssistMenu,
    ComposerAssistProposalCard,
    ComposerAssistWorking,
    type ComposerAssistActionRequest,
} from '@/components/composer-assist'
import { ContinueInAssistantButton } from '@/components/composer-assistant-actions'
import { MediaAttachmentPicker } from '@/components/media-attachment-picker'
import { PublicationComposer } from '@/components/publication-composer'
import { PublicationDraftPreview } from '@/components/publication-draft-preview'
import { PublicationTagPicker } from '@/components/publication-tag-picker'
import {
    PublicationChannelSettings,
    PublicationChannelTabs,
    publicationSharedTabId,
    type ComposerChannelSet,
} from '@/components/publication-target-list'
import { PublicationTextCount } from '@/components/publication-text-count'
import { PublicationTextEditor } from '@/components/publication-text-editor'
import { api, type ChannelListItem, type MediaReference, type PublisherConnection } from '@/lib/api'
import {
    ComposerAssistError,
    requestComposerAssistProposal,
    saveComposerAssistPreference,
    useComposerAssistStatus,
} from '@/lib/composer-assist'
import {
    composerAssistAdaptAvailable,
    composerAssistRevisionMoved,
    composerAssistTargetAcceptRefused,
    hasComposerAssistSelection,
} from '@/lib/composer-assist-guards'
import {
    buildComposerAssistantHandoffPrompt,
    registerComposerBridgeComposer,
} from '@/lib/composer-assistant-bridge'
import {
    type ComposerBodyConstraint,
    strictestTextMeasure,
    useComposerChannelProfiles,
} from '@/lib/composer-content-limits'
import { countComposerText, getComposerTextFields } from '@/lib/composer-text-constraints'
import { formatCivilSchedule, parseDateTimeLocal, projectZoneSuffix } from '@/lib/date-time'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { getNativeEditorProfile } from '@/lib/native-presentation'
import { isMentionChannel, useChannelComposerEmoji } from '@/lib/use-channel-composer-emoji'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

import { useThreadPreviewMedia } from './thread-preview-media'
import {
    postSharedScopeId,
    type PostComposition,
    type PostCompositionTarget,
} from './use-post-composition'

/**
 * The GIF surfaces load only when the composer shows them.
 *
 * The picker brings its own query plumbing and the tile is only ever rendered for a post that
 * already carries a GIF, so neither belongs in the route's static closure.
 */
const PublicationGifPicker = lazy(() =>
    import('@/components/publication-gif-picker').then(module => ({
        default: module.PublicationGifPicker,
    }))
)
const GifAttachmentTile = lazy(() =>
    import('./gif-attachment-tile').then(module => ({ default: module.GifAttachmentTile }))
)

const ConfiguredPublicationEditor = lazy(() =>
    import('@/components/configured-publication-editor').then(module => ({
        default: module.ConfiguredPublicationEditor,
    }))
)

type TagPickerProps = ComponentProps<typeof PublicationTagPicker>
export interface PostComposerProps {
    readonly composition: PostComposition
    readonly project: { readonly id: string; readonly timeZone: string }
    readonly activeChannels: readonly ChannelListItem[]
    /** Named channel sets offered first in the picker; one click selects their channels. */
    readonly channelSets?: readonly ComposerChannelSet[]
    /** Reusable text blocks offered in the editor toolbar, inserted at the caret. */
    readonly signatures?: readonly string[]
    /** The default signature prefill, so picking another one replaces it. */
    readonly defaultSignature?: string
    readonly connections: readonly PublisherConnection[]
    readonly pending: boolean
    readonly disabled?: boolean
    readonly configuredEditor?: boolean
    readonly readOnly?: boolean
    /**
     * "All channels" cannot change anything: every channel is published, cancelled or being
     * delivered. The post text is then shown, not edited (SPEC-013 locked channels).
     */
    readonly sharedReadOnly?: boolean
    readonly onRemoveTarget?: (targetId: string) => void
    readonly createChannel?: ReactNode
    readonly footer?: ReactNode
    readonly headlineVisible?: boolean
    readonly channelNavigation?: ReactNode
    readonly preview?: ReactNode
    readonly settings?: ReactNode
    readonly tags?: ReactNode
    readonly sharedPanel?: ReactNode
    readonly channelPanel?: (target: PostCompositionTarget) => ReactNode
    /** What continues the active channel's first message inside the writing card. */
    readonly channelContinuation?: (target: PostCompositionTarget) => ReactNode
    /** What continues the post text inside the writing card on "All channels". */
    readonly sharedContinuation?: ReactNode
    /** Post-level notes shown on every tab, right under the writing card (pending quotes). */
    readonly postPanel?: ReactNode
    /** The active channel's state strip, above the title and editor it acts on. */
    readonly channelStatus?: (target: PostCompositionTarget) => ReactNode
    /**
     * The active channel's own title field. On a channel tab the title, like the text, is the
     * channel's; the post title stays on "All channels". The second argument is the
     * writing-help spark for that title, to render beside the channel title input; it is
     * absent when writing help is unavailable, opted out, or the title is read-only.
     */
    readonly channelTitle?: (target: PostCompositionTarget, headlineAssist: ReactNode) => ReactNode
    /**
     * Server-revision key for accepting writing-help proposals on an existing post (the
     * post source revision plus each channel draft revision). Snapshotted when a proposal
     * is asked for; if it moves before the accept, the accept refuses instead of splicing
     * the proposal into server-refreshed text. Absent on a new post, where the text
     * comparison alone decides.
     */
    readonly assistRevisionKey?: string
    /**
     * The active channel shown as the platform shows it instead of its editor (UX-774). Null
     * keeps the editor; a read view also takes the place of the side preview.
     */
    readonly channelReadView?: (target: PostCompositionTarget) => ReactNode
    /**
     * Whether the editor says if a channel shares the post text, with its reset. The post page
     * shows that state on the channel itself and puts the reset in the channel menu.
     */
    readonly channelTextMode?: boolean
    readonly pickerTags: TagPickerProps['tags']
    readonly onCreateProjectTag?: TagPickerProps['onCreateTag']
    readonly mediaDisabled: boolean
    readonly mediaReadOnly: boolean
    readonly onMediaPreparationChange: (pending: boolean) => void
    readonly onError: (error: unknown) => boolean
}

/** Shared writing surface. Persistence, recovery and final actions belong to its caller. */
export function PostComposer({
    composition,
    project,
    activeChannels,
    channelSets,
    signatures,
    defaultSignature,
    connections,
    pending,
    disabled = false,
    configuredEditor = true,
    readOnly = false,
    sharedReadOnly = false,
    onRemoveTarget,
    createChannel,
    footer,
    channelPanel,
    sharedContinuation,
    postPanel,
    channelContinuation,
    channelStatus,
    channelTitle,
    assistRevisionKey,
    channelReadView,
    channelTextMode = true,
    channelNavigation,
    headlineVisible,
    preview,
    settings,
    tags,
    sharedPanel,
    pickerTags,
    onCreateProjectTag,
    mediaDisabled,
    mediaReadOnly,
    onMediaPreparationChange,
    onError,
}: PostComposerProps) {
    const { locale } = useLanguage()
    const {
        postTitle,
        postContent,
        sourceMedia,
        sourceGif,
        publicationTargets,
        publicationTagIds,
        defaultDeliveryMode,
        defaultScheduledAt,
        customizedTargetIds,
        customizedContentTargetIds,
        activePublicationTabId,
        activeContentTarget,
        activeTarget,
        resolvedActiveContentScopeId,
        activeContentTargetUsesSharedContent,
        activeText,
        onPostTitleChange,
        onSourceMediaChange,
        onSourceGifChange,
        onPublicationTagIdsChange,
        onPublicationTargetsChange,
        selectContentScope,
        editScopeText,
        editActiveText,
        useSharedTargetContent,
        removeTarget,
        handleDefaultDeliveryModeChange,
        handleDefaultScheduledAtChange,
        handleTargetCustomizationChange,
    } = composition
    const contentReadOnly =
        readOnly || (activeContentTarget ? activeContentTarget.locked === true : sharedReadOnly)
    const lockedTargetIds = new Set(
        publicationTargets.filter(target => target.locked).map(target => target.id)
    )
    const [mediaToolbar, setMediaToolbar] = useState<HTMLDivElement | null>(null)
    // The GIF tab appears only where an administrator saved a provider key and turned the
    // picker on. When it is off, nothing renders and the availability read is all that happens.
    const gifAvailability = useQuery({
        queryKey: ['gif-picker-availability'],
        queryFn: () => api.getGifAvailability(),
        staleTime: 60_000,
    })
    const gifPickerEnabled = gifAvailability.data?.enabled === true
    const [availableMedia, setAvailableMedia] = useState<MediaReference[]>([])
    const [scheduleDetailsOpen, setScheduleDetailsOpen] = useState(() =>
        publicationTargets.some(
            target =>
                target.deliveryMode === 'automatic' &&
                connections.find(connection => connection.channelId === target.channelId)?.state !==
                    'active'
        )
    )
    const selectedPublicationCount = publicationTargets.filter(
        target => target.channelId !== ''
    ).length
    const [visitedEditorScopes, setVisitedEditorScopes] = useState<Set<string>>(
        () => new Set([publicationSharedTabId])
    )
    useEffect(() => {
        if (!configuredEditor) return
        setVisitedEditorScopes(current =>
            current.has(resolvedActiveContentScopeId)
                ? current
                : new Set(current).add(resolvedActiveContentScopeId)
        )
    }, [configuredEditor, resolvedActiveContentScopeId])
    const renderedEditorScopes = new Set([...visitedEditorScopes, resolvedActiveContentScopeId])
    const activePreviewTarget = activeContentTarget ?? activeTarget ?? publicationTargets[0]
    const activePreviewChannel = activeChannels.find(
        channel => channel.id === activePreviewTarget?.channelId
    )
    // Only the channels this composition publishes to matter here: their rules are what the
    // text has to satisfy, and reading every channel would cost a request per channel.
    const selectedChannels = useMemo(() => {
        const channelIds = new Set(publicationTargets.map(target => target.channelId))
        channelIds.delete('')
        return activeChannels.filter(channel => channelIds.has(channel.id))
    }, [activeChannels, publicationTargets])
    // Custom emoji and mention suggestions come from the selected channels' own
    // connections; the active channel's server answers first when it supports them.
    // A channel with no connected account has no server to ask.
    const connectedChannels = useMemo(
        () =>
            selectedChannels.filter(channel =>
                connections.some(
                    connection =>
                        connection.channelId === channel.id && connection.state === 'active'
                )
            ),
        [connections, selectedChannels]
    )
    const customEmojiSets = useChannelComposerEmoji(project.id, connectedChannels)
    const mentionChannel = useMemo(() => {
        const ordered =
            activePreviewChannel !== undefined && isMentionChannel(activePreviewChannel)
                ? [activePreviewChannel, ...selectedChannels]
                : selectedChannels
        return ordered.find(isMentionChannel) ?? null
    }, [activePreviewChannel, selectedChannels])
    const mentionTarget = useMemo(
        () =>
            mentionChannel === null
                ? null
                : { projectId: project.id, channelId: mentionChannel.id },
        [mentionChannel, project.id]
    )
    const channelProfiles = useComposerChannelProfiles(project.id, selectedChannels)
    const activeProfile =
        activePreviewChannel === undefined
            ? undefined
            : channelProfiles.get(activePreviewChannel.id)
    const textFields = useMemo(
        () =>
            activeProfile === undefined ||
            activeProfile.failed ||
            activeProfile.profile === undefined
                ? null
                : getComposerTextFields(activeProfile.profile, { media: sourceMedia }),
        [activeProfile, sourceMedia]
    )
    // A channel's field limits describe that channel's copy. The shared text on "All channels" has
    // no destination of its own, so it carries no single channel's validation (audit).
    const channelSelected = activeContentTarget !== undefined
    // One channel that reads the shared text: there is nothing to tell apart, so the post is
    // that channel's. A rich-text channel keeps both, because its own editor writes a document
    // the other channels could not read.
    const onlyTarget = selectedPublicationCount === 1 ? publicationTargets[0] : undefined
    const soleTarget =
        channelNavigation === undefined &&
        onlyTarget !== undefined &&
        activeContentTarget === undefined &&
        !customizedContentTargetIds.has(onlyTarget.id) &&
        getNativeEditorProfile(
            activeChannels.find(channel => channel.id === onlyTarget.channelId)?.execution
        ) === 'plain'
            ? onlyTarget
            : undefined
    const showHeadline =
        headlineVisible ??
        // The post's own title always has a home on "All channels": without it a long
        // paragraph becomes the only name the post ever gets (QA1A-24).
        (channelSelected
            ? textFields?.headline !== undefined && textFields?.headline !== null
            : true)
    // The shared text is checked against the narrowest limit of the channels that receive it,
    // so a warning appears while writing instead of the server's refusal afterwards (QA1A-17).
    const headlineCount =
        channelSelected && textFields?.headline
            ? countComposerText(postTitle, textFields.headline)
            : null
    const textRule = providerRegistry.forExecution(activePreviewChannel?.execution)?.text
    const TextCount = textRule?.Count
    const usesWeightedTextRules = textRule !== undefined
    // The counters and the validity line are derived from the text, and a keystroke is the one
    // moment they may lag a frame behind: reading a stale copy during the urgent render keeps the
    // keystroke below a frame, and React re-runs this tree at low priority straight after.
    const measuredText = useDeferredValue(activeText)
    const activeTextValidation = usesWeightedTextRules ? textRule!.parse(measuredText) : null
    const bodyCount =
        channelSelected && textFields?.body
            ? countComposerText(measuredText, textFields.body)
            : null
    const sharedBodyCounter = useMemo(() => {
        if (channelSelected) return null
        let narrowest: {
            readonly constraint: ComposerBodyConstraint
            readonly channelName: string
            readonly ratio: number
        } | null = null
        for (const channel of selectedChannels) {
            const sharesText = !publicationTargets.some(
                target =>
                    target.channelId === channel.id && customizedContentTargetIds.has(target.id)
            )
            const profile = channelProfiles.get(channel.id)
            if (!sharesText || profile?.failed !== false || profile.profile === undefined) continue
            const constraint = getComposerTextFields(profile.profile, { media: sourceMedia }).body
            if (constraint === null) continue
            const measure = strictestTextMeasure(
                countComposerText(measuredText, constraint),
                constraint
            )
            if (measure === null) continue
            const ratio = measure.count / measure.limit
            if (narrowest === null || ratio > narrowest.ratio) {
                narrowest = { constraint, channelName: channel.name, ratio }
            }
        }
        return narrowest === null
            ? null
            : {
                  constraint: narrowest.constraint,
                  channelName: narrowest.channelName,
                  result: countComposerText(measuredText, narrowest.constraint),
              }
    }, [
        measuredText,
        channelProfiles,
        channelSelected,
        customizedContentTargetIds,
        publicationTargets,
        selectedChannels,
        sourceMedia,
    ])
    const activeTextInvalid =
        bodyCount?.invalid === true ||
        sharedBodyCounter?.result.invalid === true ||
        (activeTextValidation !== null &&
            measuredText.trim().length > 0 &&
            !activeTextValidation.valid)
    const previewMedia = sourceMedia
        .map(selection => availableMedia.find(asset => asset.asset.id === selection.assetId))
        .filter((asset): asset is MediaReference => asset !== undefined)
    // Each message of a thread publishes its own attachments, so the preview draws them under
    // the message that carries them.
    const previewThreadMedia = useThreadPreviewMedia(
        project.id,
        activePreviewTarget?.contentDocument?.thread
    )
    const [pendingRemovalId, setPendingRemovalId] = useState<string | null>(null)
    const readView =
        activeContentTarget && channelReadView ? channelReadView(activeContentTarget) : null
    // The schedule bar is read in the project zone: label it when that is not the
    // viewer's zone (PUB-05), like every other displayed scheduled time.
    const defaultScheduleCivil = formatCivilSchedule(defaultScheduledAt, locale)
    const defaultScheduleInstant = parseDateTimeLocal(defaultScheduledAt, project.timeZone)
    const defaultScheduleLabel =
        defaultScheduleCivil === ''
            ? m.date_time_picker_placeholder()
            : defaultScheduleCivil +
              projectZoneSuffix(
                  project.timeZone,
                  undefined,
                  typeof defaultScheduleInstant === 'number' ? defaultScheduleInstant : undefined
              )
    // QA1B-23: a channel that can only be published by hand never publishes itself, so the
    // time beside it is a reminder, not a promise. Naming it as a schedule would read as two
    // competing actions on one screen.
    const publishesByHand =
        defaultDeliveryMode === 'manual' ||
        selectedChannels.some(channel => channel.executionMode === 'manual')
    const activeChannelById = new Map(activeChannels.map(channel => [channel.id, channel]))
    const manualDeliveryCount = publicationTargets.filter(target => {
        const channel = activeChannelById.get(target.channelId)
        return (
            channel?.executionMode === 'manual' ||
            (target.deliveryMode ?? defaultDeliveryMode) === 'manual'
        )
    }).length
    const automaticDeliveryCount = Math.max(0, publicationTargets.length - manualDeliveryCount)
    const hasMixedDelivery = automaticDeliveryCount > 0 && manualDeliveryCount > 0
    const deliverySummaryLabel = hasMixedDelivery
        ? m.composer_delivery_mixed_label({
              automatic: formatMessageNumber(automaticDeliveryCount),
              manual: formatMessageNumber(manualDeliveryCount),
          })
        : publishesByHand
          ? m.composer_by_hand_summary()
          : m.publication_new_automatic_publication()

    // Composer writing help: proposals only, applied through the same actions as typing.
    const assistantWorkspace = useAssistantWorkspaceOptional()
    const assistStatus = useComposerAssistStatus()
    const assistAvailable =
        assistStatus.data?.available === true && assistStatus.data?.optedOut === false
    const [assistProposal, setAssistProposal] = useState<ComposerAssistProposal | null>(null)
    const [assistPending, setAssistPending] = useState(false)
    const [assistError, setAssistError] = useState<string | null>(null)
    const [bodySelection, setBodySelection] = useState<{ start: number; end: number } | null>(null)
    const lastAssist = useRef<{
        field: 'title' | 'body'
        projectId: string
        scopeId: string
        text: string
        selection: { start: number; end: number } | undefined
        request: ComposerAssistActionRequest
        /** Every adapt target effective text at request time, by target id. */
        targets: Readonly<Record<string, string>>
        /** Server-revision key at request time; accepting refuses if it moved since. */
        revisionKey: string | undefined
    } | null>(null)
    // Monotonic request id: only the latest run may show its answer. Dismissing,
    // refusing stale and opting out advance it, so a late answer never resurrects.
    const assistRun = useRef(0)
    const assistProjectId = useRef(project.id)
    assistProjectId.current = project.id

    useEffect(() => {
        setBodySelection(null)
    }, [resolvedActiveContentScopeId])

    // A proposal belongs to the project whose text it was asked for; opening another
    // project drops it instead of offering it against that project's words.
    useEffect(() => {
        assistRun.current++
        setAssistPending(false)
        setAssistProposal(null)
        setAssistError(null)
        setBodySelection(null)
        lastAssist.current = null
    }, [project.id])

    const assistChannels = useMemo(
        () =>
            selectedChannels.flatMap(channel => {
                const target = publicationTargets.find(item => item.channelId === channel.id)
                if (target === undefined) return []
                const profile = channelProfiles.get(channel.id)
                const constraint =
                    profile?.failed === false && profile.profile !== undefined
                        ? getComposerTextFields(profile.profile, { media: sourceMedia }).body
                        : null
                return [
                    {
                        targetId: target.id,
                        channelId: channel.id,
                        channelName: channel.name,
                        ...(constraint?.maxGraphemes !== null &&
                        constraint?.maxGraphemes !== undefined
                            ? { maxLength: constraint.maxGraphemes }
                            : {}),
                    },
                ]
            }),
        [selectedChannels, publicationTargets, channelProfiles, sourceMedia]
    )

    // The effective text of a scope, the same reading the editors show: the shared
    // text, or a customized or locked channel version own text. Undefined when a
    // channel target no longer exists, so accepts refuse instead of guessing.
    function scopeTextAt(scopeId: string): string | undefined {
        if (scopeId === postSharedScopeId) return postContent
        const target = publicationTargets.find(item => item.id === scopeId)
        if (target === undefined) return undefined
        return target.customized || target.locked ? target.content : postContent
    }

    async function runAssist(request: ComposerAssistActionRequest, field: 'title' | 'body') {
        const text = field === 'title' ? postTitle : activeText
        if (text.trim() === '') return
        const scope =
            field === 'body' &&
            activeContentTarget !== undefined &&
            activePreviewChannel !== undefined
                ? {
                      kind: 'channel' as const,
                      targetId: activeContentTarget.id,
                      channelId: activeContentTarget.channelId,
                      channelName: activePreviewChannel.name,
                  }
                : { kind: 'shared' as const }
        const selection = field === 'body' ? (bodySelection ?? undefined) : undefined
        const activeChannel = assistChannels.find(
            channel => channel.channelId === activePreviewChannel?.id
        )
        // Adapt is whole channel bodies only: never from the title or a selection,
        // and never without real targets. The menu hides it there; refuse here too,
        // so no request can carry adapted titles or selected slices into channels.
        if (
            request.action === 'adapt-channel' &&
            !composerAssistAdaptAvailable({
                field,
                selection,
                channelCount: assistChannels.length,
            })
        )
            return
        const channels =
            request.action === 'adapt-channel'
                ? assistChannels
                : request.action === 'fit-channel' && activeChannel !== undefined
                  ? [activeChannel]
                  : undefined
        // Snapshot the origin text (below) and every adapt target effective text now.
        // Accepting rechecks each target against this snapshot, customized or not.
        const targets: Record<string, string> = {}
        if (request.action === 'adapt-channel') {
            for (const channel of assistChannels) {
                const snapshot = scopeTextAt(channel.targetId)
                if (snapshot !== undefined) targets[channel.targetId] = snapshot
            }
        }
        const runId = ++assistRun.current
        setAssistPending(true)
        setAssistError(null)
        lastAssist.current = {
            field,
            projectId: project.id,
            scopeId: resolvedActiveContentScopeId,
            text,
            selection,
            request,
            targets,
            revisionKey: assistRevisionKey,
        }
        try {
            const proposal = await requestComposerAssistProposal({
                action: request.action,
                projectId: project.id,
                scope,
                field,
                text,
                ...(selection === undefined ? {} : { selection }),
                ...(request.tone === undefined ? {} : { tone: request.tone }),
                ...(request.targetLanguage === undefined
                    ? {}
                    : { targetLanguage: request.targetLanguage }),
                ...(request.instruction === undefined ? {} : { instruction: request.instruction }),
                ...(channels === undefined || channels.length === 0 ? {} : { channels }),
            })
            if (runId !== assistRun.current) return
            // The person may have opened another project while the model answered; a
            // late proposal for the old project's words must not land here. Refreshing
            // the preference also drops an answer that arrives after opting out
            // elsewhere: sparks the person turned off never show a proposal.
            if (assistProjectId.current !== project.id) return
            const fresh = await assistStatus.refetch()
            if (runId !== assistRun.current || assistProjectId.current !== project.id) return
            if (fresh.data?.optedOut === true) return
            setAssistProposal(proposal)
        } catch (error) {
            if (runId !== assistRun.current) return
            if (assistProjectId.current === project.id)
                setAssistError(
                    error instanceof ComposerAssistError
                        ? error.message
                        : m.composer_assist_failed()
                )
        } finally {
            if (runId === assistRun.current) setAssistPending(false)
        }
    }

    // The words changed since the proposal was asked for, the project did, a target
    // locked or vanished, or the person opted out: the proposal no longer describes
    // the field, so accepting it would splice the suggestion into the wrong place.
    // Drop it and leave the person's text alone.
    function refuseStaleAssist() {
        assistRun.current++
        setAssistPending(false)
        setAssistProposal(null)
        setAssistError(m.composer_assist_failed())
        setBodySelection(null)
        lastAssist.current = null
    }

    function acceptAssist(text: string) {
        const last = lastAssist.current
        if (last === null || assistProposal === null || assistProposal.kind !== 'single') return
        if (last.projectId !== project.id) return refuseStaleAssist()
        if (composerAssistRevisionMoved(last.revisionKey, assistRevisionKey))
            return refuseStaleAssist()
        if (assistStatus.data?.optedOut === true) return refuseStaleAssist()
        if (last.field === 'title') {
            if (contentReadOnly || disabled || pending) return refuseStaleAssist()
        } else {
            if (readOnly || disabled || pending) return refuseStaleAssist()
            if (last.scopeId === postSharedScopeId) {
                if (sharedReadOnly) return refuseStaleAssist()
            } else {
                const target = publicationTargets.find(item => item.id === last.scopeId)
                if (target === undefined || target.locked === true) return refuseStaleAssist()
            }
        }
        const currentText = last.field === 'title' ? postTitle : scopeTextAt(last.scopeId)
        if (currentText === undefined || currentText !== last.text) return refuseStaleAssist()
        const range = composerAssistTargetText(last.text, last.selection)
        if (
            assistProposal.field !== last.field ||
            assistProposal.originalText !== range.originalText
        )
            return refuseStaleAssist()
        if (last.field === 'title')
            onPostTitleChange(composerAssistApplyProposal(currentText, range, text))
        else editScopeText(last.scopeId, composerAssistApplyProposal(currentText, range, text))
        setAssistProposal(null)
        setAssistError(null)
        setBodySelection(null)
        lastAssist.current = null
    }

    // One adapt version against its request snapshot. Accept-all rechecks every
    // version through here before editing any of them, so a stale accept-all
    // applies nothing at all instead of landing half its versions.
    function adaptVersionRefused(targetId: string): boolean {
        const last = lastAssist.current
        if (last === null || assistProposal === null || assistProposal.kind !== 'adapt') return true
        if (
            last.projectId !== project.id ||
            last.field !== 'body' ||
            hasComposerAssistSelection(last.selection) ||
            composerAssistRevisionMoved(last.revisionKey, assistRevisionKey)
        )
            return true
        if (assistStatus.data?.optedOut === true || readOnly || disabled || pending) return true
        const target = publicationTargets.find(item => item.id === targetId)
        return composerAssistTargetAcceptRefused({
            snapshotText: last.targets[targetId],
            currentText: scopeTextAt(targetId),
            writable: target !== undefined && target.locked !== true,
            originText: assistProposal.originalText,
        })
    }

    function acceptAssistVersion(targetId: string, text: string) {
        if (assistProposal === null || assistProposal.kind !== 'adapt') return
        if (adaptVersionRefused(targetId)) return refuseStaleAssist()
        editScopeText(targetId, text)
        if (assistProposal.versions.length === 1) {
            setAssistProposal(null)
            setAssistError(null)
            lastAssist.current = null
            return
        }
        setAssistProposal(current =>
            current !== null && current.kind === 'adapt'
                ? {
                      ...current,
                      versions: current.versions.filter(version => version.targetId !== targetId),
                  }
                : current
        )
    }

    function acceptAllAssistVersions() {
        if (assistProposal === null || assistProposal.kind !== 'adapt') return
        if (assistProposal.versions.some(version => adaptVersionRefused(version.targetId)))
            return refuseStaleAssist()
        for (const version of assistProposal.versions)
            editScopeText(version.targetId, version.proposedText)
        setAssistProposal(null)
        setAssistError(null)
        lastAssist.current = null
    }

    function retryAssist() {
        const last = lastAssist.current
        if (last !== null) void runAssist(last.request, last.field)
    }

    async function toggleAssistOptOut() {
        const next = !(assistStatus.data?.optedOut ?? false)
        try {
            await saveComposerAssistPreference(next)
        } catch (error) {
            // The preference did not change: keep the sparks and the proposal exactly
            // as they were, and say so where the person is looking.
            setAssistError(
                error instanceof ComposerAssistError ? error.message : m.composer_assist_failed()
            )
            return
        }
        // Saved: an in-flight answer is unwanted now, whatever it says.
        assistRun.current++
        setAssistPending(false)
        await assistStatus.refetch()
        if (next) {
            setAssistProposal(null)
            setAssistError(null)
            setBodySelection(null)
            lastAssist.current = null
        }
    }

    const assistUsageCount = Object.values(assistStatus.data?.usage ?? {}).reduce(
        (total, count) => total + count,
        0
    )

    const assistMenuProps = {
        pending: assistPending,
        optedOut: assistStatus.data?.optedOut === true,
        onToggleOptOut: () => void toggleAssistOptOut(),
        usageCount: assistUsageCount,
    }

    // The Composer ↔ Assistant bridge. Continuing hands the current draft to a fresh
    // project-scoped Assistant conversation as a prefilled (never sent) prompt; applying
    // lands assistant text through this composer's own editScopeText, with the replaced
    // text kept one Undo away. Both stay hidden unless the Assistant is enabled and this
    // editor can accept text.
    const continueAvailable = assistantWorkspace?.enabled === true && !contentReadOnly

    function continueInAssistant(proposalText?: string) {
        if (assistantWorkspace === null) return
        const channels = selectedChannels.map(channel => channel.name).join(', ')
        assistantWorkspace.openComposerHandoff(
            project.id,
            buildComposerAssistantHandoffPrompt({
                intro:
                    channels !== ''
                        ? m.composer_bridge_handoff_intro({ channels })
                        : m.composer_bridge_handoff_intro_no_channels(),
                ...(postTitle.trim() !== ''
                    ? {
                          titleLabel: m.composer_bridge_handoff_title_label(),
                          title: postTitle.trim(),
                      }
                    : {}),
                ...(activeText.trim() !== ''
                    ? {
                          draftLabel: m.composer_bridge_handoff_draft_label(),
                          body: activeText.trim(),
                      }
                    : {}),
                ...(proposalText !== undefined && proposalText.trim() !== ''
                    ? {
                          proposalLabel: m.composer_bridge_handoff_proposal_label(),
                          proposalText: proposalText.trim(),
                      }
                    : {}),
            })
        )
    }

    const [bridgeUndo, setBridgeUndo] = useState<{ scopeId: string; text: string } | null>(null)
    const bridgeBodyRef = useRef(activeText)
    bridgeBodyRef.current = activeText
    const bridgeApplyRef = useRef<(text: string) => void>(() => undefined)
    bridgeApplyRef.current = (text: string) => {
        const previous = bridgeBodyRef.current
        if (previous.trim() !== '')
            setBridgeUndo({ scopeId: resolvedActiveContentScopeId, text: previous })
        editScopeText(resolvedActiveContentScopeId, text)
    }
    const bridgeUnlocked = !contentReadOnly && !disabled && !pending && readView === null
    useEffect(() => {
        if (!bridgeUnlocked) return
        return registerComposerBridgeComposer({
            projectId: project.id,
            unlocked: true,
            getBody: () => bridgeBodyRef.current,
            applyBody: text => bridgeApplyRef.current(text),
        })
    }, [bridgeUnlocked, project.id])

    function undoBridgeApply() {
        if (bridgeUndo === null || readOnly || disabled || pending) return
        if (bridgeUndo.scopeId === postSharedScopeId) {
            if (sharedReadOnly) return
        } else {
            const target = publicationTargets.find(item => item.id === bridgeUndo.scopeId)
            if (target === undefined || target.locked === true) return
        }
        editScopeText(bridgeUndo.scopeId, bridgeUndo.text)
        setBridgeUndo(null)
    }

    // The channel title spark lives inside the caller's channel title editor, so the
    // composer hands it over instead of rendering it: the title it rewrites is the post
    // title this composition already maps onto that channel's headline. Locked and
    // read-only titles, like opted-out writing help, get no spark at all.
    const channelTitleAssist: ReactNode =
        assistAvailable && !contentReadOnly ? (
            <div data-testid="composer-assist-channel-title">
                <ComposerAssistMenu
                    {...assistMenuProps}
                    align="end"
                    onAction={request => void runAssist(request, 'title')}
                />
            </div>
        ) : null

    function requestTargetRemoval(targetId: string) {
        const target = publicationTargets.find(item => item.id === targetId)
        if (target === undefined || target.locked || readOnly) return
        if (onRemoveTarget) {
            onRemoveTarget(targetId)
            return
        }
        if (
            target.content !== '' ||
            customizedContentTargetIds.has(targetId) ||
            customizedTargetIds.has(targetId)
        ) {
            setPendingRemovalId(targetId)
            return
        }
        removeTarget(targetId)
    }

    const headlineLabel = textFields?.headline?.field.required
        ? m.builder_title_required()
        : m.builder_title_optional()
    return (
        <>
            <PublicationComposer
                // The editor, title and options draw their own surfaces; a frame around them
                // would push the title label against its edge.
                editorSurface={false}
                // A channel read view takes the preview's place in the editor column; the
                // frame keeps its two columns so switching scope never reflows the page
                // around it (PUB-18).
                className={
                    readView !== null
                        ? 'page-lg:grid-cols-[minmax(0,1.2fr)_minmax(17rem,0.8fr)]'
                        : undefined
                }
                channelNavigation={
                    channelNavigation ?? (
                        <PublicationChannelTabs
                            createChannel={createChannel}
                            activeTabId={resolvedActiveContentScopeId}
                            channels={activeChannels}
                            channelSets={channelSets}
                            defaultDeliveryMode={defaultDeliveryMode}
                            defaultScheduledAt={defaultScheduledAt}
                            disabled={pending}
                            readOnly={readOnly}
                            lockedTargetIds={lockedTargetIds}
                            onChange={onPublicationTargetsChange}
                            onActiveTabChange={selectContentScope}
                            onRemoveTarget={requestTargetRemoval}
                            projectId={project.id}
                            soleTargetId={soleTarget?.id}
                            targets={publicationTargets}
                            timeZone={project.timeZone}
                        />
                    )
                }
                editor={
                    // A channel being read keeps the measure of the post it shows.
                    <div className={cn('min-w-0', readView !== null && 'max-w-[40rem]')}>
                        {activeContentTarget && channelStatus ? (
                            <div className="mb-4">{channelStatus(activeContentTarget)}</div>
                        ) : null}
                        {readView}
                        {/* The editors stay mounted while reading so the work in them survives. */}
                        <div hidden={readView !== null} data-channel-editing>
                            {activeContentTarget && channelTitle
                                ? channelTitle(activeContentTarget, channelTitleAssist)
                                : null}
                            {activePreviewChannel && activeProfile?.pending ? (
                                <p role="status" className="mb-2 text-xs text-muted-foreground">
                                    {m.composer_constraints_loading()}
                                </p>
                            ) : activeProfile?.failed ? (
                                <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                                    <span role="status">
                                        {m.composer_constraints_unavailable()}
                                    </span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        disabled={activeProfile.fetching}
                                        onClick={activeProfile.refetch}>
                                        {m.common_retry()}
                                    </Button>
                                </div>
                            ) : null}

                            {(assistAvailable || continueAvailable) &&
                            !contentReadOnly &&
                            mediaToolbar === null ? (
                                <div className="mb-2 flex items-center gap-2">
                                    {assistAvailable ? (
                                        <span
                                            className="contents"
                                            data-testid="composer-assist-body">
                                            <ComposerAssistMenu
                                                {...assistMenuProps}
                                                adaptAvailable={composerAssistAdaptAvailable({
                                                    field: 'body',
                                                    selection: bodySelection ?? undefined,
                                                    channelCount: assistChannels.length,
                                                })}
                                                onAction={request =>
                                                    void runAssist(request, 'body')
                                                }
                                            />
                                            {bodySelection !== null ? (
                                                <span className="text-xs text-muted-foreground">
                                                    {m.composer_assist_selection()}
                                                </span>
                                            ) : null}
                                        </span>
                                    ) : null}
                                    <ContinueInAssistantButton
                                        visible={continueAvailable}
                                        onContinue={() => continueInAssistant()}
                                    />
                                </div>
                            ) : null}
                            <div
                                data-new-publication-editor="true"
                                className="overflow-hidden rounded-xl bg-surface-field shadow-surface focus-within:shadow-control">
                                {showHeadline && !(activeContentTarget && channelTitle) ? (
                                    <>
                                        <label className="sr-only" htmlFor="new-post-title">
                                            {headlineLabel}
                                        </label>
                                        <div className="relative">
                                            <Input
                                                id="new-post-title"
                                                className={cn(
                                                    'h-12 border-0 bg-transparent px-4 font-heading text-lg font-semibold shadow-none page-sm:text-lg md:text-lg placeholder:font-normal focus-visible:ring-0',
                                                    assistAvailable && !contentReadOnly && 'pe-12'
                                                )}
                                                disabled={contentReadOnly || disabled || pending}
                                                aria-invalid={headlineCount?.invalid || undefined}
                                                aria-describedby={
                                                    headlineCount
                                                        ? 'new-post-title-count'
                                                        : undefined
                                                }
                                                value={postTitle}
                                                onChange={event =>
                                                    onPostTitleChange(event.target.value)
                                                }
                                                placeholder={headlineLabel}
                                            />
                                            {assistAvailable && !contentReadOnly ? (
                                                <div
                                                    className="absolute top-1/2 end-2 -translate-y-1/2"
                                                    data-testid="composer-assist-title">
                                                    <ComposerAssistMenu
                                                        {...assistMenuProps}
                                                        align="end"
                                                        onAction={request =>
                                                            void runAssist(request, 'title')
                                                        }
                                                    />
                                                </div>
                                            ) : null}
                                        </div>
                                        {textFields?.headline &&
                                        textFields.headline.field.maxLength !== null &&
                                        headlineCount &&
                                        // Like the body: a long limit appears only when it is near.
                                        (headlineCount.invalid ||
                                            textFields.headline.field.maxLength <= 500 ||
                                            headlineCount.characters >=
                                                textFields.headline.field.maxLength * 0.8) ? (
                                            <p
                                                id="new-post-title-count"
                                                className={cn(
                                                    'px-4 text-xs',
                                                    headlineCount.invalid
                                                        ? 'text-destructive'
                                                        : 'text-muted-foreground'
                                                )}>
                                                {m.composer_character_count({
                                                    count: formatNumber(
                                                        headlineCount.characters,
                                                        locale
                                                    ),
                                                    limit: formatNumber(
                                                        textFields.headline.field.maxLength,
                                                        locale
                                                    ),
                                                })}
                                            </p>
                                        ) : null}
                                    </>
                                ) : null}
                                {channelTextMode &&
                                activeContentTarget !== undefined &&
                                !contentReadOnly ? (
                                    <div
                                        className="flex min-h-9 items-center justify-between gap-2 px-4 pt-2"
                                        data-channel-text-mode={
                                            activeContentTargetUsesSharedContent ? 'shared' : 'own'
                                        }>
                                        <span className="text-xs text-muted-foreground">
                                            {activeContentTargetUsesSharedContent
                                                ? m.composer_channel_shared_text()
                                                : m.composer_channel_own_text()}
                                        </span>
                                        {activeContentTargetUsesSharedContent ? null : (
                                            <IconButton
                                                type="button"
                                                variant="ghost"
                                                size="icon-xs"
                                                disabled={pending || contentReadOnly}
                                                label={m.publication_new_reset_channel_content({
                                                    channel: activePreviewChannel?.name ?? '',
                                                })}
                                                onClick={() =>
                                                    useSharedTargetContent(activeContentTarget.id)
                                                }>
                                                <RestartIcon aria-hidden="true" />
                                            </IconButton>
                                        )}
                                    </div>
                                ) : null}
                                <div>
                                    {configuredEditor ? (
                                        <Suspense
                                            fallback={
                                                <div className="min-h-56 p-4 text-muted-foreground">
                                                    {m.common_loading()}
                                                </div>
                                            }>
                                            {[
                                                {
                                                    id: publicationSharedTabId,
                                                    channelId: '',
                                                    content: postContent,
                                                    locked: sharedReadOnly,
                                                },
                                                ...publicationTargets,
                                            ]
                                                .filter(scope => renderedEditorScopes.has(scope.id))
                                                .map(scope => {
                                                    const channel = activeChannels.find(
                                                        item => item.id === scope.channelId
                                                    )
                                                    const profile =
                                                        scope.id === publicationSharedTabId
                                                            ? 'plain'
                                                            : getNativeEditorProfile(
                                                                  channel?.execution
                                                              )
                                                    const shared =
                                                        scope.id === publicationSharedTabId ||
                                                        !customizedContentTargetIds.has(scope.id)
                                                    const visible =
                                                        scope.id === resolvedActiveContentScopeId
                                                    return (
                                                        <div
                                                            key={`${project.id}:${scope.id}:${profile}`}
                                                            hidden={!visible}
                                                            data-editor-scope={scope.id}>
                                                            {scope.locked ? (
                                                                <div className="rounded-xl border border-border/80 bg-surface-raised/60 px-5 py-4 shadow-xs">
                                                                    <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-foreground">
                                                                        {scope.content}
                                                                    </p>
                                                                </div>
                                                            ) : (
                                                                <ConfiguredPublicationEditor
                                                                    onToolbarMount={
                                                                        visible
                                                                            ? setMediaToolbar
                                                                            : undefined
                                                                    }
                                                                    signatures={signatures}
                                                                    customEmojiSets={
                                                                        customEmojiSets
                                                                    }
                                                                    mentionTarget={mentionTarget}
                                                                    id={
                                                                        visible
                                                                            ? 'new-post-content'
                                                                            : undefined
                                                                    }
                                                                    profile={profile}
                                                                    value={
                                                                        shared
                                                                            ? postContent
                                                                            : scope.content
                                                                    }
                                                                    label={
                                                                        scope.id ===
                                                                        publicationSharedTabId
                                                                            ? m.publication_new_source_content()
                                                                            : m.publication_new_channel_copy()
                                                                    }
                                                                    disabled={
                                                                        pending ||
                                                                        disabled ||
                                                                        readOnly
                                                                    }
                                                                    describedBy={
                                                                        visible &&
                                                                        (usesWeightedTextRules ||
                                                                            bodyCount !== null ||
                                                                            sharedBodyCounter !==
                                                                                null)
                                                                            ? 'new-post-content-weighted-count'
                                                                            : undefined
                                                                    }
                                                                    invalid={
                                                                        visible && activeTextInvalid
                                                                    }
                                                                    onValueChange={text => {
                                                                        setBodySelection(null)
                                                                        editScopeText(
                                                                            scope.id,
                                                                            text
                                                                        )
                                                                    }}
                                                                    onSelectionChange={
                                                                        visible
                                                                            ? setBodySelection
                                                                            : undefined
                                                                    }
                                                                />
                                                            )}
                                                        </div>
                                                    )
                                                })}
                                        </Suspense>
                                    ) : (
                                        <PublicationTextEditor
                                            appearance="composer"
                                            onToolbarMount={setMediaToolbar}
                                            id="new-post-content"
                                            signatures={signatures}
                                            customEmojiSets={customEmojiSets}
                                            mentionTarget={mentionTarget}
                                            defaultSignature={defaultSignature}
                                            aria-label={
                                                activeContentTarget === undefined
                                                    ? m.publication_new_source_content()
                                                    : m.publication_new_channel_copy()
                                            }
                                            aria-describedby={
                                                usesWeightedTextRules ||
                                                bodyCount !== null ||
                                                sharedBodyCounter !== null
                                                    ? 'new-post-content-weighted-count'
                                                    : undefined
                                            }
                                            aria-invalid={activeTextInvalid || undefined}
                                            value={activeText}
                                            disabled={pending || disabled || contentReadOnly}
                                            onValueChange={text => {
                                                setBodySelection(null)
                                                editActiveText(text)
                                            }}
                                            onSelectionChange={setBodySelection}
                                            placeholder={m.publication_new_source_placeholder()}
                                            rows={9}
                                        />
                                    )}
                                    {activeTextValidation !== null && TextCount ? (
                                        <div className="px-4 pb-3">
                                            <TextCount
                                                id="new-post-content-weighted-count"
                                                invalid={activeTextInvalid}
                                                result={activeTextValidation}
                                            />
                                        </div>
                                    ) : bodyCount && textFields?.body ? (
                                        <PublicationTextCount
                                            id="new-post-content-weighted-count"
                                            result={bodyCount}
                                            constraint={textFields.body}
                                        />
                                    ) : sharedBodyCounter !== null ? (
                                        <PublicationTextCount
                                            id="new-post-content-weighted-count"
                                            result={sharedBodyCounter.result}
                                            constraint={sharedBodyCounter.constraint}
                                            channelName={sharedBodyCounter.channelName}
                                        />
                                    ) : null}
                                </div>

                                {assistAvailable && !contentReadOnly && mediaToolbar !== null ? (
                                    <ComposerAssistMenu
                                        {...assistMenuProps}
                                        adaptAvailable={composerAssistAdaptAvailable({
                                            field: 'body',
                                            selection: bodySelection ?? undefined,
                                            channelCount: assistChannels.length,
                                        })}
                                        triggerContainer={mediaToolbar}
                                        triggerTestId="composer-assist-body"
                                        showSelectionHint={bodySelection !== null}
                                        onAction={request => void runAssist(request, 'body')}
                                    />
                                ) : null}
                                <MediaAttachmentPicker
                                    variant="publication-new-inline"
                                    triggerContainer={mediaToolbar}
                                    projectId={project.id}
                                    generateAltTextContext={activeText}
                                    value={sourceMedia}
                                    onChange={onSourceMediaChange}
                                    onAssetsChange={setAvailableMedia}
                                    onPreparationChange={onMediaPreparationChange}
                                    onError={onError}
                                    disabled={mediaDisabled || contentReadOnly}
                                    readOnly={mediaReadOnly || contentReadOnly}
                                />
                                <Suspense fallback={null}>
                                    <PublicationGifPicker
                                        disabled={mediaDisabled || contentReadOnly}
                                        enabled={gifPickerEnabled}
                                        triggerContainer={mediaToolbar}
                                        onInsert={gif =>
                                            onSourceGifChange({
                                                provider: gif.provider,
                                                id: gif.id,
                                                url: gif.url,
                                                title: gif.title,
                                                previewUrl: gif.previewUrl,
                                                ...(gif.width === undefined
                                                    ? {}
                                                    : { width: gif.width }),
                                                ...(gif.height === undefined
                                                    ? {}
                                                    : { height: gif.height }),
                                            })
                                        }
                                    />
                                    {sourceGif == null ? null : (
                                        <div className="mt-2 flex items-start gap-2">
                                            <GifAttachmentTile
                                                gif={sourceGif}
                                                readOnly={mediaReadOnly || contentReadOnly}
                                                onRemove={() => onSourceGifChange(null)}
                                            />
                                        </div>
                                    )}
                                </Suspense>
                                {(activeContentTarget ?? soleTarget) && channelContinuation
                                    ? channelContinuation((activeContentTarget ?? soleTarget)!)
                                    : null}
                                {!activeContentTarget ? sharedContinuation : null}
                            </div>
                        </div>

                        {assistPending ? <ComposerAssistWorking /> : null}
                        {assistProposal !== null ? (
                            <ComposerAssistProposalCard
                                proposal={assistProposal}
                                pending={assistPending}
                                error={assistError}
                                onAccept={text => acceptAssist(text)}
                                onAcceptVersion={(targetId, text) =>
                                    acceptAssistVersion(targetId, text)
                                }
                                onAcceptAll={() => acceptAllAssistVersions()}
                                onRetry={() => retryAssist()}
                                onDismiss={() => {
                                    assistRun.current++
                                    setAssistPending(false)
                                    setAssistProposal(null)
                                    setAssistError(null)
                                    setBodySelection(null)
                                    lastAssist.current = null
                                }}
                                onContinueInAssistant={
                                    continueAvailable
                                        ? () =>
                                              continueInAssistant(
                                                  assistProposal.kind === 'single'
                                                      ? assistProposal.proposedText
                                                      : assistProposal.versions
                                                            .map(
                                                                version =>
                                                                    `${version.channelName}: ${version.proposedText}`
                                                            )
                                                            .join('\n\n')
                                              )
                                        : undefined
                                }
                            />
                        ) : assistError !== null ? (
                            <p role="alert" className="mt-2 text-xs text-destructive">
                                {assistError}
                            </p>
                        ) : null}
                        {bridgeUndo !== null ? (
                            <div
                                role="status"
                                className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-surface-field p-3 shadow-surface">
                                <p className="text-sm">{m.composer_bridge_replaced_message()}</p>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={readOnly || disabled || pending}
                                    onClick={undoBridgeApply}>
                                    {m.common_undo()}
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setBridgeUndo(null)}>
                                    {m.composer_assist_dismiss()}
                                </Button>
                            </div>
                        ) : null}

                        {postPanel}
                        {activeContentTarget && channelPanel
                            ? channelPanel(activeContentTarget)
                            : null}
                        {!activeContentTarget ? sharedPanel : null}
                        <div className="mt-5">
                            {tags !== undefined ? (
                                tags
                            ) : (
                                <PublicationTagPicker
                                    ariaLabel={m.taxonomy_select_tags()}
                                    archivedLabel={m.common_archived()}
                                    disabled={pending || contentReadOnly}
                                    emptyLabel={m.taxonomy_no_tags()}
                                    label={m.taxonomy_internal_tags()}
                                    manageTagsProjectId={project.id}
                                    onChange={onPublicationTagIdsChange}
                                    onCreateTag={onCreateProjectTag}
                                    selectedTagIds={publicationTagIds}
                                    selectedLabel={count =>
                                        m.taxonomy_selected_tags({
                                            count: formatMessageNumber(count),
                                        })
                                    }
                                    showSelectedTags
                                    tags={pickerTags}
                                />
                            )}
                        </div>
                    </div>
                }
                footer={footer}
                preview={
                    readView !== null ? undefined : preview !== undefined ? (
                        preview
                    ) : activePreviewChannel !== undefined ? (
                        <PublicationDraftPreview
                            channel={activePreviewChannel}
                            execution={activePreviewChannel.execution}
                            profile={activeProfile?.profile}
                            media={previewMedia}
                            threadMedia={previewThreadMedia}
                            mediaSelections={sourceMedia}
                            postContent={postContent}
                            postTitle={postTitle}
                            targetContent={
                                activeContentTargetUsesSharedContent
                                    ? undefined
                                    : activePreviewTarget?.content
                            }
                        />
                    ) : undefined
                }
                settings={
                    settings !== undefined ? (
                        settings
                    ) : selectedPublicationCount > 0 ? (
                        <Disclosure
                            data-publication-schedule-disclosure="true"
                            className="group min-w-0 rounded-md bg-surface-inset/35 px-3 shadow-surface"
                            open={scheduleDetailsOpen}
                            onToggle={event => setScheduleDetailsOpen(event.currentTarget.open)}
                            summary={
                                <>
                                    <CalendarMinimalisticIcon
                                        aria-hidden="true"
                                        className="size-4 shrink-0 text-muted-foreground"
                                    />
                                    {scheduleDetailsOpen ? null : (
                                        <span className="sr-only">
                                            {m.publication_new_schedule_settings()}
                                        </span>
                                    )}
                                    <span className="min-w-0 flex-1 truncate font-medium">
                                        {/* Open, the fields below carry the time: the summary names
                                            the section instead of repeating the same date in a
                                            second format (audit P7). */}
                                        {scheduleDetailsOpen
                                            ? m.publication_new_schedule_settings()
                                            : defaultScheduleLabel}
                                    </span>
                                    <span className="shrink-0 text-xs text-muted-foreground page-sm:text-sm">
                                        {deliverySummaryLabel}
                                    </span>
                                </>
                            }
                            summaryClassName="flex min-h-14 cursor-pointer list-none items-center gap-3 py-3 text-sm marker:hidden [&::-webkit-details-marker]:hidden">
                            <div className="pb-4 pt-1">
                                <PublicationChannelSettings
                                    activeTargetId={soleTarget?.id ?? activePublicationTabId}
                                    soleChannel={soleTarget !== undefined}
                                    channels={activeChannels}
                                    connections={connections}
                                    customizedTargetIds={customizedTargetIds}
                                    defaultDeliveryMode={defaultDeliveryMode}
                                    defaultPublishesByHand={publishesByHand}
                                    defaultScheduledAt={defaultScheduledAt}
                                    disabled={pending || contentReadOnly}
                                    onDefaultDeliveryModeChange={handleDefaultDeliveryModeChange}
                                    onDefaultScheduledAtChange={handleDefaultScheduledAtChange}
                                    onChange={onPublicationTargetsChange}
                                    onTargetCustomizationChange={handleTargetCustomizationChange}
                                    projectId={project.id}
                                    targets={publicationTargets}
                                    timeZone={project.timeZone}
                                />
                            </div>
                        </Disclosure>
                    ) : undefined
                }
            />
            <Dialog
                open={pendingRemovalId !== null}
                onOpenChange={open => {
                    if (!open) setPendingRemovalId(null)
                }}>
                <DialogContent>
                    <DialogTitle>{m.publication_remove_customized_title()}</DialogTitle>
                    <DialogDescription>
                        {m.publication_remove_customized_description()}
                    </DialogDescription>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setPendingRemovalId(null)}>
                            {m.publication_remove_customized_cancel()}
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={() => {
                                if (pendingRemovalId !== null) removeTarget(pendingRemovalId)
                                setPendingRemovalId(null)
                            }}>
                            {m.publication_remove_customized_confirm()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
