import type { Channel } from '@postdot/client'
import {
    adaptSourceContentToProfile,
    buildComposerAssistantHandoffPrompt,
    collectTargetEditorFields,
    countGraphemes,
    createSubmissionNames,
    isChannelOptionField,
    MAX_THREAD_MESSAGES,
    validateTargetFields,
    type GifReference,
    type TargetEditorField,
    type TargetFieldIssue,
    type TextMeasure,
} from '@postdot/core'
import * as Haptics from 'expo-haptics'
import * as Linking from 'expo-linking'
import { useRouter } from 'expo-router'
import { usePreventRemove } from 'expo-router/react-navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import {
    AppState,
    BackHandler,
    Keyboard,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native'
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { BestTimeLine } from '../components/best-time-line'
import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { ChannelTabs } from '../components/ChannelTabs'
import {
    ChannelFields,
    UPLOAD_CONSENT_PATH,
    uploadConsentToken,
} from '../components/compose/ChannelFields'
import { ComposeMediaStrip } from '../components/compose/ComposeMediaStrip'
import { namedFieldErrorText } from '../components/compose/field-labels'
import { GifSheet, GifTile } from '../components/compose/GifSheet'
import {
    MissingFieldsNotice,
    type ComposeFieldJump,
} from '../components/compose/MissingFieldsNotice'
import { ChannelPlanRows, FreeSlotButton, useFreeSlot } from '../components/compose/ScheduleChoices'
import { ServerEmojiSheet } from '../components/compose/ServerEmojiSheet'
import { TextAction } from '../components/compose/TextAction'
import { ThreadMessages } from '../components/compose/ThreadMessages'
import { useSharedDraft } from '../components/compose/use-shared-draft'
import { useServerEmojis, WordSuggestions } from '../components/compose/WordSuggestions'
import { useWritingHelp, WritingHelpSheet } from '../components/compose/WritingHelpSheet'
import { SolarIcon } from '../components/Icon'
import type { PreviewPicture } from '../components/PostPreview'
import { assetPicture } from '../components/preview-pictures'
import { PreviewSheet } from '../components/PreviewSheet'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { ButtonGroup, IconButtonFace } from '../components/primitives/ButtonGroup'
import { Menu } from '../components/primitives/Menu'
import type { MenuItem } from '../components/primitives/menu-types'
import { showToast } from '../components/Toast'
import {
    CadenceConfirm,
    Segmented,
    DateTimePickerFields,
    ErrorBanner,
    LoadingRow,
    Screen,
} from '../components/ui'
import {
    channelImageUrl,
    createPost,
    createProjectTag,
    deletePost,
    fetchUploadPolicy,
    getChannelProfile,
    getProjectMembership,
    getProjectPostPolicy,
    getSourcePost,
    isAuthenticationError,
    isCadenceConflict,
    isTimeoutError,
    listChannelSets,
    listChannelHealth,
    listChannels,
    listMediaPage,
    listProjects,
    listSignatures,
    listProjectTags,
    MobileApiError,
    replacePublicationTags,
    restorePublications,
    gifsOffered,
    savePostComposition,
    uploadPickedMedia,
    type CadenceConflictError,
    type CreateIntent,
    type CreateMobilePostMediaRef,
    type PickedMediaFile,
} from '../lib/api'
import { askBefore } from '../lib/ask'
import { askName } from '../lib/ask'
import { forgetComposer, handToAssistant } from '../lib/assistant-handoff'
import {
    channelTimes,
    plansFromPublications,
    planSummary,
    sameMinute,
    withPlan,
    type ChannelPlans,
} from '../lib/channel-plans'
import { channelIdsForSet } from '../lib/channel-sets'
import {
    mediaShown,
    noChannelMedia,
    readChannelMedia,
    replaceChannelMediaKey,
    unusedMedia,
    withOwnMedia,
    withoutOwnMedia,
    withSharedMedia,
    type ChannelMedia,
} from '../lib/compose-channel-media'
import {
    composeSnapshot,
    createComposeDraftStore,
    draftChannels,
    credentialFingerprint,
    hasUnsavedComposeChanges,
    isEmptyComposeDraft,
    type ComposeDraft,
    type ComposeDraftScope,
    type ComposeSnapshot,
} from '../lib/compose-draft'
import {
    buildCompositionPayload,
    draftFromPost,
    isCompositionConflict,
    isEditablePublicationState,
    type PostEditPublication,
    type SourceMediaRef,
    type SourcePostLike,
} from '../lib/compose-edit'
import {
    characterCounterState,
    composePrimaryAction,
    composeTextEditable,
    formatCharacterCounter,
    formatScheduleSummary,
    resolvePreselectChannelIds,
    seedScheduleFromDay,
} from '../lib/compose-helpers'
import {
    composeMediaAltState,
    libraryMediaKey,
    moveComposeMediaKey,
    onlyMediaId,
    orderedComposeMedia,
    pickedMediaKey,
    replaceComposeMediaKey,
    type ComposeMediaItem,
} from '../lib/compose-media'
import {
    channelIsOver,
    channelMessages,
    channelRules,
    roomLeft,
    newChannelContent,
    readVersion,
    splitIntoThread,
    versionOf,
    versionsFor,
    withVersion,
    withVersionField,
    writeVersion,
    type ChannelVersion,
    type ChannelVersions,
} from '../lib/compose-versions'
import {
    civilFromTimestamp,
    scheduleErrorKey,
    formatScheduledDateTime,
    type CivilDateTime,
} from '../lib/dates'
import { automaticChannels, type Delivery } from '../lib/delivery'
import { editImage } from '../lib/image-editing'
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { formatList } from '../lib/list-format'
import { appendPickedMedia, mediaPermissionDeniedKey } from '../lib/media-attachments'
import {
    type GoogleDriveImportState,
    type LibraryAttachment,
    appendLibraryAttachments,
    canImportFromGoogleDrive,
    followGoogleDriveMediaImport,
    formatFileSize,
    googleDriveProblemText,
    startGoogleDriveMediaImport,
    uploadRefusal,
} from '../lib/media-library'
import { chooseFromPhone, takeWithCamera, type PhoneMedia } from '../lib/phone-media'
import {
    cancelPost,
    duplicatePost,
    postDeletionDetail,
    stopsWithPost,
    undoPostDeletion,
} from '../lib/post-actions-api'
import {
    addDestinations,
    editPublication,
    scheduleDrafts,
    type DraftToSchedule,
} from '../lib/post-destinations'
import { editorKind, profileRemoteTraits } from '../lib/provider-capabilities'
import { composePostActions } from '../lib/publication-actions'
import { invalidateProjectQueries, isQueryCanceled, queryKeys } from '../lib/query-cache'
import { takeSeed } from '../lib/share'
import { insertSignatureAtSelection } from '../lib/signatures'
import { useApp } from '../lib/state'
import { draftStorage, tokenStorage } from '../lib/storage'
import { changeSharedPublicationTags, sharedPublicationTags } from '../lib/tags'
import { contentTextStyle } from '../lib/text-direction'
import {
    applyFormat,
    applyLink,
    formatLabels,
    formatsOf,
    linkAddress,
    type FormattedText,
} from '../lib/text-format'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { completeWord, insertEmoji, wordQueryAt } from '../lib/word-suggestions'
import { askForAltText, withWording } from '../lib/writing-help'
import { MediaLibraryPickerSheet } from './MediaScreen'

type ScheduleMode = 'now' | 'later'

interface PendingCadence {
    readonly conflict: CadenceConflictError
    /** Goes on from where the cadence objected, with the person's agreement. */
    readonly retry: (confirmation: string) => Promise<unknown>
}

interface ComposeCatalog {
    readonly channels: readonly Channel[]
    readonly profiles: ReadonlyMap<string, unknown>
    /** The channels Postdot publishes on by itself. */
    readonly automatic: ReadonlySet<string>
    /** Channels whose connection needs a person before a post would fail. */
    readonly needsAttention: ReadonlySet<string>
}

const noProfiles: ReadonlyMap<string, unknown> = new Map()
/** The text every channel follows until it has its own. */
const EVERY_CHANNEL = 'all'
const noAttention: ReadonlySet<string> = new Set()

function nativeHaptic(run: () => Promise<void>) {
    if (process.env.EXPO_OS !== 'web') {
        void run().catch(() => undefined)
    }
}

const LAST_CHANNELS_KEY = 'postdot.compose.lastChannelIds'

/** The single debounced draft writer for every composer opening. */
const draftStore = createComposeDraftStore(draftStorage)

export function ComposeScreen({
    onCreated,
    onClose,
    initialDate = null,
    initialChannelId = null,
    initialPostId = null,
    startWithCamera = false,
    shared = null,
}: {
    readonly onCreated: () => void
    readonly onClose: () => void
    /** `YYYY-MM-DD` sent by Calendar: the day the composer opens on. */
    readonly initialDate?: string | null
    /** The channel the composer was opened from, when the caller has one. */
    readonly initialChannelId?: string | null
    /** When set, the composer edits this existing post instead of creating a new one. */
    readonly initialPostId?: string | null
    /** Opens the camera first: the post starts from what it takes. */
    readonly startWithCamera?: boolean
    /** Changes each time another app shares something, which then waits to be taken. */
    readonly shared?: string | null
}) {
    const editing = initialPostId !== null
    const router = useRouter()
    const { say, t, locale, client, projectId, theme, connection, projectTimeZone, expireSession } =
        useApp()
    const insets = useSafeAreaInsets()
    const keyboardOpen = useKeyboardState(state => state.isVisible)
    const isWeb = Platform.OS === 'web'
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [title, setTitle] = useState('')
    const [showTitle, setShowTitle] = useState(false)
    // The post's text, and what some channels say instead or after it.
    const [sharedText, setSharedText] = useState('')
    const [versions, setVersions] = useState<ChannelVersions>({})
    const [scope, setScope] = useState<string>(EVERY_CHANNEL)
    // Calendar sends a day; the composer opens on it instead of tomorrow.
    // Seeded once, so a later project switch never rewrites a chosen time.
    const [initialSchedule] = useState(() => {
        const seeded =
            initialDate === null
                ? null
                : seedScheduleFromDay(initialDate, Date.now(), projectTimeZone)
        return {
            mode: (seeded === null ? 'now' : 'later') as ScheduleMode,
            civil: seeded ?? civilFromTimestamp(Date.now() + 24 * 3_600_000, projectTimeZone),
        }
    })
    const [mode, setMode] = useState<ScheduleMode>(initialSchedule.mode)
    const [civil, setCivil] = useState<CivilDateTime>(initialSchedule.civil)
    const [scheduleOpen, setScheduleOpen] = useState(false)
    const [draftCivil, setDraftCivil] = useState(civil)
    // The channels that leave at another time, or are published another way.
    const [plans, setPlans] = useState<ChannelPlans>({})
    const [draftPlans, setDraftPlans] = useState<ChannelPlans>({})
    // An existing draft is scheduled only by whoever chose its time here.
    const [timeChosen, setTimeChosen] = useState(false)
    const [media, setMedia] = useState<readonly PickedMediaFile[]>([])
    const [libraryMedia, setLibraryMedia] = useState<readonly LibraryAttachment[]>([])
    const [mediaOrder, setMediaOrder] = useState<readonly string[]>([])
    const [gif, setGif] = useState<GifReference | null>(null)
    const [gifsOpen, setGifsOpen] = useState(false)
    /** While a post is edited, the channels that show other media than it does. */
    const [channelMedia, setChannelMedia] = useState<ChannelMedia>(noChannelMedia)
    const [activeMediaKey, setActiveMediaKey] = useState<string | null>(null)
    const [generatingAltKey, setGeneratingAltKey] = useState<string | null>(null)
    const [generateAltErrorKey, setGenerateAltErrorKey] = useState<string | null>(null)
    const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null)
    const mediaSectionYRef = useRef(0)
    const fieldsSectionYRef = useRef(0)
    const fieldOffsetsRef = useRef(new Map<string, number>())
    const [libraryOpen, setLibraryOpen] = useState(false)
    /** The formatting tools are in the place of the others. */
    const [formatOpen, setFormatOpen] = useState(false)
    const [previewOpen, setPreviewOpen] = useState(false)
    const [helpOpen, setHelpOpen] = useState(false)
    const helpOffered = useWritingHelp()
    const gifsAvailable =
        useCachedQuery(queryKeys.gifsOffered(), async () =>
            client === null ? false : gifsOffered(client)
        ).data === true
    const driveAvailable =
        useCachedQuery(
            client === null || projectId === null
                ? null
                : `${queryKeys.media(projectId)}:imports-from-drive`,
            async () => canImportFromGoogleDrive(client!, projectId!)
        ).data === true
    const [importingDrive, setImportingDrive] = useState(false)
    const [driveState, setDriveState] = useState<GoogleDriveImportState | null>(null)
    const driveAliveRef = useRef(true)
    const driveAttachedRef = useRef<Set<string>>(new Set())
    useEffect(() => {
        driveAliveRef.current = true
        return () => {
            driveAliveRef.current = false
        }
    }, [])
    const [uploadStatus, setUploadStatus] = useState<{
        readonly current: number
        readonly total: number
    } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [permissionSettingsNeeded, setPermissionSettingsNeeded] = useState(false)
    const [busy, setBusy] = useState(false)
    // Ref mirror of `busy` for the submit handler itself: state updates are
    // async, so a second tap in the same tick could otherwise start a
    // second upload run before the first setBusy lands.
    const submitting = useRef(false)
    // A connected channel publishes by itself unless the person prefers to do it.
    const [byHand, setByHand] = useState(false)
    const [cadence, setCadence] = useState<PendingCadence | null>(null)
    // Edit mode: the loaded server post and its editable publications.
    // The composer never autosaves or restores here, so an edit cannot
    // clobber the separate new-post draft.
    const [editData, setEditData] = useState<{
        readonly post: SourcePostLike
        readonly publications: readonly PostEditPublication[]
        /** All publications of the post, for post-level menu permissions and actions. */
        readonly allPublications: readonly {
            readonly id: string
            readonly state:
                | 'draft'
                | 'planned'
                | 'scheduled'
                | 'ready'
                | 'publishing'
                | 'published'
                | 'failed'
                | 'ambiguous'
                | 'cancelled'
            readonly channelId: string
        }[]
        /** Channels the post already went out on, or tried to: not written again here. */
        readonly goneOut: ReadonlySet<string>
        readonly sharedTagIds: readonly string[]
        readonly tagIdsByPublication: ReadonlyMap<string, readonly string[]>
    } | null>(null)
    const [editLoaded, setEditLoaded] = useState(!editing)
    const [editFailed, setEditFailed] = useState(false)
    const [editConflict, setEditConflict] = useState(false)
    const [editAttempt, setEditAttempt] = useState(0)
    // Draft autosave and the discard guard. `initialSnapshotRef` is the state
    // the composer opened (or restored) on; exits compare against it.
    const [restored, setRestored] = useState(false)
    const [draftLoaded, setDraftLoaded] = useState(false)
    const initialSnapshotRef = useRef<ComposeSnapshot>(
        composeSnapshot({
            title: '',
            text: '',
            media: [],
            channelIds: [],
            mode: initialSchedule.mode,
            civil: initialSchedule.civil,
        })
    )
    const [pendingChannels, setPendingChannels] = useState<readonly string[] | null>(null)
    const preselectSeedRef = useRef<readonly string[]>([])
    // The screen leaves once the guard below has let go: a guard still held
    // would stop the very action that leaves.
    const [leaving, setLeaving] = useState<'discarded' | 'created' | null>(null)
    const keyboardVisibleRef = useRef(false)

    // One draft per account and project. The credential itself never enters
    // the key: an email label names the account, and the fingerprint covers
    // the generic API-key label.
    const draftScope: ComposeDraftScope | null = useMemo(() => {
        if (connection === null || projectId === null) return null
        const secret =
            connection.credentials.kind === 'cookie'
                ? connection.credentials.cookie
                : connection.credentials.token
        return {
            serverUrl: connection.serverUrl,
            accountLabel: connection.userLabel,
            credentialFingerprint: credentialFingerprint(secret),
            projectId,
        }
    }, [connection, projectId])

    const loadCatalog = useCallback(
        async (signal: AbortSignal): Promise<ComposeCatalog> => {
            if (client === null || projectId === null) {
                return {
                    channels: [],
                    profiles: noProfiles,
                    automatic: noAttention,
                    needsAttention: noAttention,
                }
            }
            const loaded = await listChannels(client, projectId, signal)
            const active = loaded.filter(channel => channel.state === 'active')
            // One profile read per channel, all sharing the screen's signal: a
            // tab switch cancels the whole set instead of letting it finish.
            const profiles = await Promise.all(
                active.map(async channel => {
                    try {
                        const profile = await getChannelProfile(
                            client,
                            projectId,
                            channel.id,
                            signal
                        )
                        return [channel.id, profile] as const
                    } catch (caught) {
                        if (isQueryCanceled(caught)) throw caught
                        return [channel.id, null] as const
                    }
                })
            )
            // A channel whose grant is about to lapse says so here, before the post goes out.
            const attention = await (async () => {
                try {
                    const projects = await listProjects(client)
                    const workspaceId =
                        projects.find(project => project.id === projectId)?.workspaceId ?? null
                    if (workspaceId === null) return noAttention
                    const health = await listChannelHealth(client, workspaceId, signal)
                    return new Set(
                        health.filter(entry => entry.needsAttention).map(entry => entry.channelId)
                    )
                } catch (caught) {
                    if (isQueryCanceled(caught)) throw caught
                    return noAttention
                }
            })()
            return {
                channels: active,
                profiles: new Map(profiles),
                automatic: automaticChannels(active),
                needsAttention: attention,
            }
        },
        [client, projectId]
    )
    const catalog = useCachedQuery(
        projectId === null ? null : queryKeys.composeCatalog(projectId),
        loadCatalog
    )
    const channels = catalog.data?.channels ?? null
    const catalogProfiles = catalog.data?.profiles ?? noProfiles
    const profiles = useMemo(() => {
        if (editData === null) return catalogProfiles
        const merged = new Map(catalogProfiles)
        for (const publication of editData.publications) {
            if (publication.profile != null) merged.set(publication.channelId, publication.profile)
        }
        return merged
    }, [catalogProfiles, editData])
    const rules = useMemo(
        () => new Map([...profiles].map(([id, profile]) => [id, channelRules(profile)])),
        [profiles]
    )
    const needsAttention = catalog.data?.needsAttention ?? noAttention
    const automatic = catalog.data?.automatic ?? noAttention
    const deliveryOf = (id: string): Delivery =>
        automatic.has(id) ? (plans[id]?.delivery ?? (byHand ? 'manual' : 'automatic')) : 'manual'
    const loadTagsCatalog = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listProjectTags(client, projectId, signal)
        },
        [client, projectId]
    )
    const tagCatalog = useCachedQuery(
        projectId === null ? null : queryKeys.projectTags(projectId),
        loadTagsCatalog
    )
    const loadChannelSets = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannelSets(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelSets = useCachedQuery(
        editing || projectId === null ? null : queryKeys.projectChannelSets(projectId),
        loadChannelSets
    )
    const loadSignatures = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listSignatures(client, projectId, signal)
        },
        [client, projectId]
    )
    const signatures = useCachedQuery(
        projectId === null ? null : queryKeys.projectSignatures(projectId),
        loadSignatures
    )
    const projectSignatures = signatures.data ?? []
    const defaultSignatureText = projectSignatures.find(item => item.isDefault)?.text
    const [signaturesOpen, setSignaturesOpen] = useState(false)
    const [moreOpen, setMoreOpen] = useState(false)
    const [replyCaret, setReplyCaret] = useState<{
        readonly index: number
        readonly start: number
        readonly end: number
        readonly placed: boolean
    } | null>(null)
    const [emojisOpen, setEmojisOpen] = useState(false)
    const [bodySelection, setBodySelection] = useState<
        { readonly start: number; readonly end: number } | undefined
    >(undefined)
    const signaturePrefillDoneRef = useRef(false)
    // A new post starts with the default signature, like the Studio composer;
    // picking another signature then replaces the untouched prefill.
    useEffect(() => {
        if (editing || !draftLoaded || signaturePrefillDoneRef.current) return
        if (signatures.data === undefined) return
        signaturePrefillDoneRef.current = true
        const fallback = signatures.data.find(item => item.isDefault)
        if (fallback !== undefined && sharedText.length === 0) {
            setSharedText(fallback.text)
            setBodySelection({ start: fallback.text.length, end: fallback.text.length })
        }
    }, [editing, draftLoaded, signatures.data, sharedText])
    const projectTags = tagCatalog.data ?? []
    const [selectedTagIds, setSelectedTagIds] = useState<readonly string[]>([])
    const [tagDraftName, setTagDraftName] = useState('')
    const [creatingTag, setCreatingTag] = useState(false)
    const createdPublicationIdsRef = useRef<readonly string[] | null>(null)
    const submissions = useRef(createSubmissionNames(() => replyRequestId(replyRandomByte)))
    // Pictures already on the server, by the file they came from: a retry after the fourth of
    // five failed sends two, not five.
    const uploadedAssetIds = useRef(new Map<string, string>())
    // The shared draft sends pictures while the person writes: publishing joins that sending.
    const sending = useRef(new Map<string, Promise<string>>())
    async function sendPicked(file: PickedMediaFile): Promise<string> {
        const known = uploadedAssetIds.current.get(file.uri)
        if (known !== undefined) return known
        const underWay = sending.current.get(file.uri)
        if (underWay !== undefined) return underWay
        if (client === null || projectId === null || connection === null)
            throw new Error('No server to send the picture to')
        const work = uploadPickedMedia(
            connection.serverUrl,
            client,
            connection.credentials,
            projectId,
            file
        )
            .then(assetId => {
                uploadedAssetIds.current.set(file.uri, assetId)
                return assetId
            })
            .finally(() => sending.current.delete(file.uri))
        sending.current.set(file.uri, work)
        return work
    }
    const loadError =
        catalog.error === null
            ? null
            : isTimeoutError(catalog.error)
              ? t('request_timeout')
              : t('compose_load_failed')

    // Restore the autosaved draft for this account and project, once per
    // scope. The restored channels wait for the catalog so the
    // preselect below can limit them to channels that still exist; the
    // snapshot starts at the restored state, so reopening and closing
    // without edits never asks about discarding.
    useEffect(() => {
        // Editing opens the server post, never the new-post draft.
        if (editing) {
            setDraftLoaded(true)
            return
        }
        if (draftScope === null) {
            setDraftLoaded(true)
            return
        }
        let live = true
        void (async () => {
            try {
                const loadedDraft = await draftStore.load(draftScope)
                if (live && loadedDraft !== null) {
                    setPendingChannels(loadedDraft.channelIds)
                    setSelectedTagIds(loadedDraft.tagIds ?? [])
                    setTitle(loadedDraft.title)
                    setShowTitle(loadedDraft.showTitle)
                    setSharedText(loadedDraft.text)
                    setVersions(loadedDraft.versions ?? {})
                    setMedia(loadedDraft.media)
                    setLibraryMedia(loadedDraft.libraryMedia ?? [])
                    setMediaOrder(loadedDraft.mediaOrder ?? [])
                    if (loadedDraft.mode === 'later' && loadedDraft.civil !== null) {
                        setMode('later')
                        setCivil(loadedDraft.civil)
                    }
                    setPlans(loadedDraft.plans ?? {})
                    setGif(loadedDraft.gif ?? null)
                    setByHand(loadedDraft.byHand === true)
                    initialSnapshotRef.current = composeSnapshot({
                        title: loadedDraft.title,
                        text: loadedDraft.text,
                        media: loadedDraft.media,
                        libraryMedia: loadedDraft.libraryMedia ?? [],
                        mediaOrder: loadedDraft.mediaOrder ?? [],
                        channelIds: loadedDraft.channelIds,
                        versions: loadedDraft.versions ?? {},
                        tagIds: loadedDraft.tagIds ?? [],
                        mode: loadedDraft.mode,
                        civil: loadedDraft.civil ?? initialSchedule.civil,
                        plans: loadedDraft.plans ?? {},
                        gif: loadedDraft.gif ?? null,
                    })
                    setRestored(true)
                }
            } catch {
                // Unreadable storage reads as no draft.
            }
            if (live) setDraftLoaded(true)
        })()
        return () => {
            live = false
        }
    }, [draftScope, initialSchedule])

    // After the draft: what is shared joins what was being written, and replaces none of it.
    useEffect(() => {
        if (editing || !draftLoaded || shared === null) return
        const taken = takeSeed()
        if (taken === null) return
        if (taken.text !== '') {
            setSharedText(current =>
                current.trim() === '' ? taken.text : `${current.trimEnd()}\n\n${taken.text}`
            )
        }
        setMedia(current => [...current, ...taken.files])
        setLibraryMedia(current => appendLibraryAttachments(current, taken.library))
    }, [editing, draftLoaded, shared])

    // The last-used selection, read once at mount. A corrupt or foreign
    // value reads as no stored selection.
    const [storedPreselect, setStoredPreselect] = useState<{
        readonly projectId: string
        readonly channelIds: readonly string[]
    } | null>(null)
    const [storedLoaded, setStoredLoaded] = useState(false)
    useEffect(() => {
        let live = true
        void (async () => {
            try {
                const raw = await tokenStorage.getItem(LAST_CHANNELS_KEY)
                if (live && raw !== null) {
                    const parsed = JSON.parse(raw) as {
                        readonly projectId?: unknown
                        readonly channelIds?: unknown
                    }
                    if (typeof parsed.projectId === 'string' && Array.isArray(parsed.channelIds)) {
                        setStoredPreselect({
                            projectId: parsed.projectId,
                            channelIds: parsed.channelIds.filter(
                                (id): id is string => typeof id === 'string'
                            ),
                        })
                    }
                }
            } catch {
                // Corrupt storage reads as no preselect.
            }
            if (live) setStoredLoaded(true)
        })()
        return () => {
            live = false
        }
    }, [])

    // Seed the selection once per project: a restored draft's channels
    // (limited to channels that still exist) when a draft was restored,
    // else the origin channel when named, else the last-used selection for
    // this project, else none. A background revalidation must not undo a
    // choice the person made, including deselecting every channel.
    const seededProject = useRef<string | null>(null)
    useEffect(() => {
        if (editing) return
        const loaded = catalog.data
        if (loaded === undefined || projectId === null || !storedLoaded || !draftLoaded) return
        if (seededProject.current === projectId) return
        seededProject.current = projectId
        const availableIds = loaded.channels.map(channel => channel.id)
        const seed = resolvePreselectChannelIds({
            availableIds,
            initialChannelId,
            storedChannelIds:
                storedPreselect?.projectId === projectId ? storedPreselect.channelIds : null,
        })
        preselectSeedRef.current = seed
        if (pendingChannels !== null) {
            const available = new Set(availableIds)
            const restoredIds = pendingChannels.filter(id => available.has(id))
            setPendingChannels(null)
            setSelected(new Set(restoredIds))
            initialSnapshotRef.current = {
                ...initialSnapshotRef.current,
                channelIds: restoredIds,
            }
            return
        }
        setSelected(new Set(seed))
        initialSnapshotRef.current = { ...initialSnapshotRef.current, channelIds: seed }
    }, [
        catalog.data,
        projectId,
        storedLoaded,
        storedPreselect,
        initialChannelId,
        draftLoaded,
        pendingChannels,
    ])

    useEffect(() => {
        if (isAuthenticationError(catalog.error)) void expireSession()
    }, [catalog.error, expireSession])

    const currentDraft = useMemo<ComposeDraft>(
        () => ({
            title,
            showTitle,
            text: sharedText,
            ...draftChannels(selected, pendingChannels, versions, plans),
            tagIds: selectedTagIds,
            mode,
            civil,
            byHand,
            media,
            libraryMedia,
            mediaOrder,
            gif,
        }),
        [
            title,
            showTitle,
            sharedText,
            versions,
            selected,
            pendingChannels,
            selectedTagIds,
            mode,
            civil,
            plans,
            byHand,
            media,
            libraryMedia,
            mediaOrder,
            gif,
        ]
    )

    // Autosave every edit as a local draft, debounced by the store, once the
    // opening read has settled. The done state and a saved post never write:
    // a successful save clears the draft instead.
    useEffect(() => {
        if (editing || !draftLoaded || draftScope === null || leaving !== null) return
        draftStore.saveDebounced(draftScope, currentDraft)
    }, [editing, draftLoaded, draftScope, leaving, currentDraft])

    const defaultSignature = signatures.data?.find(item => item.isDefault)?.text
    const sharedDraft = useSharedDraft({
        ready:
            !editing &&
            draftLoaded &&
            storedLoaded &&
            pendingChannels === null &&
            catalog.data !== undefined &&
            leaving === null,
        scope: draftScope,
        draft: currentDraft,
        pristine:
            isEmptyComposeDraft(currentDraft) ||
            (sharedText === defaultSignature && isEmptyComposeDraft({ ...currentDraft, text: '' })),
        civil,
        automatic,
        uploads: uploadedAssetIds,
        // A video waits for the post itself: it can weigh on a phone's data for nothing.
        sendPictures: async () => {
            for (const file of media) {
                if (file.mediaType !== 'video') await sendPicked(file).catch(() => undefined)
            }
        },
        apply: draft => {
            const channelIds = draft.channelIds.filter(id => channels?.some(at => at.id === id))
            const nextCivil = draft.civil ?? initialSchedule.civil
            setSelected(new Set(channelIds))
            setSelectedTagIds(draft.tagIds ?? [])
            setTitle(draft.title)
            setShowTitle(draft.showTitle)
            setSharedText(draft.text)
            setVersions(draft.versions ?? {})
            setMedia(draft.media)
            setLibraryMedia(draft.libraryMedia ?? [])
            setMediaOrder(draft.mediaOrder ?? [])
            setMode(draft.mode)
            setCivil(nextCivil)
            setPlans(draft.plans ?? {})
            setByHand(draft.byHand === true)
            setGif(draft.gif ?? null)
            initialSnapshotRef.current = composeSnapshot({
                ...draft,
                libraryMedia: draft.libraryMedia ?? [],
                channelIds,
                civil: nextCivil,
            })
            setRestored(true)
            nameLibraryMedia()
        },
        clear: startEmpty,
    })
    const otherWords =
        [
            sharedDraft.choice?.postTitle.trim(),
            sharedDraft.choice?.postContent.trim(),
            ...(sharedDraft.choice?.publicationTargets.map(({ content }) => content.trim()) ?? []),
        ].find(words => words !== undefined && words !== '') ?? ''

    /** A picture attached by its id gets the name the library gives it. */
    const nameLibraryMedia = useCallback(() => {
        if (client === null || projectId === null) return
        void listMediaPage(client, projectId, { limit: 100 })
            .then(page => {
                const names = new Map(
                    page.media.map(item => [item.asset.id, item.asset.originalFilename])
                )
                setLibraryMedia(current =>
                    current.map(item => ({
                        ...item,
                        fileName: names.get(item.assetId) ?? item.fileName,
                    }))
                )
            })
            .catch(() => undefined)
    }, [client, projectId])

    // Edit mode load: the server post, its editable publications and each
    // draft's revision and shape, mapped onto the composer fields. The
    // opening snapshot is the loaded post, so closing without edits never
    // asks about discarding.
    useEffect(() => {
        if (!editing || client === null || projectId === null || initialPostId === null) return
        let live = true
        void (async () => {
            try {
                const { post, publications } = await getSourcePost(client, projectId, initialPostId)
                const editable = publications.filter(publication =>
                    isEditablePublicationState(publication.state)
                )
                const editPublications = await Promise.all(
                    editable.map(item => editPublication(client, projectId, item))
                )
                if (!live) return
                const prefill = draftFromPost(post, editPublications)
                let loadedMode = initialSchedule.mode
                let loadedCivil = initialSchedule.civil
                if (prefill.scheduledAt !== null) {
                    loadedMode = 'later'
                    loadedCivil = civilFromTimestamp(prefill.scheduledAt, projectTimeZone)
                }
                setTitle(prefill.title)
                setShowTitle(prefill.showTitle)
                setSharedText(prefill.text)
                const loadedVersions = editPublications.reduce<ChannelVersions>(
                    (all, publication) =>
                        withVersion(
                            all,
                            publication.channelId,
                            readVersion(
                                publication.content,
                                channelRules(publication.profile),
                                prefill.text,
                                publication.profile,
                                prefill.title
                            )
                        ),
                    {}
                )
                setVersions(loadedVersions)
                setMedia([])
                const loadedMedia = readChannelMedia(
                    prefill.media,
                    editPublications,
                    libraryMediaKey
                )
                setChannelMedia(loadedMedia.state)
                const attachments: LibraryAttachment[] = [
                    ...prefill.media,
                    ...loadedMedia.more,
                ].map(ref => ({
                    assetId: ref.assetId,
                    fileName: ref.assetId,
                    ...(ref.accessibilityText ? { accessibilityText: ref.accessibilityText } : {}),
                }))
                const loadedOrder = attachments.map(item => libraryMediaKey(item.assetId))
                setLibraryMedia(attachments)
                setMediaOrder(loadedOrder)
                nameLibraryMedia()
                setSelected(new Set(prefill.channelIds))
                setMode(loadedMode)
                setCivil(loadedCivil)
                setTimeChosen(false)
                const allByHand =
                    editable.length > 0 && editable.every(item => item.deliveryMode === 'manual')
                const loadedPlans = editable.reduce<ChannelPlans>(
                    (all, item) =>
                        !allByHand && item.deliveryMode === 'manual'
                            ? withPlan(all, item.channelId, { delivery: 'manual' })
                            : all,
                    plansFromPublications(editPublications, prefill.scheduledAt, projectTimeZone)
                )
                setPlans(loadedPlans)
                setGif((post as SourcePostLike).sourceContent.gif ?? null)
                const sharedTags = sharedPublicationTags(editable.map(item => item.tagIds))
                setSelectedTagIds(sharedTags)
                setByHand(allByHand)
                setEditData({
                    post,
                    publications: editPublications,
                    allPublications: publications.map(item => ({
                        id: item.id,
                        state: item.state,
                        channelId: item.channelId,
                    })),
                    goneOut: new Set(
                        publications
                            .filter(item => !isEditablePublicationState(item.state))
                            .map(item => item.channelId)
                    ),
                    sharedTagIds: sharedTags,
                    tagIdsByPublication: new Map(editable.map(item => [item.id, item.tagIds])),
                })
                initialSnapshotRef.current = composeSnapshot({
                    title: prefill.title,
                    text: prefill.text,
                    media: [],
                    libraryMedia: attachments,
                    mediaOrder: loadedOrder,
                    channelIds: prefill.channelIds,
                    versions: loadedVersions,
                    tagIds: sharedTags,
                    mode: loadedMode,
                    civil: loadedCivil,
                    plans: loadedPlans,
                    gif: (post as SourcePostLike).sourceContent.gif ?? null,
                    channelMedia: loadedMedia.state,
                })
                setEditFailed(false)
                setEditConflict(false)
                setEditLoaded(true)
            } catch (caught) {
                if (!live) return
                if (isAuthenticationError(caught)) void expireSession()
                else setEditFailed(true)
                setEditLoaded(true)
            }
        })()
        return () => {
            live = false
        }
    }, [
        editing,
        client,
        projectId,
        initialPostId,
        projectTimeZone,
        initialSchedule.mode,
        initialSchedule.civil,
        editAttempt,
        expireSession,
        nameLibraryMedia,
    ])

    // A pending debounced write must not die with the process: flush it when
    // the app leaves the foreground (kill-and-reopen keeps the last edit).
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') void draftStore.flush().catch(() => undefined)
        })
        return () => subscription.remove()
    }, [])

    const currentSnapshot = composeSnapshot({
        title,
        text: sharedText,
        media,
        libraryMedia,
        mediaOrder,
        channelIds: currentDraft.channelIds,
        versions: currentDraft.versions,
        tagIds: selectedTagIds,
        mode,
        civil,
        plans: currentDraft.plans,
        gif,
        channelMedia,
    })
    const hasUnsaved = hasUnsavedComposeChanges(currentSnapshot, initialSnapshotRef.current)

    // With one channel there is nothing to tell apart: its thread is written under
    // the post itself. With several, a tab picks whose text is shown.
    const onlyChannelId = selected.size === 1 ? [...selected][0]! : null
    const scopeId = selected.size > 1 && selected.has(scope) ? scope : null
    const channelId = scopeId ?? onlyChannelId
    const version = channelId === null ? null : versionOf(versions, channelId)
    const text = version?.text ?? sharedText
    const activeRules = channelId === null ? undefined : rules.get(channelId)

    // The post as written has to fit every channel that follows it: the counter
    // speaks for the one with the least room, counted as that network counts.
    const measures = (
        channelId === null
            ? [...selected].filter(id => versionOf(versions, id).text === null)
            : [channelId]
    ).flatMap(id => rules.get(id)?.measure ?? [])
    const tightestFor = (message: string): TextMeasure | null =>
        measures.reduce<TextMeasure | null>(
            (tightest, measure) =>
                tightest !== null && roomLeft(message, tightest) <= roomLeft(message, measure)
                    ? tightest
                    : measure,
            null
        )
    const chosenChannels = (channels ?? []).filter(({ id }) => selected.has(id))
    const automaticSelected = chosenChannels.filter(({ id }) => automatic.has(id))
    const handSelected = chosenChannels.filter(({ id }) => !automatic.has(id))
    // A few words chosen in the text: the help then works on them alone.
    const helpSelection =
        bodySelection !== undefined &&
        bodySelection.end > bodySelection.start &&
        bodySelection.end <= text.length
            ? bodySelection
            : null
    const freeSlot = useFreeSlot(
        chosenChannels.map(({ id }) => id),
        mode === 'now' && !editing
    )
    const departures =
        mode === 'later'
            ? channelTimes({
                  channelIds: [...selected],
                  plans,
                  shared: civil,
                  timeZone: projectTimeZone,
              })
            : null
    const departure = departures?.ok === true ? planSummary(departures.times) : null
    const scheduleSummary =
        mode !== 'later'
            ? null
            : departure === null
              ? formatScheduleSummary(locale, civil, projectTimeZone)
              : `${formatScheduledDateTime(
                    locale,
                    departure.first,
                    projectTimeZone,
                    // Beside other times there is no room for the zone, which the sheet says.
                    departure.others === 0 ? undefined : projectTimeZone
                )}${departure.others === 0 ? '' : ` +${departure.others}`}`
    const activeChannelName = chosenChannels.find(({ id }) => id === channelId)?.name
    const helpChannels = (
        channelId === null ? chosenChannels : chosenChannels.filter(({ id }) => id === channelId)
    ).map(({ id, name }) => {
        const limit = rules.get(id)?.measure?.limit
        return {
            targetId: id,
            channelId: id,
            channelName: name,
            ...(limit === undefined ? {} : { maxLength: limit }),
        }
    })

    /** Puts the wording in the text, one tap away from the words it replaced. */
    function takeWording(wording: string) {
        const before = text
        const next = withWording(before, helpSelection, wording)
        setBodySelection({ start: next.length, end: next.length })
        setText(next)
        showToast(say('composer_bridge_applied_message'), {
            label: say('common_undo'),
            run: () => setText(before),
        })
    }

    const takeAnswer = useRef(takeWhole)
    takeAnswer.current = takeWhole
    useEffect(() => forgetComposer, [])

    /** The whole text, whatever was chosen in it when the conversation began. */
    function takeWhole(answer: string) {
        const before = text
        setBodySelection({ start: answer.length, end: answer.length })
        setText(answer)
        showToast(say('composer_bridge_replaced_message'), {
            label: say('common_undo'),
            run: () => setText(before),
        })
    }

    /** Opens the assistant on this draft. The person reads the message before it is sent. */
    function continueInAssistant(suggestion?: string) {
        const names = formatList(
            locale,
            chosenChannels.map(({ name }) => name)
        )
        handToAssistant(
            buildComposerAssistantHandoffPrompt({
                intro:
                    names === ''
                        ? say('composer_bridge_handoff_intro_no_channels')
                        : say('composer_bridge_handoff_intro', { channels: names }),
                titleLabel: say('composer_bridge_handoff_title_label'),
                title: title.trim(),
                draftLabel: say('composer_bridge_handoff_draft_label'),
                body: text.trim(),
                ...(suggestion === undefined
                    ? {}
                    : {
                          proposalLabel: say('composer_bridge_handoff_proposal_label'),
                          proposalText: suggestion,
                      }),
            }),
            answer => takeAnswer.current(answer)
        )
        setHelpOpen(false)
        router.push('/assistant')
    }

    function takeVersions(wordings: Readonly<Record<string, string>>) {
        const before = versions
        setVersions(current =>
            Object.entries(wordings).reduce(
                (all, [id, wording]) =>
                    withVersion(all, id, { ...versionOf(all, id), text: wording }),
                current
            )
        )
        showToast(say('composer_bridge_applied_message'), {
            label: say('common_undo'),
            run: () => setVersions(before),
        })
    }
    /** Everything attached, for the post or for one of its channels. */
    const mediaPool = useMemo(
        () => orderedComposeMedia(media, libraryMedia, mediaOrder),
        [media, libraryMedia, mediaOrder]
    )
    const orderedMedia = useMemo(
        () => mediaShown(mediaPool, channelMedia, null),
        [mediaPool, channelMedia]
    )
    /**
     * The channel whose media the strip shows and changes, or null for the post's. A new post has
     * one set of media for all its channels, as in Studio; a saved one may differ by channel.
     */
    const mediaScope =
        editing && channelId !== null && (scopeId !== null || channelId in channelMedia.own)
            ? channelId
            : null
    const shownMedia = useMemo(
        () => mediaShown(mediaPool, channelMedia, mediaScope),
        [mediaPool, channelMedia, mediaScope]
    )
    const stripAltState = useMemo(
        () =>
            composeMediaAltState(
                shownMedia,
                mediaScope === null ? selected : [mediaScope],
                profiles
            ),
        [shownMedia, mediaScope, selected, profiles]
    )
    /** The first alt text to write, wherever it is missing: the post, or a channel's own media. */
    const altIssue = useMemo(() => {
        const follow = [...selected].filter(id => !(id in channelMedia.own))
        const places = [
            { at: null, state: composeMediaAltState(orderedMedia, follow, profiles) },
            ...[...selected]
                .filter(id => id in channelMedia.own)
                .map(id => ({
                    at: id,
                    state: composeMediaAltState(
                        mediaShown(mediaPool, channelMedia, id),
                        [id],
                        profiles
                    ),
                })),
        ]
        return places.find(
            ({ state }) => state.missingKeys.length > 0 || state.overLimitKeys.length > 0
        )
    }, [mediaPool, channelMedia, orderedMedia, selected, profiles])
    const consentMediaId = onlyMediaId(shownMedia)

    // Per-channel schema fields, assembled target document, and validation issues.
    const channelFieldStates = useMemo(() => {
        const result = new Map<
            string,
            {
                readonly builtIn: boolean
                readonly fields: readonly TargetEditorField[]
                readonly target: Record<string, unknown>
                readonly issues: readonly TargetFieldIssue[]
            }
        >()
        for (const id of selected) {
            const profile = profiles.get(id)
            if (profile == null) continue
            const items = mediaShown(mediaPool, channelMedia, id)
            const previewMedia = items.map(item => {
                const assetId = item.kind === 'library' ? item.attachment.assetId : item.key
                const alt = item.accessibilityText.trim()
                return alt ? { assetId, accessibilityText: alt } : { assetId }
            })
            const builtIn =
                typeof profile === 'object' &&
                'origin' in profile &&
                (profile as { readonly origin?: unknown }).origin === 'built_in'
            const allFields = collectTargetEditorFields(profile, { groupOptionalObjects: true })
            const optionFields = allFields.filter(field =>
                isChannelOptionField(field, { includeHeadline: true })
            )
            const own = versionOf(versions, id)
            const editedPub = editData?.publications.find(pub => pub.channelId === id)
            let baseTarget: Record<string, unknown>
            if (editedPub?.content != null) {
                baseTarget = { ...editedPub.content }
            } else {
                const channelText = own.text ?? sharedText
                baseTarget = {
                    ...adaptSourceContentToProfile(
                        {
                            ...(title.trim() === '' ? {} : { headline: title.trim() }),
                            ...(channelText.trim() === ''
                                ? {}
                                : { body: { text: channelText, format: 'plain_text' } }),
                            media: previewMedia,
                        },
                        profile as Parameters<typeof adaptSourceContentToProfile>[1]
                    ),
                }
            }
            const target = writeVersion(baseTarget, channelRules(profile), sharedText, own, profile)
            // Keep preview media in sync for edit mode validation (poll/media conflicts, consent).
            const mediaField = allFields.find(field => field.semantic === 'ordered_media')
            if (mediaField !== undefined && editedPub?.content != null) {
                target[mediaField.path.slice(1)] = previewMedia
            }
            const rawIssues = validateTargetFields(profile, target, allFields).filter(issue => {
                if (issue.field?.semantic === 'primary_text') return false
                if (issue.code.startsWith('media.accessibility_text_')) return false
                return true
            })
            const issues: TargetFieldIssue[] = [...rawIssues]
            const consentField = optionFields.find(field => field.path === UPLOAD_CONSENT_PATH)
            if (consentField !== undefined) {
                const expected = uploadConsentToken(target, onlyMediaId(items))
                const currentConsent = target.agreeToYouTubeUploadTerms
                const consentValid = expected !== null && currentConsent === expected
                if (!consentValid && !issues.some(issue => issue.path === UPLOAD_CONSENT_PATH)) {
                    issues.push({
                        path: UPLOAD_CONSENT_PATH,
                        code: 'schema.required',
                        message: 'Confirm upload terms',
                        field: consentField,
                        missingRequired: true,
                    })
                }
            }
            result.set(id, { builtIn, fields: optionFields, target, issues })
        }
        return result
    }, [selected, profiles, versions, editData, sharedText, title, mediaPool, channelMedia])

    const activeChannelFields =
        channelId === null ? null : (channelFieldStates.get(channelId) ?? null)
    const activeChannelHasHeadline =
        activeChannelFields?.fields.some(field => field.semantic === 'headline') === true

    const jumpToMedia = useCallback((key: string) => {
        setActiveMediaKey(key)
        scrollRef.current?.scrollTo({
            y: Math.max(0, mediaSectionYRef.current - 12),
            animated: true,
        })
    }, [])

    const jumpToChannelField = useCallback(
        (targetChannelId: string, path: string) => {
            if (selected.size > 1) setScope(targetChannelId)
            requestAnimationFrame(() => {
                const offset = fieldOffsetsRef.current.get(path) ?? 0
                scrollRef.current?.scrollTo({
                    y: Math.max(0, fieldsSectionYRef.current + offset - 12),
                    animated: true,
                })
            })
        },
        [selected.size]
    )

    const fieldJumps = useMemo((): readonly ComposeFieldJump[] => {
        const jumps: ComposeFieldJump[] = []
        const channelNameById = new Map((channels ?? []).map(ch => [ch.id, ch.name]))

        const mediaAltState = altIssue?.state
        const firstAltIssueKey = mediaAltState?.missingKeys[0] ?? mediaAltState?.overLimitKeys[0]
        if (mediaAltState !== undefined && firstAltIssueKey !== undefined) {
            const names = mediaAltState.requiredChannelIds
                .map(id => channelNameById.get(id))
                .filter((name): name is string => name !== undefined)
            const detail =
                mediaAltState.missingKeys.length > 0
                    ? say('editor_field_required', { field: say('media_accessibility_text') })
                    : say('editor_field_max_length', {
                          count: String(mediaAltState.maxLength ?? 0),
                      })
            const prefix = selected.size > 1 && names.length > 0 ? `${names.join(', ')}: ` : ''
            jumps.push({
                id: `media-alt:${firstAltIssueKey}`,
                label: `${prefix}${detail}`,
                onJump: () => {
                    if (selected.size > 1) setScope(altIssue?.at ?? EVERY_CHANNEL)
                    jumpToMedia(firstAltIssueKey)
                },
            })
        }

        for (const id of selected) {
            const state = channelFieldStates.get(id)
            if (state === undefined) continue
            const name = channelNameById.get(id) ?? ''
            const seenPaths = new Set<string>()
            for (const issue of state.issues) {
                const field = issue.field
                if (field === undefined || field.kind === 'media') continue
                if (seenPaths.has(field.path)) continue
                seenPaths.add(field.path)
                const detail = namedFieldErrorText(field, issue, state.builtIn, locale, say)
                if (detail === undefined) continue
                jumps.push({
                    id: `${id}:${field.path}`,
                    label: selected.size > 1 && name !== '' ? `${name}: ${detail}` : detail,
                    onJump: () => jumpToChannelField(id, field.path),
                })
            }
        }
        return jumps
    }, [
        channels,
        altIssue,
        selected,
        channelFieldStates,
        locale,
        say,
        jumpToMedia,
        jumpToChannelField,
    ])

    const emptyChannels = [...selected].filter(id => {
        if (channelMessages(sharedText, versionOf(versions, id))[0] !== '') return false
        const profile = profiles.get(id)
        const none = mediaShown(mediaPool, channelMedia, id).length === 0 && gif === null
        if (none || profile == null) return true
        const primaryField = collectTargetEditorFields(profile).find(
            field => field.semantic === 'primary_text'
        )
        return primaryField?.required !== false
    })
    const anyOver = [...selected].some(id =>
        channelIsOver(sharedText, versionOf(versions, id), rules.get(id))
    )

    const previewPictures = useMemo(
        (): readonly PreviewPicture[] =>
            shownMedia.flatMap(item => {
                if (item.kind === 'picked') {
                    return [
                        {
                            id: item.file.uri,
                            source: { uri: item.file.uri },
                            kind: item.isVideo ? ('video' as const) : ('image' as const),
                        },
                    ]
                }
                if (connection === null || projectId === null) return []
                return [
                    assetPicture(
                        connection,
                        projectId,
                        item.attachment.assetId,
                        item.isVideo ? 'video' : 'image'
                    ),
                ]
            }),
        [shownMedia, connection, projectId]
    )

    function changeVersion(change: Partial<ChannelVersion>) {
        if (channelId === null) return
        setVersions(current =>
            withVersion(current, channelId, { ...versionOf(current, channelId), ...change })
        )
    }

    function changeChannelField(path: string, value: unknown | undefined) {
        if (channelId === null) return
        setVersions(current => withVersionField(current, channelId, path, value))
    }

    function setText(next: string) {
        if (scopeId !== null || (version !== null && version.text !== null)) {
            changeVersion({ text: next })
        } else setSharedText(next)
    }

    // The message being written: the first one, or a reply of the thread.
    const mentionChannelId =
        [channelId, ...chosenChannels.map(({ id }) => id)].find(
            id =>
                id !== null &&
                profileRemoteTraits(profiles.get(id)).provider?.composerMentions === true
        ) ?? null
    const emojiSets = useServerEmojis(
        chosenChannels
            .map(({ id }) => id)
            .filter(id => profileRemoteTraits(profiles.get(id)).provider?.composerEmoji === true)
    )
    const emojiImages = useMemo(
        () =>
            new Map(
                emojiSets.flatMap(({ emojis }) =>
                    emojis.map(({ shortcode, staticImageUrl }) => [shortcode, staticImageUrl])
                )
            ),
        [emojiSets]
    )
    const writtenReply = replyCaret === null ? undefined : version?.thread[replyCaret.index]
    const written =
        replyCaret !== null && writtenReply !== undefined
            ? { text: writtenReply, start: replyCaret.start, end: replyCaret.end }
            : {
                  text,
                  start: bodySelection?.start ?? text.length,
                  end: bodySelection?.end ?? text.length,
              }
    const wordQuery =
        written.start === written.end ? wordQueryAt(written.text, written.start) : null

    function write(next: { readonly text: string; readonly caret: number }) {
        const caret = { start: next.caret, end: next.caret }
        if (replyCaret !== null && writtenReply !== undefined && version !== null) {
            const { index } = replyCaret
            changeVersion({
                thread: version.thread.map((reply, at) => (at === index ? next.text : reply)),
            })
            setReplyCaret({ index, ...caret, placed: true })
            return
        }
        setText(next.text)
        setBodySelection(caret)
    }

    /** The channels in view whose text is too long, and what a thread makes of it. */
    const overflowing = (channelId === null ? [...selected] : [channelId]).filter(id =>
        channelIsOver(sharedText, versionOf(versions, id), rules.get(id))
    )
    const splits = overflowing.flatMap(id => {
        const split = splitIntoThread(sharedText, versionOf(versions, id), rules.get(id))
        return split === null ? [] : [[id, split] as const]
    })

    function splitTexts() {
        nativeHaptic(() => Haptics.selectionAsync())
        setVersions(current =>
            splits.reduce((all, [id, split]) => withVersion(all, id, split), current)
        )
        // One channel was cut: show it, so the messages can be read again.
        if (splits.length === 1 && selected.size > 1) setScope(splits[0]![0])
    }

    /** Flush the draft, then ask before an exit that would lose edits. */
    function askDiscardIfUnsaved(): boolean {
        if (leaving !== null || !hasUnsaved) return false
        void draftStore.flush().catch(() => undefined)
        askBefore(
            {
                title: t('compose_discard_title'),
                detail: t('compose_discard_detail'),
                yes: t('common_discard'),
                no: t('common_keep_editing'),
            },
            confirmDiscard
        )
        return true
    }

    function requestClose() {
        if (busy || submitting.current) return
        if (!askDiscardIfUnsaved()) onClose()
    }

    function confirmDiscard() {
        if (!editing && draftScope !== null)
            void draftStore.clear(draftScope).catch(() => undefined)
        if (!editing) sharedDraft.discard()
        setLeaving('discarded')
    }

    /** The restored line's Discard: drop the draft and return to a fresh post. */
    function discardRestored() {
        if (draftScope !== null) void draftStore.clear(draftScope).catch(() => undefined)
        sharedDraft.discard()
        startEmpty()
    }

    function startEmpty() {
        setPendingChannels(null)
        setRestored(false)
        setTitle('')
        setShowTitle(false)
        setSharedText('')
        setVersions({})
        setMedia([])
        setLibraryMedia([])
        setMediaOrder([])
        setActiveMediaKey(null)
        setMode(initialSchedule.mode)
        setCivil(initialSchedule.civil)
        setPlans({})
        setGif(null)
        setSelectedTagIds([])
        setSelected(new Set(preselectSeedRef.current))
        initialSnapshotRef.current = composeSnapshot({
            title: '',
            text: '',
            media: [],
            libraryMedia: [],
            mediaOrder: [],
            channelIds: preselectSeedRef.current,
            mode: initialSchedule.mode,
            civil: initialSchedule.civil,
        })
    }

    // Android Back: an open schedule sheet closes first, and with the keyboard up Back only hides it, as the
    // system does, before it can ever leave the composer.
    useEffect(() => {
        const show = Keyboard.addListener('keyboardDidShow', () => {
            keyboardVisibleRef.current = true
        })
        const hide = Keyboard.addListener('keyboardDidHide', () => {
            keyboardVisibleRef.current = false
        })
        return () => {
            show.remove()
            hide.remove()
        }
    }, [])

    useEffect(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (scheduleOpen) {
                setScheduleOpen(false)
                return true
            }
            if (keyboardVisibleRef.current) {
                Keyboard.dismiss()
                return true
            }
            if (busy || submitting.current) return true
            if (askDiscardIfUnsaved()) return true
            return false
        })
        return () => subscription.remove()
    }, [scheduleOpen, busy, hasUnsaved, leaving])

    // The stack swipe-back asks the same question: hold the screen, then ask.
    usePreventRemove(leaving === null && hasUnsaved, () => {
        if (!busy && !submitting.current) askDiscardIfUnsaved()
    })
    useEffect(() => {
        if (leaving === 'created') onCreated()
        else if (leaving === 'discarded') onClose()
        // The callbacks are new at each render; leaving happens once.
    }, [leaving])

    /** What was just added to the pool belongs to the channel in view, or to the post. */
    function attach(added: readonly string[]) {
        const shared = orderedMedia.map(({ key }) => key)
        setChannelMedia(current =>
            mediaScope === null
                ? withSharedMedia(
                      current,
                      mediaPool.map(({ key }) => key),
                      [...shared, ...added]
                  )
                : withOwnMedia(
                      current,
                      mediaScope,
                      [...shownMedia.map(({ key }) => key), ...added],
                      shared
                  )
        )
    }

    /** What the library gave back: what it holds now, in place of what was chosen there. */
    function takeFromLibrary(selection: readonly LibraryAttachment[]) {
        const chosen = new Set(selection.map(({ assetId }) => libraryMediaKey(assetId)))
        const kept = shownMedia
            .filter(item => item.kind === 'picked' || chosen.has(item.key))
            .map(({ key }) => key)
        const next = [...new Set([...kept, ...chosen])]
        const shared = orderedMedia.map(({ key }) => key)
        const state =
            mediaScope === null
                ? withSharedMedia(
                      channelMedia,
                      [...new Set([...mediaPool.map(({ key }) => key), ...next])],
                      next
                  )
                : withOwnMedia(channelMedia, mediaScope, next, shared)
        const unused = new Set(unusedMedia(state))
        const known = new Set(libraryMedia.map(({ assetId }) => assetId))
        setLibraryMedia(
            [...libraryMedia, ...selection.filter(({ assetId }) => !known.has(assetId))].filter(
                ({ assetId }) => !unused.has(libraryMediaKey(assetId))
            )
        )
        setChannelMedia({ ...state, hidden: state.hidden.filter(key => !unused.has(key)) })
    }

    /** Attaches what the phone gave, or says in place why it gave nothing. */
    function takeIn(answer: PhoneMedia) {
        if (answer.kind === 'left') return
        setPermissionSettingsNeeded(answer.kind === 'refused' && !answer.canAskAgain)
        if (answer.kind === 'chosen') {
            setError(null)
            setMedia(current => appendPickedMedia(current, answer.assets))
            attach(answer.assets.map(({ uri }) => pickedMediaKey(uri)))
        } else if (answer.kind === 'failed') setError(t('media_pick_failed'))
        else if (answer.of === 'camera') setError(say('media_webcam_permission'))
        else setError(t(mediaPermissionDeniedKey(answer.canAskAgain)))
    }

    const takePhoto = async () => takeIn(await takeWithCamera())

    const cameraStarted = useRef(false)
    useEffect(() => {
        if (!startWithCamera || cameraStarted.current) return
        cameraStarted.current = true
        void takePhoto()
    })

    const pickMedia = async () => takeIn(await chooseFromPhone())

    /** Attaches Drive arrivals through the latest render's pool view. */
    const attachDriveRef = useRef<(items: readonly LibraryAttachment[]) => void>(() => {})
    useEffect(() => {
        attachDriveRef.current = items => {
            if (items.length === 0) return
            setLibraryMedia(current => appendLibraryAttachments(current, items))
            attach(items.map(item => libraryMediaKey(item.assetId)))
        }
    })

    /** Picks in Google Drive in the browser, then attaches each file as it lands. */
    async function importFromDrive() {
        if (client === null || projectId === null || importingDrive) return
        setImportingDrive(true)
        setError(null)
        setDriveState(null)
        try {
            const started = await startGoogleDriveMediaImport(client, projectId)
            await Linking.openURL(started.authorizationUrl)
            const policy = await fetchUploadPolicy(client, projectId).catch(() => null)
            const limit =
                policy === null || policy.maxFileSize === null
                    ? null
                    : formatFileSize(policy.maxFileSize, locale)
            driveAttachedRef.current = new Set()
            const settled = await followGoogleDriveMediaImport(
                client,
                projectId,
                started.importId,
                state => {
                    setDriveState(state)
                    const batch: LibraryAttachment[] = []
                    for (const file of state.files) {
                        if (file.status === 'ready') {
                            if (
                                file.media !== undefined &&
                                !driveAttachedRef.current.has(file.media.asset.id)
                            ) {
                                driveAttachedRef.current.add(file.media.asset.id)
                                batch.push({
                                    assetId: file.media.asset.id,
                                    fileName: file.media.asset.originalFilename,
                                    ...(file.media.asset.defaultAccessibilityText === null
                                        ? {}
                                        : {
                                              accessibilityText:
                                                  file.media.asset.defaultAccessibilityText,
                                          }),
                                })
                            }
                        } else if (file.status === 'failed') {
                            continue
                        } else {
                            break
                        }
                    }
                    attachDriveRef.current(batch)
                },
                () => driveAliveRef.current
            )
            const failures = settled.files.filter(file => file.status === 'failed')
            if (failures.length > 0)
                setError(
                    failures
                        .map(
                            file =>
                                `${file.title ?? file.id}: ${googleDriveProblemText(file.problem, say, limit)}`
                        )
                        .join('\n')
                )
        } catch (caught) {
            if (caught instanceof Error && caught.message === 'google-drive-import-left') return
            if (isAuthenticationError(caught)) void expireSession()
            else if (caught instanceof MobileApiError && caught.code === 'not_configured')
                setError(say('channel_platform_setup_missing', { platform: 'Google Drive' }))
            else if (caught instanceof MobileApiError && caught.code === 'not_found')
                setError(say('media_drive_try_again_message'))
            else if (caught instanceof Error && caught.message === 'google-drive-import-expired')
                setError(say('media_drive_try_again_message'))
            else setError(t('pub_action_failed'))
        } finally {
            setImportingDrive(false)
            setDriveState(null)
        }
    }

    /** What the editor saves is media of the project, and takes the place of what was edited. */
    async function editPicked(file: PickedMediaFile) {
        const saved = await editImage({
            kind: 'file',
            uri: file.uri,
            fileName: file.fileName,
            mimeType: file.mimeType ?? null,
        })
        if (saved === null) return
        const alt = file.accessibilityText
        const nextSaved: LibraryAttachment = alt ? { ...saved, accessibilityText: alt } : saved
        const oldKey = pickedMediaKey(file.uri)
        const newKey = libraryMediaKey(nextSaved.assetId)
        setMedia(current => current.filter(item => item.uri !== file.uri))
        setLibraryMedia(current => [...current, nextSaved])
        setMediaOrder(current => {
            const base = current.length > 0 ? current : mediaPool.map(entry => entry.key)
            return replaceComposeMediaKey(base, oldKey, newKey)
        })
        setChannelMedia(current => replaceChannelMediaKey(current, oldKey, newKey))
        setActiveMediaKey(current => (current === oldKey ? newKey : current))
    }

    async function editAttached(attachment: LibraryAttachment) {
        const saved = await editImage({ kind: 'asset', assetId: attachment.assetId })
        if (saved === null) return
        const alt = attachment.accessibilityText
        const nextSaved: LibraryAttachment = alt ? { ...saved, accessibilityText: alt } : saved
        const oldKey = libraryMediaKey(attachment.assetId)
        const newKey = libraryMediaKey(nextSaved.assetId)
        setLibraryMedia(current =>
            current.map(item => (item.assetId === attachment.assetId ? nextSaved : item))
        )
        setMediaOrder(current => replaceComposeMediaKey(current, oldKey, newKey))
        setChannelMedia(current => replaceChannelMediaKey(current, oldKey, newKey))
        setActiveMediaKey(current => (current === oldKey ? newKey : current))
    }

    function changeMediaAltText(item: ComposeMediaItem, value: string) {
        if (item.kind === 'picked') {
            setMedia(current =>
                current.map(entry =>
                    entry.uri === item.file.uri ? { ...entry, accessibilityText: value } : entry
                )
            )
        } else {
            setLibraryMedia(current =>
                current.map(entry =>
                    entry.assetId === item.attachment.assetId
                        ? { ...entry, accessibilityText: value }
                        : entry
                )
            )
        }
    }

    function moveMedia(key: string, direction: 'earlier' | 'later') {
        nativeHaptic(() => Haptics.selectionAsync())
        const moved = moveComposeMediaKey(
            shownMedia.map(item => item.key),
            key,
            direction
        )
        const shared = orderedMedia.map(item => item.key)
        if (mediaScope === null) setMediaOrder([...moved, ...channelMedia.hidden])
        else setChannelMedia(withOwnMedia(channelMedia, mediaScope, moved, shared))
    }

    function removeMedia(item: ComposeMediaItem) {
        const left = shownMedia.map(({ key }) => key).filter(key => key !== item.key)
        const shared = orderedMedia.map(({ key }) => key)
        const state =
            mediaScope === null
                ? withSharedMedia(
                      channelMedia,
                      mediaPool.map(({ key }) => key),
                      left
                  )
                : withOwnMedia(channelMedia, mediaScope, left, shared)
        dropUnused(state)
        setActiveMediaKey(current => (current === item.key ? null : current))
    }

    /** What neither the post nor a channel shows any more is no longer attached. */
    function dropUnused(state: ChannelMedia) {
        const unused = new Set(unusedMedia(state))
        setMedia(current => current.filter(({ uri }) => !unused.has(pickedMediaKey(uri))))
        setLibraryMedia(current =>
            current.filter(({ assetId }) => !unused.has(libraryMediaKey(assetId)))
        )
        setMediaOrder(current => current.filter(key => !unused.has(key)))
        setChannelMedia({ ...state, hidden: state.hidden.filter(key => !unused.has(key)) })
    }

    async function generateAltTextForItem(item: ComposeMediaItem) {
        if (client === null || projectId === null || connection === null) return
        setGeneratingAltKey(item.key)
        setGenerateAltErrorKey(null)
        try {
            let assetId: string
            let mimeType: string | undefined
            if (item.kind === 'library') {
                assetId = item.attachment.assetId
            } else {
                assetId = await sendPicked(item.file)
                mimeType = item.file.mimeType ?? undefined
            }
            const proposal = await askForAltText(connection, {
                projectId,
                assetId,
                ...(item.fileName.trim() ? { filename: item.fileName.trim() } : {}),
                ...(mimeType?.trim() ? { mimeType: mimeType.trim() } : {}),
                ...(item.accessibilityText.trim()
                    ? { accessibilityText: item.accessibilityText.trim() }
                    : {}),
                ...(text.trim() ? { postText: text.trim() } : {}),
            })
            changeMediaAltText(item, proposal.proposedText)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setGenerateAltErrorKey(item.key)
        } finally {
            setGeneratingAltKey(current => (current === item.key ? null : current))
        }
    }

    function insertSignature(signatureText: string) {
        const selection = bodySelection ?? { start: text.length, end: text.length }
        const result = insertSignatureAtSelection(
            text,
            signatureText,
            selection,
            editing ? undefined : defaultSignatureText
        )
        if (result === null) return
        const measure = tightestFor(result.text)
        if (measure !== null && roomLeft(result.text, measure) < 0) return
        setText(result.text)
        setBodySelection({ start: result.caret, end: result.caret })
        setSignaturesOpen(false)
    }

    function toggleTag(tagId: string) {
        nativeHaptic(() => Haptics.selectionAsync())
        setSelectedTagIds(current =>
            current.includes(tagId) ? current.filter(id => id !== tagId) : [...current, tagId]
        )
    }

    async function createTagFromDraft() {
        if (client === null || projectId === null || creatingTag) return
        const name = tagDraftName.trim()
        if (name.length === 0) return
        setCreatingTag(true)
        try {
            const tag = await createProjectTag(client, projectId, name)
            tagCatalog.mutate(current => [...(current ?? []), tag])
            setSelectedTagIds(current =>
                current.includes(tag.id) ? current : [...current, tag.id]
            )
            setTagDraftName('')
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(t('compose_tags_failed'))
        } finally {
            setCreatingTag(false)
        }
    }

    function toggleChannel(channelId: string) {
        // An existing post takes more channels; leaving one is the cancellation
        // of its publication, which has its own place and its own question.
        if (
            editData !== null &&
            (editData.goneOut.has(channelId) ||
                editData.publications.some(item => item.channelId === channelId))
        )
            return
        nativeHaptic(() => Haptics.selectionAsync())
        setSelected(current => {
            const next = new Set(current)
            if (next.has(channelId)) next.delete(channelId)
            else next.add(channelId)
            return next
        })
    }

    /**
     * What the composer says after a refused save. A failure while bytes
     * were uploading names the upload itself (ADR-103 §1), never the
     * generic create failure; the specific upload refusals keep their own
     * sentences in both phases. A retry reserves fresh and re-sends, and
     * the abandoned reservation expires server-side on reconcile.
     */
    function errorMessageFor(caught: unknown, uploadingPhase = false): string {
        if (caught instanceof MobileApiError) {
            if (caught.code === 'timeout') return t('request_timeout')
            const refusal = uploadRefusal(caught)
            if (refusal !== null) return t(refusal)
        }
        if (uploadingPhase) return t('media_upload_failed')
        return t('compose_create_failed')
    }

    const effectiveSelectedTagIds = useMemo(() => {
        if (tagCatalog.data === undefined) return selectedTagIds
        const known = new Set(tagCatalog.data.map(tag => tag.id))
        return selectedTagIds.filter(id => known.has(id))
    }, [selectedTagIds, tagCatalog.data])

    /** Re-signs upload consent with the real uploaded assetId when the person confirmed it pre-upload. */
    function resolveUploadConsent(
        content: Record<string, unknown>,
        realMediaId: string | null
    ): Record<string, unknown> {
        if (
            realMediaId === null ||
            consentMediaId === null ||
            realMediaId === consentMediaId ||
            typeof content.agreeToYouTubeUploadTerms !== 'string'
        ) {
            return content
        }
        const preUploadToken = uploadConsentToken(content, consentMediaId)
        if (preUploadToken === null || content.agreeToYouTubeUploadTerms !== preUploadToken) {
            return content
        }
        const realToken = uploadConsentToken(content, realMediaId)
        return realToken === null ? content : { ...content, agreeToYouTubeUploadTerms: realToken }
    }

    async function attemptCreate(
        intent: CreateIntent,
        resolvedMedia: readonly CreateMobilePostMediaRef[],
        cadenceConfirmation?: string
    ): Promise<boolean> {
        if (client === null || projectId === null) return false
        try {
            if (createdPublicationIdsRef.current === null) {
                const composerDraft = await sharedDraft.settle()
                const channelIds = [...selected]
                const sentVersions = versionsFor(versions, selected)
                // Every channel may have its own text: the post then takes the first one's.
                const postText =
                    sharedText.trim() ||
                    (channelMessages(sharedText, versionOf(versions, channelIds[0]!))[0] ?? '')
                const singleHeadline =
                    channelIds.length === 1 && title.trim() === ''
                        ? versionOf(versions, channelIds[0]!).fields?.['/title']
                        : undefined
                const postTitle =
                    title.trim() ||
                    (typeof singleHeadline === 'string' ? singleHeadline.trim() : '')
                const realConsentMediaId =
                    resolvedMedia.length === 1 ? (resolvedMedia[0]?.assetId ?? null) : null
                const created = await createPost(client, projectId, {
                    // Pictures are named by the files picked, not by their uploads: a retry
                    // after a lost answer is the same post.
                    submissionId: submissions.current.nameFor({
                        projectId,
                        title: postTitle,
                        text: postText,
                        versions: sentVersions,
                        channelIds,
                        delivery: channelIds.map(deliveryOf),
                        intent,
                        media: orderedMedia.map(item => ({
                            key: item.key,
                            alt: item.accessibilityText.trim(),
                        })),
                        gif: gif?.id ?? null,
                    }),
                    title: postTitle,
                    text: postText,
                    channelIds,
                    contents: Object.fromEntries(
                        Object.entries(sentVersions).flatMap(([id, own]) =>
                            profiles.get(id) == null
                                ? []
                                : [
                                      [
                                          id,
                                          resolveUploadConsent(
                                              newChannelContent({
                                                  profile: profiles.get(id),
                                                  title: postTitle,
                                                  shared: postText,
                                                  media: resolvedMedia,
                                                  version: own,
                                              }),
                                              realConsentMediaId
                                          ),
                                      ],
                                  ]
                        )
                    ),
                    delivery: deliveryOf,
                    intent,
                    cadenceConfirmation,
                    media: resolvedMedia,
                    gif,
                    ...(composerDraft === undefined ? {} : { composerDraft }),
                })
                createdPublicationIdsRef.current = created.publications.map(
                    publication => publication.id
                )
            }
            if (effectiveSelectedTagIds.length > 0) {
                try {
                    for (const publicationId of createdPublicationIdsRef.current) {
                        await replacePublicationTags(
                            client,
                            projectId,
                            publicationId,
                            effectiveSelectedTagIds
                        )
                    }
                } catch (caught) {
                    if (isAuthenticationError(caught)) throw caught
                    setError(t('compose_tags_failed'))
                    return false
                }
            }
            // A new post changes the queue, the calendar and the approvals
            // list, so the project scope goes stale for every reader.
            invalidateProjectQueries(projectId)
            // Remember the selection that was actually used; the next
            // composer in this project opens on it.
            void tokenStorage
                .setItem(
                    LAST_CHANNELS_KEY,
                    JSON.stringify({ projectId, channelIds: [...selected] })
                )
                .catch(() => undefined)
            nativeHaptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
            // Saved: the autosaved draft has served its purpose, and leaving
            // the done state needs no discard question.
            if (draftScope !== null) void draftStore.clear(draftScope).catch(() => undefined)
            sharedDraft.finish()
            setRestored(false)
            setCadence(null)
            showToast(
                intent.kind === 'draft'
                    ? say('publication_new_autosave_saved')
                    : intent.kind === 'later'
                      ? `${t('pub_scheduled_for')} ${formatScheduleSummary(locale, civil, projectTimeZone)}`
                      : say('publication_state_publishing')
            )
            setLeaving('created')
            createdPublicationIdsRef.current = null
            submissions.current.done()
            uploadedAssetIds.current.clear()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            if (isCadenceConflict(caught)) {
                setCadence({
                    conflict: caught,
                    retry: confirmation => attemptCreate(intent, resolvedMedia, confirmation),
                })
                return false
            }
            setError(errorMessageFor(caught))
            return false
        }
    }

    /** Send the picks that are not on the server yet and preserve unified media order + alt text. */
    async function resolveMedia(
        items: readonly ComposeMediaItem[]
    ): Promise<CreateMobilePostMediaRef[]> {
        const picked = items.filter(
            (item): item is Extract<ComposeMediaItem, { readonly kind: 'picked' }> =>
                item.kind === 'picked'
        )
        const uploadedByUri = new Map<string, string>()
        for (const [index, item] of picked.entries()) {
            if (!uploadedAssetIds.current.has(item.file.uri))
                setUploadStatus({ current: index + 1, total: picked.length })
            uploadedByUri.set(item.file.uri, await sendPicked(item.file))
        }
        return items.map(item => {
            const assetId =
                item.kind === 'library'
                    ? item.attachment.assetId
                    : uploadedByUri.get(item.file.uri)!
            const alt = item.accessibilityText.trim()
            return { assetId, accessibilityText: alt }
        })
    }

    /** What is wrong with a time, and on which channel when they do not share it. */
    function timeProblem(problem: { readonly channelId: string; readonly reason: unknown }) {
        const words = t(scheduleErrorKey(problem.reason))
        const name = channels?.find(({ id }) => id === problem.channelId)?.name
        return plans[problem.channelId]?.civil === undefined || name === undefined
            ? words
            : `${name}: ${words}`
    }

    function finishEdit(departure: string | null) {
        if (projectId !== null) invalidateProjectQueries(projectId)
        nativeHaptic(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
        showToast(
            departure === null
                ? say('automations_updated_message')
                : `${t('pub_scheduled_for')} ${departure}`
        )
        setCadence(null)
        setLeaving('created')
    }

    async function scheduleEdited(
        drafts: readonly DraftToSchedule[],
        departure: string | null,
        confirmation?: string
    ): Promise<void> {
        if (client === null || projectId === null) return
        try {
            const stopped = await scheduleDrafts(
                client,
                projectId,
                drafts,
                deliveryOf,
                confirmation
            )
            if (stopped === null) finishEdit(departure)
            else
                setCadence({
                    conflict: stopped.conflict,
                    retry: token => scheduleEdited(stopped.left, departure, token),
                })
        } catch (caught) {
            // The text is saved; only the time was refused, and the post is read again
            // so that a second try starts from what the server holds.
            invalidateProjectQueries(projectId)
            if (isAuthenticationError(caught)) void expireSession()
            else setError(t('pub_action_failed'))
            setEditAttempt(current => current + 1)
        }
    }

    /**
     * Save an edit through the composition endpoint: upload new picks,
     * then one transaction against the loaded revisions. A conflict is
     * answered with the reload banner, never a silent overwrite.
     */
    async function submitEdit() {
        if (importingDrive) return
        if (client === null || projectId === null || connection === null || editData === null) {
            return
        }
        if (submitting.current) return
        submitting.current = true
        setBusy(true)
        setEditConflict(false)
        let uploading = true
        try {
            const everything = await resolveMedia(mediaPool)
            const saved = new Map(mediaPool.map(({ key }, at) => [key, everything[at]!]))
            const refsOf = (id: string | null): SourceMediaRef[] =>
                mediaShown(mediaPool, channelMedia, id).map(({ key }) => ({
                    assetId: saved.get(key)!.assetId,
                    accessibilityText: saved.get(key)!.accessibilityText ?? '',
                }))
            uploading = false
            const planned =
                mode === 'later'
                    ? channelTimes({
                          channelIds: [...selected],
                          plans,
                          shared: civil,
                          timeZone: projectTimeZone,
                      })
                    : null
            if (planned !== null && !planned.ok) {
                setError(timeProblem(planned))
                return
            }
            const timeOf = (id: string) => planned?.times.get(id) ?? null
            let { post, publications } = editData
            const known = new Set(publications.map(item => item.channelId))
            const more = [...selected].filter(id => !known.has(id))
            if (more.length > 0) {
                const added = await addDestinations(client, projectId, post, more, deliveryOf)
                post = added.post
                publications = [...publications, ...added.publications]
                // Kept at once: a retry must not add them a second time.
                setEditData({ ...editData, post, publications })
            }
            try {
                for (const publication of publications) {
                    const currentTags = editData.tagIdsByPublication.get(publication.id) ?? []
                    const nextTags = changeSharedPublicationTags(
                        currentTags,
                        editData.sharedTagIds,
                        effectiveSelectedTagIds
                    )
                    const unchanged =
                        nextTags.length === currentTags.length &&
                        nextTags.every(id => currentTags.includes(id))
                    if (!unchanged) {
                        await replacePublicationTags(client, projectId, publication.id, nextTags)
                    }
                }
            } catch (caught) {
                if (isAuthenticationError(caught)) throw caught
                setError(t('compose_tags_failed'))
                return
            }
            const payload = buildCompositionPayload({
                post,
                publications,
                title,
                text: sharedText,
                ownContent: (id, content) => {
                    const pubProfile =
                        publications.find(({ channelId: at }) => at === id)?.profile ??
                        profiles.get(id)
                    return resolveUploadConsent(
                        writeVersion(
                            content,
                            channelRules(pubProfile),
                            sharedText,
                            versionOf(versions, id),
                            pubProfile
                        ),
                        refsOf(id).length === 1 ? refsOf(id)[0]!.assetId : null
                    )
                },
                format: post.sourceContent.body?.format ?? 'plain_text',
                media: refsOf(null),
                mediaOf: id => (id in channelMedia.own ? refsOf(id) : undefined),
                gif,
                newTimeOf: ({ channelId: at, scheduledAt: before }) => {
                    const after = timeOf(at)
                    return after === null || sameMinute(after, before) ? null : after
                },
            })
            await savePostComposition(client, projectId, post.id, payload)
            const drafts = publications.flatMap(({ id, channelId: at, state, scheduledAt }) => {
                const time = timeOf(at)
                const waits = state === 'draft' || state === 'planned'
                // A channel added here takes the post's time; a draft that was waiting without
                // one stays a draft until somebody dates it.
                const added =
                    state === 'draft' && scheduledAt === null && plans[at]?.civil === undefined
                if (time === null || !waits || !(timeChosen || added)) return []
                if (state === 'planned' && sameMinute(time, scheduledAt)) return []
                return [{ id, channelId: at, scheduledAt: time, planned: state === 'planned' }]
            })
            // What already waits for its time takes the new text too, or the old one would leave.
            const waiting = publications.flatMap(({ id, channelId: at, state }) =>
                (state === 'scheduled' || state === 'planned') &&
                !drafts.some(draft => draft.id === id)
                    ? [{ id, channelId: at, planned: state === 'planned' }]
                    : []
            )
            await scheduleEdited(
                [...waiting, ...drafts],
                drafts.length === 0 ? null : scheduleSummary
            )
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            if (isCompositionConflict(caught)) {
                setEditConflict(true)
                return
            }
            setError(uploading ? errorMessageFor(caught, true) : t('pub_action_failed'))
        } finally {
            submitting.current = false
            setBusy(false)
            setUploadStatus(null)
        }
    }

    async function submit(
        action: 'publish' | 'draft',
        options?: { readonly publishImmediately?: boolean }
    ) {
        // Files still arriving from Drive land beside the text as they settle;
        // sending now would leave them behind in the next draft.
        if (importingDrive) return
        if (client === null || projectId === null || connection === null) return
        setError(null)
        setPermissionSettingsNeeded(false)
        if (emptyChannels.length > 0) {
            setError(t('compose_text_required'))
            return
        }
        if (selected.size === 0) {
            setError(t('compose_select_channel'))
            return
        }
        const over = [...selected].find(id =>
            channelIsOver(sharedText, versionOf(versions, id), rules.get(id))
        )
        if (over !== undefined) {
            if (selected.size > 1) setScope(over)
            setError(t('compose_text_too_long'))
            return
        }
        if (fieldJumps.length > 0) {
            fieldJumps[0]!.onJump()
            return
        }
        if (editing) {
            await submitEdit()
            return
        }
        let intent: CreateIntent
        if (action === 'draft') {
            intent = { kind: 'draft' }
        } else if (mode === 'later' && options?.publishImmediately !== true) {
            const planned = channelTimes({
                channelIds: [...selected],
                plans,
                shared: civil,
                timeZone: projectTimeZone,
                after: Date.now(),
            })
            if (!planned.ok) {
                setError(timeProblem(planned))
                return
            }
            const first = planSummary(planned.times)
            if (first === null) intent = { kind: 'draft' }
            else
                intent = {
                    kind: 'later',
                    scheduledAt: first.first,
                    ...(first.others === 0 && ![...planned.times.values()].includes(null)
                        ? {}
                        : { own: Object.fromEntries(planned.times) }),
                }
        } else {
            intent = { kind: 'now' }
        }
        if (submitting.current) return
        submitting.current = true
        setBusy(true)
        let uploading = true
        try {
            const resolvedMedia = await resolveMedia(orderedMedia)
            uploading = false
            await attemptCreate(intent, resolvedMedia)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(errorMessageFor(caught, uploading))
        } finally {
            submitting.current = false
            setBusy(false)
            setUploadStatus(null)
        }
    }

    async function confirmCadence() {
        if (cadence === null || submitting.current) return
        submitting.current = true
        setBusy(true)
        try {
            await cadence.retry(cadence.conflict.confirmation)
        } finally {
            submitting.current = false
            setBusy(false)
        }
    }

    function publishNow() {
        // Immediate publishing is chosen deliberately from the sheet, so it
        // discards any schedule in the picker and never reads the stale
        // scheduled mode through a state update that has not landed yet.
        setScheduleOpen(false)
        setMode('now')
        void submit('publish', { publishImmediately: true })
    }

    function openSchedule() {
        // A post nobody dated yet opens on its channels' next posting time, as in Studio.
        const proposed = mode === 'now' && !editing ? (freeSlot?.at ?? null) : null
        setDraftCivil(proposed === null ? civil : civilFromTimestamp(proposed, projectTimeZone))
        setDraftPlans(plans)
        setScheduleOpen(true)
    }

    function confirmSchedule() {
        setCivil(draftCivil)
        setPlans(draftPlans)
        setTimeChosen(true)
        setMode('later')
        setScheduleOpen(false)
    }

    function clearSchedule() {
        setMode('now')
        setScheduleOpen(false)
    }

    const loadMembership = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getProjectMembership(client, projectId, signal)
        },
        [client, projectId]
    )
    const membershipQuery = useCachedQuery(
        editing && client !== null && projectId !== null
            ? queryKeys.projectMembership(projectId)
            : null,
        loadMembership
    )

    const loadPolicy = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getProjectPostPolicy(client, projectId, signal)
        },
        [client, projectId]
    )
    const policyQuery = useCachedQuery(
        editing && client !== null && projectId !== null
            ? queryKeys.projectPolicy(projectId)
            : null,
        loadPolicy
    )

    const editPostActions = useMemo(
        () =>
            editData === null
                ? null
                : composePostActions({
                      role: membershipQuery.data?.role ?? null,
                      canRemovePublishedPosts:
                          policyQuery.data?.permissions.canRemovePublishedPosts ?? false,
                      policyLoaded: policyQuery.data !== undefined,
                      publications: editData.allPublications,
                  }),
        [editData, membershipQuery.data?.role, policyQuery.data]
    )

    const editMenuGroups = useMemo<readonly (readonly MenuItem[])[]>(() => {
        if (
            !editing ||
            editData === null ||
            editPostActions === null ||
            client === null ||
            projectId === null
        )
            return []
        const postGroup: MenuItem[] = []
        if (editPostActions.canDuplicatePost) {
            postGroup.push({
                id: 'duplicate-post',
                label: say('post_duplicate_as_draft'),
                icon: 'copy',
                onPress: () => {
                    if (busy || submitting.current) return
                    setBusy(true)
                    setError(null)
                    void duplicatePost(client, projectId, editData.post.id, locale)
                        .then(created => {
                            invalidateProjectQueries(projectId)
                            router.replace(`/compose?postId=${encodeURIComponent(created.post.id)}`)
                        })
                        .catch(caught => {
                            if (isAuthenticationError(caught)) void expireSession()
                            else setError(t('pub_action_failed'))
                        })
                        .finally(() => setBusy(false))
                },
            })
        }
        if (editPostActions.canShareForReview && editPostActions.reviewPublicationId !== null) {
            const reviewPubId = editPostActions.reviewPublicationId
            postGroup.push({
                id: 'share-review',
                label: say('approval_share_for_review'),
                icon: 'share',
                onPress: () =>
                    router.push(
                        `/publication-review-links?publicationId=${encodeURIComponent(reviewPubId)}&postId=${encodeURIComponent(editData.post.id)}`
                    ),
            })
        }
        const destructiveGroup: MenuItem[] = []
        if (editPostActions.canCancelAllScheduled) {
            const scheduledIds = editPostActions.scheduledPublicationIds
            destructiveGroup.push({
                id: 'cancel-all',
                label: say('post_cancel_all'),
                icon: 'close',
                destructive: true,
                onPress: () =>
                    askBefore(
                        {
                            title: say('post_cancel_all_title', { count: scheduledIds.length }),
                            detail: say('post_cancel_all_description', {
                                count: scheduledIds.length,
                            }),
                            yes: say('post_cancel_all_submit', { count: scheduledIds.length }),
                            no: say('post_cancel_all_keep'),
                        },
                        () => {
                            if (busy || submitting.current) return
                            setBusy(true)
                            setError(null)
                            void cancelPost(client, projectId, editData.post.id, scheduledIds)
                                .then(() => {
                                    invalidateProjectQueries(projectId)
                                    showToast(
                                        say('post_cancel_all_done', { count: scheduledIds.length }),
                                        {
                                            label: say('publication_restore'),
                                            run: () =>
                                                void restorePublications(
                                                    client,
                                                    projectId,
                                                    scheduledIds
                                                )
                                                    .then(() => {
                                                        invalidateProjectQueries(projectId)
                                                        showToast(say('publication_restored'))
                                                    })
                                                    .catch(() => showToast(t('pub_action_failed'))),
                                        }
                                    )
                                    setLeaving('created')
                                })
                                .catch(caught => {
                                    if (isAuthenticationError(caught)) void expireSession()
                                    else setError(t('pub_action_failed'))
                                })
                                .finally(() => setBusy(false))
                        }
                    ),
            })
        }
        if (editPostActions.canDeletePost) {
            const publishedIds = editPostActions.publishedPublicationIds
            const scheduledIds = editData.allPublications
                .filter(pub => stopsWithPost(pub.state))
                .map(pub => pub.id)
            destructiveGroup.push({
                id: 'delete-post',
                label: say('post_move_to_trash'),
                icon: 'trash',
                destructive: true,
                onPress: () =>
                    askBefore(
                        {
                            title: say('post_delete_title'),
                            detail: postDeletionDetail(
                                editData.allPublications.map(({ state, channelId }) => ({
                                    state,
                                    channelName:
                                        channels?.find(({ id }) => id === channelId)?.name ?? '',
                                })),
                                publishedIds.length,
                                say
                            ),
                            yes: say('post_delete_submit'),
                            no: say('common_cancel'),
                        },
                        () => {
                            if (busy || submitting.current) return
                            setBusy(true)
                            setError(null)
                            const targetPost = editData.post.id
                            void deletePost(client, projectId, targetPost, publishedIds)
                                .then(() => {
                                    invalidateProjectQueries(projectId)
                                    showToast(say('post_delete_done'), {
                                        label: say('common_undo'),
                                        run: () =>
                                            void undoPostDeletion(
                                                client,
                                                projectId,
                                                targetPost,
                                                scheduledIds
                                            )
                                                .then(message => {
                                                    invalidateProjectQueries(projectId)
                                                    showToast(say(message))
                                                })
                                                .catch(() => showToast(t('pub_action_failed'))),
                                    })
                                    setLeaving('created')
                                })
                                .catch(caught => {
                                    if (isAuthenticationError(caught)) void expireSession()
                                    else setError(t('pub_action_failed'))
                                })
                                .finally(() => setBusy(false))
                        }
                    ),
            })
        }
        return [postGroup, destructiveGroup].filter(group => group.length > 0)
    }, [
        busy,
        client,
        editData,
        editPostActions,
        editing,
        expireSession,
        locale,
        projectId,
        router,
        say,
        t,
    ])

    const scheduled = mode === 'later'
    const tightest = tightestFor(text)
    const textCount = tightest?.count(text) ?? countGraphemes(text)
    const textLimit = tightest?.limit ?? null
    const counterState = characterCounterState(textCount, textLimit)
    const counterColor = counterState === 'over' ? theme.danger : theme.muted
    const counterText = formatCharacterCounter(textCount, textLimit, locale)
    const textEditable = composeTextEditable({
        draftLoaded,
        busy,
        leaving: leaving !== null,
        created: createdPublicationIdsRef.current !== null,
    })
    const submitDisabled =
        busy ||
        importingDrive ||
        selected.size === 0 ||
        emptyChannels.length > 0 ||
        anyOver ||
        fieldJumps.length > 0
    const primaryAction = composePrimaryAction(scheduled)
    const titleVisible =
        (showTitle || title.length > 0) && !(selected.size === 1 && activeChannelHasHeadline)

    if (!draftLoaded || (editing && !editLoaded)) {
        return (
            <Screen>
                <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                    <LoadingRow label={t('common_loading')} />
                </View>
            </Screen>
        )
    }

    if (editing && editFailed) {
        return (
            <Screen>
                <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
                    <ErrorBanner
                        message={t('compose_edit_load_failed')}
                        onRetry={() => {
                            setEditFailed(false)
                            setEditLoaded(false)
                            setEditAttempt(current => current + 1)
                        }}
                    />
                </View>
            </Screen>
        )
    }

    const toolbarButtonStyle = {
        width: 44,
        height: 44,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        borderRadius: RADIUS,
    }

    /** What the text on screen may carry: that of its channel, or of all when they agree. */
    const kinds = new Set(
        (channelId === null ? [...selected] : [channelId]).map(id => editorKind(profiles.get(id)))
    )
    const textKind = kinds.size === 1 ? [...kinds][0]! : 'plain'
    const formatting = formatOpen && textKind !== 'plain'
    const formatAt = bodySelection ?? { start: text.length, end: text.length }
    function takeFormatted(next: FormattedText) {
        setText(next.text)
        setBodySelection(next.selection)
    }

    const formatTools = (
        <>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={say('common_close')}
                onPress={() => setFormatOpen(false)}
                style={({ pressed }) => ({ ...toolbarButtonStyle, opacity: pressed ? 0.75 : 1 })}>
                <SolarIcon name="close" color={theme.muted} size={20} />
            </Pressable>
            {formatsOf[textKind].map(format => (
                <Pressable
                    key={format}
                    accessibilityRole="button"
                    accessibilityLabel={say(formatLabels[format])}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => takeFormatted(applyFormat(text, formatAt, format))}
                    style={({ pressed }) => ({
                        ...toolbarButtonStyle,
                        opacity: busy ? 0.45 : 1,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    {format === 'bold' || format === 'italic' || format === 'list' ? (
                        <SolarIcon name={format} color={theme.ink} size={20} />
                    ) : (
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 15,
                                ...(format === 'underline'
                                    ? { textDecorationLine: 'underline' as const }
                                    : {}),
                            }}>
                            {{ heading: 'H2', underline: 'U', spoiler: '||' }[format]}
                        </Text>
                    )}
                </Pressable>
            ))}
            {textKind === 'article' ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('editor_link_address')}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() =>
                        askName(
                            {
                                title: say('editor_link_address'),
                                value: '',
                                placeholder: 'https://',
                                maxLength: 2000,
                                keyboardType: 'url',
                                validate: typed =>
                                    linkAddress(typed) === null ? say('editor_link_invalid') : null,
                                yes: say('common_add'),
                                no: t('common_cancel'),
                            },
                            typed => takeFormatted(applyLink(text, formatAt, linkAddress(typed)!))
                        )
                    }
                    style={({ pressed }) => ({
                        ...toolbarButtonStyle,
                        opacity: busy ? 0.45 : 1,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    <SolarIcon name="link" color={theme.ink} size={20} />
                </Pressable>
            ) : null}
        </>
    )

    const toolbar = (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                paddingHorizontal: 12,
                paddingTop: 10,
                // This screen sits on the stack with no tab bar below it, so
                // the toolbar owns the bottom safe-area inset itself.
                paddingBottom: 10 + (keyboardOpen ? 0 : insets.bottom),
                borderTopWidth: 1,
                borderTopColor: theme.border,
                backgroundColor: theme.surface,
            }}>
            {/* Icon tools scroll sideways on narrow screens so the primary
                action always fits (Arabic labels are wider). */}
            <ScrollView
                horizontal
                keyboardShouldPersistTaps="handled"
                showsHorizontalScrollIndicator={false}
                style={{ flex: 1 }}
                contentContainerStyle={{ alignItems: 'center' }}>
                {formatting ? (
                    formatTools
                ) : (
                    <>
                        {driveState?.status === 'waiting' ? (
                            <Text style={{ color: theme.muted, fontSize: 13 }}>
                                {say('media_drive_waiting_message')}
                            </Text>
                        ) : driveState?.status === 'copying' ? (
                            <Text style={{ color: theme.muted, fontSize: 13 }}>
                                {say('media_drive_copying_label')}
                            </Text>
                        ) : null}
                        {textKind === 'plain' ? null : (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('compose_format')}
                                onPress={() => setFormatOpen(true)}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: pressed ? 0.75 : 1,
                                })}>
                                <SolarIcon name="text" color={theme.ink} size={20} />
                            </Pressable>
                        )}
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('media_add')}
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            hitSlop={6}
                            onPress={() => void pickMedia()}
                            style={({ pressed }) => ({
                                ...toolbarButtonStyle,
                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <SolarIcon name="gallery" color={theme.ink} size={20} />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('media_webcam_title')}
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            onPress={() => void takePhoto()}
                            style={({ pressed }) => ({
                                ...toolbarButtonStyle,
                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <SolarIcon name="camera" color={theme.ink} size={20} />
                        </Pressable>
                        {driveAvailable ? (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={say('media_source_google_drive_label')}
                                accessibilityState={{ disabled: busy || importingDrive }}
                                disabled={busy || importingDrive}
                                hitSlop={6}
                                onPress={() => void importFromDrive()}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: busy || importingDrive ? 0.45 : pressed ? 0.75 : 1,
                                })}>
                                <SolarIcon name="folder" color={theme.ink} size={20} />
                            </Pressable>
                        ) : null}
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('media_from_library')}
                            accessibilityState={{ disabled: busy }}
                            disabled={busy}
                            hitSlop={6}
                            onPress={() => setLibraryOpen(true)}
                            style={({ pressed }) => ({
                                ...toolbarButtonStyle,
                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <SolarIcon name="layers" color={theme.ink} size={20} />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('publication_new_preview')}
                            accessibilityState={{ disabled: selected.size === 0 }}
                            disabled={selected.size === 0}
                            onPress={() => {
                                Keyboard.dismiss()
                                setPreviewOpen(true)
                            }}
                            style={({ pressed }) => ({
                                ...toolbarButtonStyle,
                                opacity: selected.size === 0 ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <SolarIcon name="eye" color={theme.ink} size={20} />
                        </Pressable>
                        {gifsAvailable ? (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={say('publication_gif_insert')}
                                accessibilityState={{ disabled: busy }}
                                disabled={busy}
                                onPress={() => {
                                    Keyboard.dismiss()
                                    setGifsOpen(true)
                                }}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                                })}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 13,
                                        letterSpacing: 0.4,
                                    }}>
                                    {say('publication_gif_tab')}
                                </Text>
                            </Pressable>
                        ) : null}
                        {helpOffered ? (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={say('composer_assist_spark_label')}
                                accessibilityState={{ disabled: busy || text.trim() === '' }}
                                disabled={busy || text.trim() === ''}
                                onPress={() => {
                                    Keyboard.dismiss()
                                    setHelpOpen(true)
                                }}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: busy || text.trim() === '' ? 0.45 : pressed ? 0.75 : 1,
                                })}>
                                <SolarIcon name="magicWand" color={theme.ink} size={20} />
                            </Pressable>
                        ) : null}
                        {emojiSets.length === 0 ? null : (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={say('publication_emoji_insert')}
                                accessibilityState={{ disabled: busy }}
                                disabled={busy}
                                onPress={() => setEmojisOpen(true)}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                                })}>
                                <SolarIcon name="smile" color={theme.ink} size={20} />
                            </Pressable>
                        )}
                        {projectSignatures.length === 0 ? null : (
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('compose_signatures_title')}
                                accessibilityState={{
                                    disabled: busy,
                                }}
                                disabled={busy}
                                hitSlop={6}
                                onPress={() => setSignaturesOpen(true)}
                                style={({ pressed }) => ({
                                    ...toolbarButtonStyle,
                                    opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                                })}>
                                <SolarIcon name="pen" color={theme.ink} size={20} />
                            </Pressable>
                        )}
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('compose_more_label')}
                            accessibilityState={{
                                disabled: busy,
                                selected: effectiveSelectedTagIds.length > 0,
                            }}
                            disabled={busy}
                            hitSlop={6}
                            onPress={() => setMoreOpen(true)}
                            style={({ pressed }) => ({
                                ...toolbarButtonStyle,
                                backgroundColor:
                                    effectiveSelectedTagIds.length > 0
                                        ? theme.selected
                                        : 'transparent',
                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <SolarIcon name="dots" color={theme.ink} size={20} />
                        </Pressable>
                    </>
                )}
            </ScrollView>
            <Text
                accessibilityLabel={counterText}
                style={{
                    color: counterColor,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                    fontVariant: ['tabular-nums'],
                    minWidth: 36,
                }}>
                {counterText}
            </Text>
        </View>
    )

    return (
        <Screen>
            {/* Compose is its own stack route, so it carries its own header
                and top inset instead of the shell's top bar. */}
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    minHeight: 52,
                    paddingTop: insets.top,
                    paddingHorizontal: 4,
                    backgroundColor: theme.background,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={requestClose}
                    hitSlop={4}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: RADIUS,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name="close" color={theme.ink} size={22} />
                </Pressable>
                {/* When it goes out, then the one act that says so. */}
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                        scheduleSummary === null
                            ? t('schedule_label')
                            : `${t('pub_scheduled_for')}: ${scheduleSummary}`
                    }
                    accessibilityState={{ disabled: busy, selected: scheduled }}
                    disabled={busy}
                    onPress={openSchedule}
                    style={({ pressed }) => ({
                        flexShrink: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        minHeight: 48,
                        marginStart: 'auto',
                        paddingHorizontal: 12,
                        opacity: busy ? 0.45 : pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={scheduled ? 'calendarCheck' : 'calendar'}
                        color={scheduled ? theme.ink : theme.muted}
                        size={20}
                    />
                    <Text
                        numberOfLines={1}
                        style={{
                            flexShrink: 1,
                            color: scheduled ? theme.ink : theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {scheduleSummary ?? t('schedule_label')}
                    </Text>
                </Pressable>
                <ButtonGroup style={{ flexShrink: 0, marginEnd: 8 }}>
                    <ActionButton
                        testID="compose-primary-action"
                        label={
                            !editing && primaryAction === 'publish'
                                ? t('compose_schedule_submit')
                                : say('common_save')
                        }
                        disabled={submitDisabled}
                        loading={busy}
                        onPress={() => void submit(primaryAction)}
                    />
                    {editMenuGroups.length > 0 ? (
                        <Menu label={t('pub_more_actions')} groups={editMenuGroups} disabled={busy}>
                            <IconButtonFace icon="dots" disabled={busy} />
                        </Menu>
                    ) : null}
                </ButtonGroup>
            </View>
            {/* The docked toolbar lives inside the avoiding view, so it rides
                above the keyboard and the text scrolls over what is left. */}
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View style={{ flex: 1 }}>
                    <ScrollView
                        ref={scrollRef}
                        contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 20 }}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}>
                        {sharedDraft.choice !== null ? (
                            <View
                                style={{
                                    gap: 4,
                                    paddingHorizontal: 12,
                                    paddingTop: 12,
                                    paddingBottom: 4,
                                    borderRadius: RADIUS,
                                    borderCurve: 'continuous',
                                    backgroundColor: theme.recessed,
                                }}>
                                <Text
                                    accessibilityLiveRegion="polite"
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 14,
                                        lineHeight: 19,
                                    }}>
                                    {t('compose_draft_both_changed')}
                                </Text>
                                {otherWords === '' ? null : (
                                    <Text
                                        numberOfLines={3}
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 14,
                                            lineHeight: 19,
                                            ...contentTextStyle(otherWords),
                                        }}>
                                        {otherWords}
                                    </Text>
                                )}
                                <View style={{ flexDirection: 'row', gap: 20 }}>
                                    <TextAction
                                        icon="check"
                                        label={t('compose_draft_keep_mine')}
                                        onPress={sharedDraft.keepMine}
                                    />
                                    <TextAction
                                        icon="restart"
                                        label={t('compose_draft_take_other')}
                                        onPress={sharedDraft.takeOther}
                                    />
                                </View>
                            </View>
                        ) : restored ? (
                            <View
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 8,
                                    paddingHorizontal: 12,
                                    paddingVertical: 2,
                                    borderRadius: RADIUS,
                                    borderCurve: 'continuous',
                                    backgroundColor: theme.recessed,
                                }}>
                                <Text
                                    accessibilityLiveRegion="polite"
                                    style={{
                                        flex: 1,
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 14,
                                        lineHeight: 19,
                                    }}>
                                    {t('compose_restored')}
                                </Text>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t('common_discard')}
                                    hitSlop={8}
                                    onPress={discardRestored}
                                    style={({ pressed }) => ({
                                        minHeight: 44,
                                        justifyContent: 'center',
                                        paddingHorizontal: 8,
                                        borderRadius: RADIUS,
                                        opacity: pressed ? 0.6 : 1,
                                    })}>
                                    <Text
                                        style={{
                                            color: theme.danger,
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 14,
                                        }}>
                                        {t('common_discard')}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : null}
                        <View style={{ gap: 8 }}>
                            {catalog.isLoading ? <LoadingRow label={t('common_loading')} /> : null}
                            <ScrollView
                                horizontal
                                keyboardShouldPersistTaps="handled"
                                showsHorizontalScrollIndicator={false}
                                style={{ marginHorizontal: -16 }}
                                contentContainerStyle={{
                                    gap: 6,
                                    paddingHorizontal: 16,
                                    alignItems: 'flex-start',
                                }}>
                                {(channels ?? []).map(channel => {
                                    const isSelected = selected.has(channel.id)
                                    return (
                                        <Pressable
                                            key={channel.id}
                                            accessibilityRole="checkbox"
                                            accessibilityLabel={channel.name}
                                            disabled={!textEditable}
                                            accessibilityState={{
                                                checked: isSelected,
                                                disabled: !textEditable,
                                            }}
                                            onPress={() => toggleChannel(channel.id)}
                                            style={({ pressed }) => ({
                                                width: 76,
                                                minHeight: 44,
                                                alignItems: 'center',
                                                opacity: isSelected
                                                    ? pressed
                                                        ? 0.85
                                                        : 1
                                                    : pressed
                                                      ? 0.55
                                                      : 0.4,
                                            })}>
                                            <View
                                                style={{
                                                    padding: 2,
                                                    borderWidth: 2,
                                                    borderColor: isSelected
                                                        ? theme.accent
                                                        : 'transparent',
                                                    borderRadius: RADIUS,
                                                }}>
                                                <ChannelAvatar
                                                    name={channel.name}
                                                    imageSource={channelAvatarSource({
                                                        channelId: channel.id,
                                                        imageUrl: channelImageUrl(channel),
                                                        serverUrl: connection?.serverUrl ?? null,
                                                        credentials:
                                                            connection?.credentials ?? null,
                                                    })}
                                                    profileId={channel.profileId}
                                                    size={40}
                                                    showBadge
                                                    backgroundColor={theme.recessed}
                                                    foregroundColor={theme.ink}
                                                />
                                            </View>
                                            {/* Channels of one brand share its initials: the name
                                                tells them apart before the post goes out. */}
                                            <Text
                                                numberOfLines={2}
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(500, locale),
                                                    fontSize: 11,
                                                    lineHeight: 14,
                                                    marginTop: 4,
                                                    textAlign: 'center',
                                                }}>
                                                {channel.name}
                                            </Text>
                                            {needsAttention.has(channel.id) ? (
                                                <Text
                                                    numberOfLines={1}
                                                    style={{
                                                        color: theme.muted,
                                                        fontFamily: fontFor(500, locale),
                                                        fontSize: 10,
                                                        marginTop: 2,
                                                    }}>
                                                    {t('channels_needs_attention')}
                                                </Text>
                                            ) : null}
                                        </Pressable>
                                    )
                                })}
                            </ScrollView>
                        </View>

                        {selected.size > 1 ? (
                            <ChannelTabs
                                inset={16}
                                selected={scopeId ?? EVERY_CHANNEL}
                                disabled={!textEditable}
                                tabs={[
                                    {
                                        id: EVERY_CHANNEL,
                                        label: say('publication_new_shared_content'),
                                    },
                                    ...(channels ?? [])
                                        .filter(channel => selected.has(channel.id))
                                        .map(channel => {
                                            const own = versionOf(versions, channel.id)
                                            const over = channelIsOver(
                                                sharedText,
                                                own,
                                                rules.get(channel.id)
                                            )
                                            const hasFieldIssues =
                                                (channelFieldStates.get(channel.id)?.issues
                                                    .length ?? 0) > 0
                                            const hasCustomFields =
                                                own.fields !== undefined &&
                                                Object.keys(own.fields).length > 0
                                            return {
                                                id: channel.id,
                                                label: channel.name,
                                                profileId: channel.profileId,
                                                ...(over
                                                    ? {
                                                          tone: 'danger' as const,
                                                          note: t('compose_text_too_long'),
                                                      }
                                                    : hasFieldIssues
                                                      ? {
                                                            tone: 'danger' as const,
                                                            note: say('builder_required'),
                                                        }
                                                      : own.text !== null ||
                                                          own.thread.length > 0 ||
                                                          hasCustomFields
                                                        ? {
                                                              tone: 'quiet' as const,
                                                              note: say(
                                                                  'composer_channel_own_text'
                                                              ),
                                                          }
                                                        : {}),
                                            }
                                        }),
                                ]}
                                onSelect={id => {
                                    setBodySelection(undefined)
                                    setScope(id)
                                }}
                            />
                        ) : null}

                        <View style={{ gap: 12 }}>
                            {titleVisible && scopeId === null ? (
                                <TextInput
                                    testID="compose-title"
                                    accessibilityLabel={t('compose_title_label')}
                                    value={title}
                                    onChangeText={setTitle}
                                    editable={textEditable}
                                    placeholder={t('compose_title_label')}
                                    placeholderTextColor={theme.muted}
                                    autoCapitalize="sentences"
                                    autoCorrect={false}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 20,
                                        minHeight: 44,
                                        paddingVertical: 4,
                                        ...contentTextStyle(
                                            title.length > 0 ? title : t('compose_title_label')
                                        ),
                                    }}
                                />
                            ) : null}
                            <TextInput
                                testID="compose-text"
                                accessibilityLabel={t('compose_text_label')}
                                value={text}
                                onChangeText={setText}
                                editable={textEditable}
                                selection={bodySelection}
                                onFocus={() => setReplyCaret(null)}
                                onSelectionChange={event =>
                                    setBodySelection(event.nativeEvent.selection)
                                }
                                placeholder={t('compose_placeholder_text')}
                                placeholderTextColor={theme.muted}
                                multiline
                                autoCapitalize="sentences"
                                autoCorrect={false}
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 17,
                                    lineHeight: 24,
                                    minHeight: 168,
                                    textAlignVertical: 'top',
                                    paddingVertical: 4,
                                    ...contentTextStyle(
                                        text.length > 0 ? text : t('compose_placeholder_text')
                                    ),
                                }}
                            />
                            {version === null ? null : (
                                <ThreadMessages
                                    messages={version.thread}
                                    measure={activeRules?.measure ?? null}
                                    disabled={!textEditable}
                                    placed={
                                        replyCaret?.placed === true
                                            ? { index: replyCaret.index, caret: replyCaret.start }
                                            : null
                                    }
                                    onCaret={(index, selection) =>
                                        setReplyCaret({ index, ...selection, placed: false })
                                    }
                                    onChange={thread => changeVersion({ thread })}
                                />
                            )}
                            {splits.length > 0 ? (
                                <View style={{ gap: 4 }}>
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                        }}>
                                        {channelId === null
                                            ? (channels ?? [])
                                                  .filter(({ id }) => overflowing.includes(id))
                                                  .map(({ name }) => name)
                                                  .join(', ')
                                            : say('thread_overflow_hint')}
                                    </Text>
                                    <TextAction
                                        icon="layers"
                                        label={say('thread_overflow_action')}
                                        disabled={!textEditable}
                                        strong
                                        onPress={splitTexts}
                                    />
                                </View>
                            ) : null}
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 }}>
                                {activeRules?.takesThread === true &&
                                version !== null &&
                                version.thread.length < MAX_THREAD_MESSAGES - 1 &&
                                version.thread.at(-1) !== '' &&
                                text.trim() !== '' ? (
                                    <TextAction
                                        icon="plus"
                                        label={say('thread_add')}
                                        disabled={!textEditable}
                                        onPress={() =>
                                            changeVersion({ thread: [...version.thread, ''] })
                                        }
                                    />
                                ) : null}
                                {title.length === 0 &&
                                scopeId === null &&
                                !(selected.size === 1 && activeChannelHasHeadline) ? (
                                    <TextAction
                                        icon="pen"
                                        label={
                                            showTitle
                                                ? t('compose_hide_title')
                                                : t('compose_add_title')
                                        }
                                        onPress={() => setShowTitle(current => !current)}
                                    />
                                ) : null}
                                {scopeId !== null && version !== null && version.text !== null ? (
                                    <TextAction
                                        icon="history"
                                        label={say('channel_reset_to_post_text')}
                                        disabled={!textEditable}
                                        onPress={() => changeVersion({ text: null })}
                                    />
                                ) : null}
                            </View>
                        </View>

                        {shownMedia.length > 0 || gif !== null || mediaScope !== null ? (
                            <View
                                onLayout={event => {
                                    mediaSectionYRef.current = event.nativeEvent.layout.y
                                }}>
                                <ComposeMediaStrip
                                    items={shownMedia}
                                    altState={stripAltState}
                                    activeKey={activeMediaKey}
                                    onSelectKey={setActiveMediaKey}
                                    onChangeAltText={changeMediaAltText}
                                    onMove={moveMedia}
                                    onEdit={item =>
                                        void (item.kind === 'picked'
                                            ? editPicked(item.file)
                                            : editAttached(item.attachment))
                                    }
                                    onRemove={removeMedia}
                                    helpOffered={helpOffered}
                                    generatingKey={generatingAltKey}
                                    generateErrorKey={generateAltErrorKey}
                                    onGenerateAltText={item => void generateAltTextForItem(item)}
                                    busy={!textEditable}
                                    serverUrl={connection?.serverUrl ?? null}
                                    credentials={connection?.credentials ?? null}
                                    projectId={projectId}
                                    uploadStatus={uploadStatus}
                                />
                                {mediaScope !== null && mediaScope in channelMedia.own ? (
                                    <TextAction
                                        icon="history"
                                        label={t('compose_use_post_media')}
                                        disabled={!textEditable}
                                        onPress={() =>
                                            dropUnused(withoutOwnMedia(channelMedia, mediaScope))
                                        }
                                    />
                                ) : null}
                                {gif === null ? null : (
                                    <GifTile
                                        gif={gif}
                                        disabled={!textEditable}
                                        onRemove={() => setGif(null)}
                                    />
                                )}
                            </View>
                        ) : null}

                        {channelId !== null &&
                        activeChannelFields !== null &&
                        activeChannelFields.fields.length > 0 ? (
                            <View
                                onLayout={event => {
                                    fieldsSectionYRef.current = event.nativeEvent.layout.y
                                }}
                                style={{
                                    paddingTop: 12,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                <ChannelFields
                                    builtIn={activeChannelFields.builtIn}
                                    channelId={channelId}
                                    fields={activeChannelFields.fields}
                                    target={activeChannelFields.target}
                                    issues={activeChannelFields.issues}
                                    sourceText={text}
                                    mediaCount={shownMedia.length}
                                    libraryAssetIds={shownMedia.flatMap(item =>
                                        item.kind === 'library' ? [item.attachment.assetId] : []
                                    )}
                                    consentMediaId={consentMediaId}
                                    disabled={!textEditable}
                                    onChangeField={changeChannelField}
                                    onFieldLayout={(path, y) => {
                                        fieldOffsetsRef.current.set(path, y)
                                    }}
                                />
                            </View>
                        ) : null}

                        {editConflict ? (
                            <ErrorBanner
                                message={t('compose_changed_elsewhere')}
                                onRetry={() => {
                                    setEditConflict(false)
                                    setEditLoaded(false)
                                    setEditAttempt(current => current + 1)
                                }}
                            />
                        ) : error !== null ? (
                            <ErrorBanner message={error} />
                        ) : null}
                        {permissionSettingsNeeded && !isWeb ? (
                            <ActionButton
                                label={t('media_open_settings')}
                                variant="secondary"
                                onPress={() => void Linking.openSettings()}
                            />
                        ) : null}
                        {error === null && loadError !== null ? (
                            <ErrorBanner
                                message={loadError}
                                onRetry={() => void catalog.refresh()}
                            />
                        ) : null}
                        {cadence !== null ? (
                            <CadenceConfirm
                                warnings={cadence.conflict.warnings}
                                busy={busy}
                                onConfirm={() => void confirmCadence()}
                                onCancel={() => {
                                    setCadence(null)
                                    // The text was saved before the time was refused.
                                    if (editing) setEditAttempt(current => current + 1)
                                }}
                            />
                        ) : null}
                    </ScrollView>

                    <MissingFieldsNotice items={fieldJumps} />
                    <WordSuggestions
                        query={wordQuery}
                        mentionChannelId={mentionChannelId}
                        emojiSets={emojiSets}
                        onChoose={chosen => {
                            if (wordQuery !== null)
                                write(completeWord(written.text, written.start, wordQuery, chosen))
                        }}
                    />
                    {toolbar}
                </View>
            </KeyboardAvoidingView>

            <BottomSheet
                visible={scheduleOpen}
                onClose={() => setScheduleOpen(false)}
                title={t('schedule_label')}>
                <FreeSlotButton
                    chosen={draftCivil}
                    channelIds={chosenChannels
                        .map(({ id }) => id)
                        .filter(id => draftPlans[id]?.civil === undefined)}
                    disabled={busy}
                    onPick={instant => setDraftCivil(civilFromTimestamp(instant, projectTimeZone))}
                />
                <DateTimePickerFields civil={draftCivil} onChange={setDraftCivil} disabled={busy} />
                <BestTimeLine
                    channelIds={(channels ?? [])
                        .map(channel => channel.id)
                        .filter(id => selected.has(id))}
                    disabled={busy}
                    onPick={instant => {
                        setDraftCivil(civilFromTimestamp(instant, projectTimeZone))
                    }}
                />
                {automaticSelected.length === 0 ? null : (
                    <View style={{ gap: 6 }}>
                        <Segmented<Delivery>
                            label={say('publication_new_default_delivery')}
                            value={byHand ? 'manual' : 'automatic'}
                            options={[
                                {
                                    value: 'automatic',
                                    label: say('publication_new_automatic_publication'),
                                },
                                {
                                    value: 'manual',
                                    label: say('publication_new_manual_publication'),
                                },
                            ]}
                            onChange={value => setByHand(value === 'manual')}
                        />
                    </View>
                )}
                {!byHand && handSelected.length > 0 && chosenChannels.length === 1 ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 19,
                        }}>
                        {`${say('publication_new_manual_publication')}: ${formatList(
                            locale,
                            handSelected.map(({ name }) => name)
                        )}`}
                    </Text>
                ) : null}
                {chosenChannels.length > 1 ? (
                    <ChannelPlanRows
                        channels={chosenChannels.map(channel => ({
                            id: channel.id,
                            name: channel.name,
                            automatic: automatic.has(channel.id),
                            icon: (
                                <ChannelAvatar
                                    name={channel.name}
                                    imageSource={channelAvatarSource({
                                        channelId: channel.id,
                                        imageUrl: channelImageUrl(channel),
                                        serverUrl: connection?.serverUrl ?? null,
                                        credentials: connection?.credentials ?? null,
                                    })}
                                    profileId={channel.profileId}
                                    size={36}
                                    showBadge
                                    backgroundColor={theme.recessed}
                                    foregroundColor={theme.ink}
                                />
                            ),
                        }))}
                        plans={draftPlans}
                        shared={draftCivil}
                        delivery={byHand ? 'manual' : 'automatic'}
                        disabled={busy}
                        onChange={setDraftPlans}
                    />
                ) : null}
                <ActionButton label={t('picker_done')} onPress={confirmSchedule} />
                {editing ? null : (
                    <>
                        <ActionButton
                            label={t('schedule_now')}
                            variant="secondary"
                            disabled={submitDisabled}
                            onPress={publishNow}
                        />
                        {scheduled ? (
                            <ActionButton
                                label={t('compose_clear_schedule')}
                                variant="ghost"
                                onPress={clearSchedule}
                            />
                        ) : null}
                    </>
                )}
            </BottomSheet>

            <WritingHelpSheet
                visible={helpOpen}
                onClose={() => setHelpOpen(false)}
                subject={{
                    scope:
                        channelId === null || activeChannelName === undefined
                            ? { kind: 'shared' }
                            : {
                                  kind: 'channel',
                                  targetId: channelId,
                                  channelId,
                                  channelName: activeChannelName,
                              },
                    text,
                    ...(helpSelection === null ? {} : { selection: helpSelection }),
                    ...(helpChannels.length === 0 ? {} : { channels: helpChannels }),
                }}
                canAdapt={channelId === null && helpChannels.length > 1 && helpSelection === null}
                onAccept={takeWording}
                onAcceptVersions={takeVersions}
                {...(connection?.credentials.kind === 'cookie'
                    ? { onContinue: continueInAssistant }
                    : {})}
            />

            <GifSheet
                visible={gifsOpen}
                onClose={() => setGifsOpen(false)}
                onChoose={chosen => {
                    setGif(chosen)
                    setGifsOpen(false)
                }}
            />

            <ServerEmojiSheet
                visible={emojisOpen}
                sets={emojiSets}
                onClose={() => setEmojisOpen(false)}
                onChoose={shortcode => {
                    write(insertEmoji(written.text, written, shortcode))
                    setEmojisOpen(false)
                }}
            />

            <PreviewSheet
                emojis={emojiImages}
                visible={previewOpen}
                onClose={() => setPreviewOpen(false)}
                channels={(channels ?? [])
                    .filter(({ id }) => selected.has(id))
                    .map(channel => ({
                        id: channel.id,
                        name: channel.name,
                        profileId: channel.profileId,
                        imageSource: channelAvatarSource({
                            channelId: channel.id,
                            imageUrl: channelImageUrl(channel),
                            serverUrl: connection?.serverUrl ?? null,
                            credentials: connection?.credentials ?? null,
                        }),
                        profile: profiles.get(channel.id),
                        title: rules.get(channel.id)?.takesTitle === true ? title : '',
                        messages: channelMessages(sharedText, versionOf(versions, channel.id)),
                    }))}
                first={channelId}
                pictures={previewPictures}
            />

            <BottomSheet
                visible={signaturesOpen}
                onClose={() => setSignaturesOpen(false)}
                title={t('compose_signatures_title')}>
                {projectSignatures.length === 0 ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            lineHeight: 20,
                        }}>
                        {t('compose_signatures_empty')}
                    </Text>
                ) : (
                    projectSignatures.map(signature => (
                        <Pressable
                            key={signature.id}
                            accessibilityRole="button"
                            accessibilityLabel={signature.text}
                            disabled={busy}
                            onPress={() => insertSignature(signature.text)}
                            style={({ pressed }) => ({
                                minHeight: 44,
                                justifyContent: 'center',
                                gap: 2,
                                paddingVertical: 8,
                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                            })}>
                            <Text
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 15,
                                    lineHeight: 21,
                                    ...contentTextStyle(signature.text),
                                }}>
                                {signature.text}
                            </Text>
                            {signature.isDefault ? (
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 12,
                                    }}>
                                    {t('compose_signatures_default')}
                                </Text>
                            ) : null}
                        </Pressable>
                    ))
                )}
            </BottomSheet>

            <BottomSheet
                visible={moreOpen}
                onClose={() => setMoreOpen(false)}
                title={t('compose_more_label')}>
                <View style={{ gap: 16 }}>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {t('compose_tags_label')}
                    </Text>
                    {projectTags.length === 0 ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {t('compose_tags_empty')}
                        </Text>
                    ) : (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {projectTags
                                .filter(
                                    tag =>
                                        tag.archivedAt === null ||
                                        effectiveSelectedTagIds.includes(tag.id)
                                )
                                .map(tag => {
                                    const checked = effectiveSelectedTagIds.includes(tag.id)
                                    return (
                                        <Pressable
                                            key={tag.id}
                                            accessibilityRole="checkbox"
                                            accessibilityLabel={tag.name}
                                            accessibilityState={{ checked }}
                                            disabled={busy}
                                            onPress={() => toggleTag(tag.id)}
                                            style={({ pressed }) => ({
                                                minHeight: 36,
                                                justifyContent: 'center',
                                                paddingHorizontal: 12,
                                                borderRadius: RADIUS,
                                                backgroundColor: checked
                                                    ? theme.action
                                                    : theme.recessed,
                                                opacity: pressed ? 0.7 : 1,
                                            })}>
                                            <Text
                                                style={{
                                                    color: checked ? theme.actionInk : theme.ink,
                                                    fontFamily: fontFor(
                                                        checked ? 500 : 400,
                                                        locale
                                                    ),
                                                    fontSize: 13,
                                                    ...contentTextStyle(tag.name),
                                                }}>
                                                {tag.name}
                                            </Text>
                                        </Pressable>
                                    )
                                })}
                        </View>
                    )}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <TextInput
                            accessibilityLabel={t('compose_tags_name_placeholder')}
                            value={tagDraftName}
                            onChangeText={setTagDraftName}
                            placeholder={t('compose_tags_name_placeholder')}
                            placeholderTextColor={theme.muted}
                            autoCapitalize="words"
                            autoCorrect={false}
                            editable={!busy && !creatingTag}
                            style={{
                                flex: 1,
                                minHeight: 44,
                                paddingHorizontal: 10,
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 15,
                                backgroundColor: theme.recessed,
                                borderRadius: RADIUS,
                                ...contentTextStyle(
                                    tagDraftName.length > 0
                                        ? tagDraftName
                                        : t('compose_tags_name_placeholder')
                                ),
                            }}
                        />
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('compose_tags_create')}
                            disabled={busy || creatingTag || tagDraftName.trim().length === 0}
                            onPress={() => void createTagFromDraft()}
                            style={({ pressed }) => ({
                                minHeight: 44,
                                justifyContent: 'center',
                                paddingHorizontal: 12,
                                opacity: pressed ? 0.7 : 1,
                            })}>
                            <Text
                                style={{
                                    color: theme.accent,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 15,
                                }}>
                                {t('compose_tags_create')}
                            </Text>
                        </Pressable>
                    </View>
                    {editing || (channelSets.data?.length ?? 0) === 0 ? null : (
                        <View style={{ gap: 8 }}>
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 13,
                                }}>
                                {t('compose_sets_label')}
                            </Text>
                            {(channelSets.data ?? []).map(set => {
                                const setChannelIds = channelIdsForSet(
                                    set,
                                    (channels ?? []).map(channel => channel.id)
                                )
                                return (
                                    <Pressable
                                        key={set.id}
                                        accessibilityRole="button"
                                        accessibilityLabel={set.name}
                                        disabled={setChannelIds.length === 0 || busy}
                                        onPress={() => {
                                            nativeHaptic(() => Haptics.selectionAsync())
                                            setSelected(current => {
                                                const next = new Set(current)
                                                for (const id of setChannelIds) next.add(id)
                                                return next
                                            })
                                            setMoreOpen(false)
                                        }}
                                        style={({ pressed }) => ({
                                            minHeight: 44,
                                            justifyContent: 'center',
                                            paddingVertical: 8,
                                            opacity:
                                                setChannelIds.length === 0
                                                    ? 0.4
                                                    : pressed
                                                      ? 0.75
                                                      : 1,
                                        })}>
                                        <Text
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 15,
                                                ...contentTextStyle(set.name),
                                            }}>
                                            {set.name}
                                        </Text>
                                    </Pressable>
                                )
                            })}
                        </View>
                    )}
                </View>
            </BottomSheet>

            <MediaLibraryPickerSheet
                visible={libraryOpen}
                onClose={() => setLibraryOpen(false)}
                initialSelection={shownMedia.flatMap(item =>
                    item.kind === 'library' ? [item.attachment] : []
                )}
                onConfirm={takeFromLibrary}
            />
        </Screen>
    )
}
