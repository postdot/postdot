import type { AssistantReference } from '@postdot/core'
import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { useQuery } from '@tanstack/react-query'
import {
    Extension,
    Node,
    markInputRule,
    markPasteRule,
    mergeAttributes,
    type JSONContent,
} from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { NodeSelection } from '@tiptap/pm/state'
import {
    EditorContent,
    NodeViewWrapper,
    ReactNodeViewRenderer,
    useEditor,
    type NodeViewProps,
} from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import {
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
    type RefObject,
} from 'react'

import {
    AssistantMediaChip,
    AssistantMentionChip,
    AssistantReferenceIcon,
    assistantReferenceKindLabel,
} from '@/components/assistant-message-parts'
import { api, formatApiError } from '@/lib/api'
import {
    ASSISTANT_MEDIA_NODE,
    ASSISTANT_MENTION_NODE,
    assistantComposerBoldInputRegex,
    assistantComposerBoldPasteRegex,
    assistantComposerItalicInputRegex,
    assistantComposerItalicPasteRegex,
    assistantComposerStrikeInputRegex,
    assistantComposerStrikePasteRegex,
    detectMentionTrigger,
    hasUploadingAssistantMedia,
    isAssistantComposerDocEmpty,
    isAssistantReferenceKind,
    parseAssistantComposerDoc,
    serializeAssistantComposerDoc,
    settlePendingMediaTransaction,
    shouldPasteClipboardFiles,
    isComposerLinkHref,
    validateComposerMediaFile,
    type AssistantPendingUpload,
} from '@/lib/assistant-composer-doc'
import {
    detectAssistantSlashQuery,
    filterSlashCommands,
    type AssistantSlashCommand,
} from '@/lib/assistant-slash-commands'
import { formatBytes } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { MediaVerificationError } from '@/lib/media-errors'
import {
    defaultPostdotMediaUploadPolicy,
    uploadPostdotMediaFile,
    type PostdotMediaUploadPolicy,
} from '@/lib/postdot-media-upload'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'

export interface AssistantComposerHandle {
    readonly insertText: (text: string) => void
    readonly insertMedia: (items: readonly AssistantReference[]) => void
    readonly uploadFiles: (files: readonly File[]) => void
    readonly insertMentionTrigger: () => void
    readonly focus: () => void
}

function MentionNodeView({ node, selected }: NodeViewProps) {
    const kind = isAssistantReferenceKind(node.attrs.kind) ? node.attrs.kind : 'post'
    const title = typeof node.attrs.title === 'string' ? node.attrs.title : kind
    return (
        <NodeViewWrapper as="span" className="inline">
            <AssistantMentionChip kind={kind} title={title} selected={selected} />
        </NodeViewWrapper>
    )
}

function MediaNodeView({ node, selected, deleteNode }: NodeViewProps) {
    const projectId = typeof node.attrs.projectId === 'string' ? node.attrs.projectId : ''
    const id = typeof node.attrs.id === 'string' ? node.attrs.id : ''
    const title = typeof node.attrs.title === 'string' ? node.attrs.title : 'media'
    const uploading = node.attrs.uploading === true
    const previewUrl = typeof node.attrs.previewUrl === 'string' ? node.attrs.previewUrl : null
    return (
        <NodeViewWrapper as="span" className="inline">
            <AssistantMediaChip
                projectId={projectId}
                id={id}
                title={title}
                uploading={uploading}
                previewUrl={previewUrl}
                selected={selected}
                variant="composer"
                onRemove={deleteNode}
            />
        </NodeViewWrapper>
    )
}

const AssistantMentionNode = Node.create({
    name: ASSISTANT_MENTION_NODE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,

    addAttributes() {
        return {
            kind: { default: 'post' },
            projectId: { default: '' },
            id: { default: '' },
            title: { default: '' },
        }
    },

    parseHTML() {
        return [
            {
                tag: 'span[data-assistant-mention]',
                getAttrs: element => {
                    if (!(element instanceof HTMLElement)) return false
                    const kind = element.getAttribute('data-kind')
                    const projectId = element.getAttribute('data-project-id')
                    const id = element.getAttribute('data-id')
                    const title = element.getAttribute('data-title')
                    if (!isAssistantReferenceKind(kind) || !projectId || !id) return false
                    return { kind, projectId, id, title: title ?? kind }
                },
            },
        ]
    },

    renderHTML({ node }) {
        const attrs = node.attrs as {
            kind: string
            projectId: string
            id: string
            title: string
        }
        return [
            'span',
            mergeAttributes({
                'data-assistant-mention': 'true',
                'data-kind': attrs.kind,
                'data-project-id': attrs.projectId,
                'data-id': attrs.id,
                'data-title': attrs.title,
            }),
            `@${attrs.title}`,
        ]
    },

    renderText({ node }) {
        return `@${String(node.attrs.title ?? '')}`
    },

    addNodeView() {
        return ReactNodeViewRenderer(MentionNodeView)
    },
})

const AssistantMediaNode = Node.create({
    name: ASSISTANT_MEDIA_NODE,
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,

    addAttributes() {
        return {
            projectId: { default: '' },
            id: { default: '' },
            title: { default: '' },
            uploading: { default: false },
            previewUrl: { default: null },
        }
    },

    parseHTML() {
        return [
            {
                tag: 'span[data-assistant-media]',
                getAttrs: element => {
                    if (!(element instanceof HTMLElement)) return false
                    const projectId = element.getAttribute('data-project-id')
                    const id = element.getAttribute('data-id')
                    const title = element.getAttribute('data-title')
                    if (!projectId || !id || id.startsWith('pending-')) return false
                    return {
                        projectId,
                        id,
                        title: title ?? 'media',
                        uploading: false,
                        previewUrl: null,
                    }
                },
            },
        ]
    },

    renderHTML({ node }) {
        const attrs = node.attrs as {
            projectId: string
            id: string
            title: string
            uploading?: boolean
        }
        if (attrs.uploading) return ['span', {}, attrs.title]
        return [
            'span',
            mergeAttributes({
                'data-assistant-media': 'true',
                'data-project-id': attrs.projectId,
                'data-id': attrs.id,
                'data-title': attrs.title,
            }),
            attrs.title,
        ]
    },

    renderText({ node }) {
        return `[${String(node.attrs.title ?? '')}]`
    },

    addNodeView() {
        return ReactNodeViewRenderer(MediaNodeView)
    },
})

/**
 * Bold, italic and strike rules that leave ordinary text alone (see the regexes). StarterKit's own
 * rules for these marks stay off through `enableInputRules` and `enablePasteRules` below.
 */
const AssistantComposerEmphasisRules = Extension.create({
    name: 'assistantComposerEmphasisRules',
    addInputRules() {
        const { bold, italic, strike } = this.editor.schema.marks
        if (!bold || !italic || !strike) return []
        return [
            markInputRule({ find: assistantComposerBoldInputRegex, type: bold }),
            markInputRule({ find: assistantComposerItalicInputRegex, type: italic }),
            markInputRule({ find: assistantComposerStrikeInputRegex, type: strike }),
        ]
    },
    addPasteRules() {
        const { bold, italic, strike } = this.editor.schema.marks
        if (!bold || !italic || !strike) return []
        return [
            markPasteRule({ find: assistantComposerBoldPasteRegex, type: bold }),
            markPasteRule({ find: assistantComposerItalicPasteRegex, type: italic }),
            markPasteRule({ find: assistantComposerStrikePasteRegex, type: strike }),
        ]
    },
})

/** Extensions whose input rules run; headings need `#` and a space, so `#tag` stays text. */
const composerInputRules = [
    'blockquote',
    'bulletList',
    'code',
    'codeBlock',
    'heading',
    'orderedList',
    AssistantComposerEmphasisRules.name,
]
const composerPasteRules = ['code', AssistantComposerEmphasisRules.name]

function mediaContentTypeLabel(contentType: string) {
    const subtype = contentType.split('/', 2)[1]
    return subtype === undefined ? contentType : subtype.toUpperCase()
}

function uploadErrorMessage(caught: unknown): string {
    if (caught instanceof MediaVerificationError) {
        if (caught.detail === null) {
            return caught.code === 'media_verification_failed'
                ? m.media_verification_failed()
                : m.media_verification_failed_code({ code: caught.code })
        }
        return m.media_verification_failed_detail({ code: caught.code, detail: caught.detail })
    }
    if (caught instanceof Error && caught.message === 'media_verification_pending') {
        return m.media_verification_pending()
    }
    return formatApiError(caught)
}

function extractClipboardFiles(data: DataTransfer | null): File[] {
    // Office and browsers add an image rendering to copied text: the text wins.
    if (!data || !shouldPasteClipboardFiles(data)) return []
    const files: File[] = []
    if (data.files && data.files.length > 0) {
        for (const file of Array.from(data.files)) files.push(file)
        return files
    }
    if (data.items) {
        for (const item of Array.from(data.items)) {
            if (item.kind !== 'file') continue
            const file = item.getAsFile()
            if (file) files.push(file)
        }
    }
    return files
}

function isAtomicChipNode(name: string): boolean {
    return name === ASSISTANT_MENTION_NODE || name === ASSISTANT_MEDIA_NODE
}

/** Palette copy per catalog description key, one table as `actionLabels` does in the panel. */
const slashCommandDescriptions: Record<string, () => string> = {
    assistant_slash_command_draft_description: m.assistant_slash_command_draft_description,
    assistant_slash_command_idea_description: m.assistant_slash_command_idea_description,
    assistant_slash_command_adapt_description: m.assistant_slash_command_adapt_description,
    assistant_slash_command_image_description: m.assistant_slash_command_image_description,
    assistant_slash_command_queue_description: m.assistant_slash_command_queue_description,
    assistant_slash_command_schedule_description: m.assistant_slash_command_schedule_description,
    assistant_slash_command_stats_description: m.assistant_slash_command_stats_description,
}

const slashCommandDescription = (command: AssistantSlashCommand) =>
    slashCommandDescriptions[command.descriptionKey]?.() ?? command.name

/**
 * Rich Assistant message composer built on TipTap 3 / ProseMirror.
 *
 * Keyboard semantics (Linear/Notion two-step chip convention):
 * - ArrowLeft / ArrowRight cross atomic mention and image chips as one unit.
 * - First Backspace immediately after a chip selects it (visible selection ring);
 *   second Backspace deletes the entire chip. Delete mirrors this before a chip.
 * - Enter or Ctrl/Cmd+Enter sends when no mention popup is open; Shift+Enter inserts a newline.
 * - Upload placeholders resolve outside the undo history, so Undo never revives an uploading chip.
 * - IME composition never sends early (`event.isComposing || view.composing`).
 */
export function AssistantMentionComposer({
    value,
    projectId,
    imageGenerationEnabled,
    scopeKey,
    onChange,
    onSend,
    onMediaError,
    onUploadingChange,
    composerRef,
    footer,
}: {
    readonly value: string
    readonly projectId: string | null
    /** The Assistant image generation Labs feature: it gates the `/image` slash command. */
    readonly imageGenerationEnabled?: boolean
    /** The conversation the draft belongs to: changing it cancels running uploads. */
    readonly scopeKey?: string
    readonly onChange: (value: string) => void
    readonly onSend: () => void
    readonly onMediaError?: (message: string | undefined) => void
    readonly onUploadingChange?: (uploading: boolean) => void
    readonly composerRef?: RefObject<AssistantComposerHandle | null>
    readonly footer?: ReactNode
}) {
    const { locale } = useLanguage()
    const listId = useId()
    const slashListId = useId()
    const lastEmitted = useRef(value)
    const lastSelection = useRef<{ from: number; to: number } | null>(null)
    const [trigger, setTrigger] = useState<{
        readonly query: string
        readonly from: number
        readonly to: number
    } | null>(null)
    const [dismissed, setDismissed] = useState(false)
    const [active, setActive] = useState(0)
    const [slashDismissed, setSlashDismissed] = useState(false)
    const [slashActive, setSlashActive] = useState(0)
    const [isEmpty, setIsEmpty] = useState(() => value.length === 0)
    const [dragActive, setDragActive] = useState(false)
    const dragDepth = useRef(0)
    const uploadControllers = useRef(new Map<string, AbortController>())
    const pendingUploads = useRef(new Map<string, AssistantPendingUpload>())
    const objectUrls = useRef(new Map<string, string>())
    const uploadPolicyRef = useRef<PostdotMediaUploadPolicy>(defaultPostdotMediaUploadPolicy)

    const policyQuery = useQuery({
        queryKey: ['assistant-media-upload-policy', projectId],
        enabled: projectId !== null,
        staleTime: 60_000,
        queryFn: () => api.getMediaUploadPolicy(projectId!),
    })
    useEffect(() => {
        uploadPolicyRef.current = policyQuery.data ?? defaultPostdotMediaUploadPolicy
    }, [policyQuery.data])

    useEffect(() => {
        const controllers = uploadControllers.current
        const urls = objectUrls.current
        return () => {
            for (const controller of controllers.values()) controller.abort()
            controllers.clear()
            for (const url of urls.values()) URL.revokeObjectURL(url)
            urls.clear()
        }
    }, [])

    const query = trigger?.query ?? ''
    const opened = trigger !== null && !dismissed
    const matches = useQuery({
        queryKey: ['assistant-references', query],
        enabled: opened,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams({ q: query.padEnd(2), references: 'true' })
            const response = await fetch(`/api/search?${params}`, { signal })
            if (!response.ok) throw new Error('Search could not complete')
            return (await response.json()) as {
                results: (AssistantReference & { description: string; projectName: string })[]
            }
        },
    })
    const results = matches.data?.results ?? []
    const selection = results.length > 0 ? Math.min(active, results.length - 1) : -1

    const slashQuery = detectAssistantSlashQuery(value)
    const slashCommands = useMemo(
        () =>
            slashQuery === null ? [] : filterSlashCommands(slashQuery, { imageGenerationEnabled }),
        [slashQuery, imageGenerationEnabled]
    )
    const slashOpened = slashQuery !== null && !slashDismissed
    const slashSelection =
        slashCommands.length > 0 ? Math.min(slashActive, slashCommands.length - 1) : -1

    // A changed query starts the highlight over and brings back a palette Escape dismissed.
    useEffect(() => {
        setSlashActive(0)
        setSlashDismissed(false)
    }, [slashQuery])

    // Keep fresh callbacks accessible inside ProseMirror's editorProps handlers.
    const stateRef = useRef({
        opened,
        results,
        selection,
        trigger,
        projectId,
        locale,
        listId,
        slashOpened,
        slashCommands,
        slashSelection,
        slashListId,
        onChange,
        onSend,
        onMediaError,
        onUploadingChange,
    })
    stateRef.current = {
        opened,
        results,
        selection,
        trigger,
        projectId,
        locale,
        listId,
        slashOpened,
        slashCommands,
        slashSelection,
        slashListId,
        onChange,
        onSend,
        onMediaError,
        onUploadingChange,
    }

    const extensions = useMemo(
        () => [
            StarterKit.configure({
                blockquote: {},
                bold: {},
                bulletList: {},
                code: {},
                codeBlock: {},
                /* cspell:ignore dropcursor gapcursor */
                dropcursor: false,
                gapcursor: false,
                heading: { levels: [1, 2, 3] },
                horizontalRule: false,
                italic: {},
                // Pasted links keep their address; they never open while editing.
                link: {
                    autolink: false,
                    linkOnPaste: true,
                    openOnClick: false,
                    enableClickSelection: false,
                    isAllowedUri: url => isComposerLinkHref(url),
                    HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
                },
                listItem: {},
                listKeymap: {},
                orderedList: {},
                strike: {},
                trailingNode: false,
                underline: false,
            }),
            AssistantComposerEmphasisRules,
            AssistantMentionNode,
            AssistantMediaNode,
        ],
        []
    )

    const editorRef = useRef<ReturnType<typeof useEditor>>(null)
    const insertMentionRef = useRef<(reference: AssistantReference) => void>(() => {})
    const applySlashCommandRef = useRef<(command: AssistantSlashCommand) => void>(() => {})
    const uploadFilesRef = useRef<(files: readonly File[], from: number, to: number) => void>(
        () => {}
    )

    const editor = useEditor({
        extensions,
        enableInputRules: composerInputRules,
        enablePasteRules: composerPasteRules,
        content: parseAssistantComposerDoc(value),
        editorProps: {
            attributes: {
                role: 'textbox',
                'aria-multiline': 'true',
                'aria-label': m.assistant_placeholder(),
                'aria-autocomplete': 'list',
                'data-assistant-rich-input': 'true',
                class:
                    'min-h-6 w-full whitespace-pre-wrap break-words text-sm leading-6 text-foreground outline-none ' +
                    '[&_p]:min-h-6 [&_p]:leading-6 ' +
                    '[&_h1]:text-[1.0625rem] [&_h1]:font-semibold [&_h1]:leading-snug ' +
                    '[&_h2]:text-[0.96875rem] [&_h2]:font-semibold [&_h2]:leading-snug ' +
                    '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:leading-snug ' +
                    '[&_strong]:font-semibold [&_em]:italic [&_s]:line-through ' +
                    '[&_code]:rounded-[4px] [&_code]:bg-surface-inset [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em] ' +
                    '[&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded-[6px] [&_pre]:bg-surface-inset [&_pre]:p-2 [&_pre]:font-mono [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0 ' +
                    '[&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 ' +
                    '[&_blockquote]:border-s-2 [&_blockquote]:border-border [&_blockquote]:ps-3 [&_blockquote]:text-muted-foreground',
            },
            handleKeyDown(view, event) {
                if (event.isComposing || view.composing) return false
                const current = stateRef.current

                if (current.slashOpened) {
                    const choices = current.slashCommands
                    if (event.key === 'Escape') {
                        event.preventDefault()
                        event.stopPropagation()
                        setSlashDismissed(true)
                        return true
                    }
                    if (
                        choices.length > 0 &&
                        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                    ) {
                        event.preventDefault()
                        const delta = event.key === 'ArrowDown' ? 1 : -1
                        const next =
                            (Math.max(current.slashSelection, 0) + delta + choices.length) %
                            choices.length
                        setSlashActive(next)
                        document
                            .getElementById(`${current.slashListId}-${next}`)
                            ?.scrollIntoView({ block: 'nearest' })
                        return true
                    }
                    if (
                        choices.length > 0 &&
                        (event.key === 'Tab' || event.key === 'Enter') &&
                        !event.shiftKey
                    ) {
                        event.preventDefault()
                        const chosen = choices[current.slashSelection]
                        if (chosen) applySlashCommandRef.current(chosen)
                        return true
                    }
                }

                if (current.opened && event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    setDismissed(true)
                    return true
                }
                if (
                    current.opened &&
                    (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
                    current.results.length > 0
                ) {
                    event.preventDefault()
                    const delta = event.key === 'ArrowDown' ? 1 : -1
                    const next =
                        (Math.max(current.selection, 0) + delta + current.results.length) %
                        current.results.length
                    setActive(next)
                    document
                        .getElementById(`${current.listId}-${next}`)
                        ?.scrollIntoView({ block: 'nearest' })
                    return true
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                    if (event.altKey) return false
                    event.preventDefault()
                    if (current.opened && !event.ctrlKey && !event.metaKey) {
                        const chosen = current.results[current.selection]
                        if (chosen) insertMentionRef.current(chosen)
                    } else {
                        current.onSend()
                    }
                    return true
                }
                if (event.key === 'Enter' && event.shiftKey) {
                    event.preventDefault()
                    const currentEditor = editorRef.current
                    if (currentEditor?.isActive('codeBlock')) {
                        const { $from, empty } = view.state.selection
                        const atEnd = empty && $from.parentOffset === $from.parent.content.size
                        // Like Enter in Markdown editors: a third line break leaves the code block.
                        if (atEnd && $from.parent.textContent.endsWith('\n\n')) {
                            currentEditor
                                .chain()
                                .command(({ tr }) => {
                                    tr.delete($from.pos - 2, $from.pos)
                                    return true
                                })
                                .exitCode()
                                .scrollIntoView()
                                .run()
                            return true
                        }
                        view.dispatch(view.state.tr.insertText('\n').scrollIntoView())
                        return true
                    }
                    if (currentEditor?.isActive('listItem')) {
                        if (view.state.selection.$from.parent.content.size === 0) {
                            currentEditor.commands.liftListItem('listItem')
                        } else {
                            currentEditor.commands.splitListItem('listItem')
                        }
                        return true
                    }
                    // An empty line in a quote leaves the quote, as Enter does in Markdown editors.
                    const handled = currentEditor?.commands.first(({ commands }) => [
                        () => commands.createParagraphNear(),
                        () => commands.liftEmptyBlock(),
                        () => commands.splitBlock(),
                    ])
                    if (!handled) {
                        const tr = view.state.tr.deleteSelection()
                        view.dispatch(tr.split(tr.selection.from).scrollIntoView())
                    }
                    return true
                }
                if (event.key === 'Backspace') {
                    const { selection: sel } = view.state
                    if (sel instanceof NodeSelection) {
                        event.preventDefault()
                        view.dispatch(
                            closeHistory(view.state.tr.deleteSelection().scrollIntoView())
                        )
                        return true
                    }
                    if (sel.empty) {
                        const before = sel.$from.nodeBefore
                        if (before && isAtomicChipNode(before.type.name)) {
                            event.preventDefault()
                            const pos = sel.$from.pos - before.nodeSize
                            view.dispatch(
                                view.state.tr.setSelection(
                                    NodeSelection.create(view.state.doc, pos)
                                )
                            )
                            return true
                        }
                    }
                }
                if (event.key === 'Delete') {
                    const { selection: sel } = view.state
                    if (sel instanceof NodeSelection) {
                        event.preventDefault()
                        view.dispatch(
                            closeHistory(view.state.tr.deleteSelection().scrollIntoView())
                        )
                        return true
                    }
                    if (sel.empty) {
                        const after = sel.$from.nodeAfter
                        if (after && isAtomicChipNode(after.type.name)) {
                            event.preventDefault()
                            view.dispatch(
                                view.state.tr.setSelection(
                                    NodeSelection.create(view.state.doc, sel.$from.pos)
                                )
                            )
                            return true
                        }
                    }
                }
                return false
            },
            handlePaste(view, event) {
                const files = extractClipboardFiles(event.clipboardData)
                if (files.length === 0) return false
                event.preventDefault()
                uploadFilesRef.current(files, view.state.selection.from, view.state.selection.to)
                return true
            },
            handleDrop(view, event, _slice, moved) {
                if (moved) return false
                const files = Array.from(event.dataTransfer?.files ?? [])
                if (files.length === 0) return false
                event.preventDefault()
                dragDepth.current = 0
                setDragActive(false)
                const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
                const pos = coords?.pos ?? view.state.selection.from
                uploadFilesRef.current(files, pos, pos)
                return true
            },
        },
        onSelectionUpdate({ editor: currentEditor }) {
            const { from, to } = currentEditor.state.selection
            lastSelection.current = { from, to }
            syncMentionTrigger(currentEditor)
        },
        onUpdate({ editor: currentEditor }) {
            const { from, to } = currentEditor.state.selection
            lastSelection.current = { from, to }
            const json = currentEditor.getJSON()
            const serialized = serializeAssistantComposerDoc(json)
            const uploading = hasUploadingAssistantMedia(json)
            // Undo or Redo can bring back a placeholder whose upload already ended.
            if (uploading) queueMicrotask(settlePendingMedia)
            setIsEmpty(isAssistantComposerDocEmpty(json) && !uploading)
            stateRef.current.onUploadingChange?.(uploading)
            if (serialized !== lastEmitted.current) {
                lastEmitted.current = serialized
                stateRef.current.onChange(serialized)
            }
            setDismissed(false)
            setActive(0)
            syncMentionTrigger(currentEditor)
        },
        onBlur() {
            setDismissed(true)
            setSlashDismissed(true)
        },
        onFocus() {
            setSlashDismissed(false)
        },
    })

    editorRef.current = editor

    function syncMentionTrigger(currentEditor: NonNullable<typeof editor>) {
        const sel = currentEditor.state.selection
        if (!sel.empty || sel instanceof NodeSelection) {
            setTrigger(null)
            return
        }
        const before = sel.$from.parent.textBetween(0, sel.$from.parentOffset, '\0', '\0')
        const found = detectMentionTrigger(before)
        if (!found) {
            setTrigger(null)
            return
        }
        setTrigger({
            query: found.query,
            from: sel.$from.pos - found.tokenLength,
            to: sel.$from.pos,
        })
    }

    // Keep external draft resets / conversation switches synced into TipTap.
    useEffect(() => {
        if (!editor || value === lastEmitted.current) return
        lastEmitted.current = value
        const doc = parseAssistantComposerDoc(value)
        editor.commands.setContent(doc, { emitUpdate: false })
        lastSelection.current = null
        setTrigger(null)
        setDismissed(false)
        setIsEmpty(isAssistantComposerDocEmpty(doc))
        stateRef.current.onUploadingChange?.(false)
    }, [editor, value])

    // Update ARIA combobox/textbox attributes reactively as either suggestion list opens or closes.
    useLayoutEffect(() => {
        if (!editor || editor.isDestroyed) return
        const dom = editor.view.dom
        dom.setAttribute('aria-label', m.assistant_placeholder())
        const openList = opened
            ? { id: listId, active: selection }
            : slashOpened
              ? { id: slashListId, active: slashSelection }
              : null
        if (openList) {
            dom.setAttribute('role', 'combobox')
            dom.removeAttribute('aria-multiline')
            dom.setAttribute('aria-expanded', 'true')
            dom.setAttribute('aria-controls', openList.id)
            if (openList.active >= 0) {
                dom.setAttribute('aria-activedescendant', `${openList.id}-${openList.active}`)
            } else {
                dom.removeAttribute('aria-activedescendant')
            }
        } else {
            dom.setAttribute('role', 'textbox')
            dom.setAttribute('aria-multiline', 'true')
            dom.removeAttribute('aria-expanded')
            dom.removeAttribute('aria-controls')
            dom.removeAttribute('aria-activedescendant')
        }
    }, [editor, opened, listId, selection, slashOpened, slashListId, slashSelection])

    /**
     * Replaces the slash token with the command's prompt and puts the caret at its end, so the part
     * the person still has to write is the next thing they type.
     */
    function applySlashCommand(command: AssistantSlashCommand) {
        if (!editor) return
        editor.chain().setContent(parseAssistantComposerDoc(command.prompt)).focus('end').run()
        lastSelection.current = null
        setSlashDismissed(true)
    }
    applySlashCommandRef.current = applySlashCommand

    function insertMention(reference: AssistantReference) {
        const currentTrigger = stateRef.current.trigger
        if (!editor || !currentTrigger) return
        editor
            .chain()
            .focus()
            .command(({ tr }) => {
                closeHistory(tr)
                return true
            })
            .insertContentAt({ from: currentTrigger.from, to: currentTrigger.to }, [
                {
                    type: ASSISTANT_MENTION_NODE,
                    attrs: {
                        kind: reference.kind,
                        projectId: reference.projectId,
                        id: reference.id,
                        title: reference.title,
                    },
                },
                { type: 'text', text: ' ' },
            ])
            .run()
        editor.view.dispatch(closeHistory(editor.state.tr))
        setTrigger(null)
        setDismissed(true)
    }
    insertMentionRef.current = insertMention

    function resolveInsertionRange(): { from: number; to: number } {
        if (!editor) return { from: 1, to: 1 }
        const maxPos = Math.max(1, editor.state.doc.content.size - 1)
        const saved = lastSelection.current
        if (!saved) return { from: maxPos, to: maxPos }
        return {
            from: Math.min(Math.max(1, saved.from), maxPos),
            to: Math.min(Math.max(1, saved.to), maxPos),
        }
    }

    function insertDictatedText(text: string) {
        if (!editor || text === '') return
        const range = resolveInsertionRange()
        const doc = editor.state.doc
        const beforeText = doc.textBetween(Math.max(0, range.from - 1), range.from, '\0', '\0')
        const afterText = doc.textBetween(
            range.to,
            Math.min(doc.content.size, range.to + 1),
            '\0',
            '\0'
        )
        const lead = beforeText !== '' && !/\s$/.test(beforeText) ? ' ' : ''
        const trail = afterText !== '' && !/^\s/.test(afterText) ? ' ' : ''
        const inserted = lead + text + trail
        editor
            .chain()
            .focus()
            .command(({ tr }) => {
                closeHistory(tr)
                return true
            })
            .insertContentAt(range, inserted)
            .run()
        editor.view.dispatch(closeHistory(editor.state.tr))
        const nextPos = range.from + lead.length + text.length
        editor.commands.setTextSelection(nextPos)
        lastSelection.current = { from: nextPos, to: nextPos }
    }

    function insertMediaReferences(items: readonly AssistantReference[]) {
        if (!editor || items.length === 0) return
        const range = resolveInsertionRange()
        const nodes: JSONContent[] = []
        items.forEach((item, index) => {
            if (index > 0) nodes.push({ type: 'text', text: ' ' })
            nodes.push({
                type: ASSISTANT_MEDIA_NODE,
                attrs: {
                    projectId: item.projectId,
                    id: item.id,
                    title: item.title,
                    uploading: false,
                    previewUrl: null,
                },
            })
        })
        nodes.push({ type: 'text', text: ' ' })
        editor
            .chain()
            .focus()
            .command(({ tr }) => {
                closeHistory(tr)
                return true
            })
            .insertContentAt(range, nodes)
            .run()
        editor.view.dispatch(closeHistory(editor.state.tr))
    }

    /** Applies finished uploads to their placeholders, outside the undo history. */
    function settlePendingMedia() {
        if (!editor || editor.isDestroyed) return
        const tr = settlePendingMediaTransaction(editor.state, pendingUploads.current)
        if (tr) editor.view.dispatch(tr)
    }

    function cancelUploads() {
        for (const [pendingId, controller] of uploadControllers.current) {
            controller.abort()
            pendingUploads.current.set(pendingId, { status: 'failed' })
        }
        uploadControllers.current.clear()
        settlePendingMedia()
    }

    // Uploads belong to the conversation they started in: switching cancels them.
    const scopeRef = useRef(scopeKey)
    useEffect(() => {
        if (scopeRef.current === scopeKey) return
        scopeRef.current = scopeKey
        cancelUploads()
    })

    function uploadInlineFiles(files: readonly File[], from: number, to: number) {
        if (!editor || files.length === 0) return
        const currentProjectId = stateRef.current.projectId
        if (currentProjectId === null) {
            stateRef.current.onMediaError?.(m.assistant_image_requires_project())
            return
        }
        stateRef.current.onMediaError?.(undefined)

        const policy = uploadPolicyRef.current
        const currentLocale = stateRef.current.locale
        const accepted: {
            readonly file: File
            readonly pendingId: string
            readonly previewUrl: string | null
        }[] = []
        const rejections: string[] = []

        for (const file of files) {
            const filename = file.name || 'image.png'
            const check = validateComposerMediaFile(
                { name: filename, type: file.type, size: file.size },
                policy
            )
            if (!check.ok) {
                rejections.push(
                    check.reason === 'size' && policy.maxFileSize !== null
                        ? m.media_upload_rejected_size({
                              filename,
                              size: formatBytes(policy.maxFileSize, currentLocale),
                          })
                        : m.media_upload_rejected_type({
                              filename,
                              types: policy.allowedContentTypes
                                  .map(mediaContentTypeLabel)
                                  .join(', '),
                          })
                )
                continue
            }
            const pendingId = `pending-${randomId()}`
            const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null
            if (previewUrl) objectUrls.current.set(pendingId, previewUrl)
            accepted.push({ file, pendingId, previewUrl })
        }

        if (rejections.length > 0) {
            stateRef.current.onMediaError?.(rejections.join(' '))
        }
        if (accepted.length === 0) return

        // Insert all placeholders at the exact drop/paste caret in order before uploading.
        const nodes: JSONContent[] = []
        accepted.forEach((entry, index) => {
            if (index > 0) nodes.push({ type: 'text', text: ' ' })
            nodes.push({
                type: ASSISTANT_MEDIA_NODE,
                attrs: {
                    projectId: currentProjectId,
                    id: entry.pendingId,
                    title: entry.file.name || 'image.png',
                    uploading: true,
                    previewUrl: entry.previewUrl,
                },
            })
        })
        nodes.push({ type: 'text', text: ' ' })
        for (const entry of accepted)
            pendingUploads.current.set(entry.pendingId, { status: 'uploading' })
        editor
            .chain()
            .focus()
            .command(({ tr }) => {
                closeHistory(tr)
                return true
            })
            .insertContentAt({ from, to }, nodes)
            .run()
        editor.view.dispatch(closeHistory(editor.state.tr))

        for (const entry of accepted) {
            const controller = new AbortController()
            uploadControllers.current.set(entry.pendingId, controller)
            void uploadPostdotMediaFile(
                api,
                currentProjectId,
                {
                    data: entry.file,
                    filename: entry.file.name || 'image.png',
                    expectedSize: entry.file.size,
                    contentType: entry.file.type || undefined,
                },
                undefined,
                { signal: controller.signal }
            )
                .then(media => {
                    if (controller.signal.aborted) return
                    pendingUploads.current.set(entry.pendingId, {
                        status: 'resolved',
                        id: media.asset.id,
                        title: media.asset.originalFilename,
                    })
                    settlePendingMedia()
                })
                .catch(caught => {
                    if (controller.signal.aborted) return
                    pendingUploads.current.set(entry.pendingId, { status: 'failed' })
                    settlePendingMedia()
                    stateRef.current.onMediaError?.(uploadErrorMessage(caught))
                })
                .finally(() => {
                    if (uploadControllers.current.get(entry.pendingId) === controller)
                        uploadControllers.current.delete(entry.pendingId)
                    const url = objectUrls.current.get(entry.pendingId)
                    if (url) {
                        URL.revokeObjectURL(url)
                        objectUrls.current.delete(entry.pendingId)
                    }
                })
        }
    }
    uploadFilesRef.current = uploadInlineFiles

    function insertMentionTrigger() {
        if (!editor) return
        const range = resolveInsertionRange()
        const doc = editor.state.doc
        const beforeText = doc.textBetween(Math.max(0, range.from - 1), range.from, '\0', '\0')
        const lead = beforeText !== '' && !/[\s\0]$/.test(beforeText) ? ' ' : ''
        const inserted = `${lead}@`
        editor.chain().focus().insertContentAt(range, inserted).run()
        const nextPos = range.from + inserted.length
        editor.commands.setTextSelection(nextPos)
        lastSelection.current = { from: nextPos, to: nextPos }
        setDismissed(false)
        syncMentionTrigger(editor)
    }

    useLayoutEffect(() => {
        if (!composerRef) return
        composerRef.current = {
            insertText: insertDictatedText,
            insertMedia: insertMediaReferences,
            uploadFiles: files => {
                if (files.length === 0) return
                const range = resolveInsertionRange()
                uploadInlineFiles(files, range.from, range.to)
            },
            insertMentionTrigger,
            focus: () => editor?.commands.focus(),
        }
        return () => {
            composerRef.current = null
        }
    })

    return (
        <TooltipProvider delay={450}>
            <div className="relative">
                <div
                    data-assistant-composer-field="true"
                    data-drop-active={dragActive ? 'true' : undefined}
                    className={
                        '@container/composer relative flex w-full flex-col rounded-[16px] border bg-surface-raised shadow-[0_1px_4px_rgb(0_0_0/0.04),0_4px_16px_rgb(0_0_0/0.03)] transition-[border-color,box-shadow] dark:shadow-[0_2px_12px_rgb(0_0_0/0.24)] ' +
                        (dragActive
                            ? 'border-field-focus ring-1 ring-inset ring-field-focus'
                            : 'border-border/90 focus-within:border-foreground/20 dark:focus-within:border-foreground/25')
                    }
                    onDragEnter={event => {
                        if (!event.dataTransfer.types.includes('Files')) return
                        dragDepth.current += 1
                        setDragActive(true)
                    }}
                    onDragOver={event => {
                        if (!event.dataTransfer.types.includes('Files')) return
                        event.preventDefault()
                        setDragActive(true)
                    }}
                    onDragLeave={event => {
                        if (!event.dataTransfer.types.includes('Files')) return
                        dragDepth.current = Math.max(0, dragDepth.current - 1)
                        if (dragDepth.current === 0) setDragActive(false)
                    }}
                    onDrop={event => {
                        dragDepth.current = 0
                        setDragActive(false)
                        if (!editor || editor.view.dom.contains(event.target as globalThis.Node))
                            return
                        const files = Array.from(event.dataTransfer?.files ?? [])
                        if (files.length === 0) return
                        event.preventDefault()
                        const range = resolveInsertionRange()
                        uploadInlineFiles(files, range.from, range.to)
                    }}>
                    <div
                        className="relative max-h-48 min-h-10 w-full overflow-y-auto px-3.5 pt-3 pb-1.5"
                        onClick={event => {
                            if (event.target === event.currentTarget) editor?.commands.focus()
                        }}>
                        {isEmpty ? (
                            <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-3 start-3.5 select-none text-sm leading-6 text-muted-foreground">
                                {m.assistant_placeholder()}
                            </span>
                        ) : null}
                        <EditorContent editor={editor} />
                    </div>
                    {footer}
                </div>
                {slashOpened ? (
                    <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-60 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 shadow-overlay">
                        <ul
                            id={slashListId}
                            role="listbox"
                            aria-label={m.assistant_slash_commands_label()}>
                            {slashCommands.map((command, index) => (
                                <li
                                    id={`${slashListId}-${index}`}
                                    key={command.id}
                                    role="option"
                                    aria-selected={index === slashSelection}
                                    className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-sm aria-selected:bg-surface-hover"
                                    onMouseDown={event => event.preventDefault()}
                                    onMouseEnter={() => setSlashActive(index)}
                                    onClick={() => applySlashCommand(command)}>
                                    <span className="shrink-0 rounded-[4px] bg-surface-inset px-1.5 py-0.5 font-mono text-xs text-foreground">
                                        /{command.name}
                                    </span>
                                    <span className="min-w-0 truncate text-muted-foreground">
                                        {slashCommandDescription(command)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        {slashCommands.length === 0 ? (
                            <p
                                role="status"
                                className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                {m.assistant_slash_commands_empty()}
                            </p>
                        ) : null}
                    </div>
                ) : null}
                {opened ? (
                    <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-60 overflow-y-auto overscroll-contain rounded-[12px] border border-border bg-popover p-1.5 shadow-overlay">
                        <ul id={listId} role="listbox" aria-label={m.assistant_references()}>
                            {results.map((result, index) => (
                                <li
                                    id={`${listId}-${index}`}
                                    key={`${result.kind}:${result.projectId}:${result.id}`}
                                    role="option"
                                    aria-selected={index === selection}
                                    className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5 text-sm aria-selected:bg-surface-hover"
                                    onMouseDown={event => event.preventDefault()}
                                    onClick={() => insertMention(result)}>
                                    <span className="flex min-w-0 items-center gap-2">
                                        <AssistantReferenceIcon
                                            kind={result.kind}
                                            className="size-4 shrink-0 text-muted-foreground"
                                        />
                                        <span className="min-w-0">
                                            <span className="block truncate">
                                                {result.title || result.projectName}
                                            </span>
                                            {result.kind === 'publication' ? (
                                                <span className="block truncate text-xs text-muted-foreground">
                                                    {result.description}
                                                </span>
                                            ) : null}
                                        </span>
                                    </span>
                                    <span className="shrink-0 text-xs text-muted-foreground">
                                        {assistantReferenceKindLabel(result.kind)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        {results.length === 0 ? (
                            <p
                                role="status"
                                className="px-2.5 py-1.5 text-sm text-muted-foreground">
                                {matches.isError
                                    ? m.assistant_history_error()
                                    : matches.isPending
                                      ? m.common_loading()
                                      : m.assistant_references_empty()}
                            </p>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </TooltipProvider>
    )
}
