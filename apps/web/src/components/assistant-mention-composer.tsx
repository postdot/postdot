import type { AssistantReference } from '@postdot/core'
import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { useQuery } from '@tanstack/react-query'
import { Node, mergeAttributes, type JSONContent } from '@tiptap/core'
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
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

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
    detectMentionTrigger,
    hasUploadingAssistantMedia,
    isAssistantReferenceKind,
    parseAssistantComposerDoc,
    serializeAssistantComposerDoc,
    settlePendingMediaTransaction,
    shouldPasteClipboardFiles,
    validateComposerMediaFile,
    type AssistantPendingUpload,
} from '@/lib/assistant-composer-doc'
import { formatBytes } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { MediaVerificationError } from '@/lib/media-errors'
import {
    defaultPostdotMediaUploadPolicy,
    uploadPostdotMediaFile,
    type PostdotMediaUploadPolicy,
} from '@/lib/postdot-media-upload'
import * as m from '@/paraglide/messages.js'

export interface AssistantComposerHandle {
    readonly insertText: (text: string) => void
    readonly insertMedia: (items: readonly AssistantReference[]) => void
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
    scopeKey,
    onChange,
    onSend,
    onMediaError,
    onUploadingChange,
    composerRef,
}: {
    readonly value: string
    readonly projectId: string | null
    /** The conversation the draft belongs to: changing it cancels running uploads. */
    readonly scopeKey?: string
    readonly onChange: (value: string) => void
    readonly onSend: () => void
    readonly onMediaError?: (message: string | undefined) => void
    readonly onUploadingChange?: (uploading: boolean) => void
    readonly composerRef?: RefObject<AssistantComposerHandle | null>
}) {
    const { locale } = useLanguage()
    const listId = useId()
    const lastEmitted = useRef(value)
    const lastSelection = useRef<{ from: number; to: number } | null>(null)
    const [trigger, setTrigger] = useState<{
        readonly query: string
        readonly from: number
        readonly to: number
    } | null>(null)
    const [dismissed, setDismissed] = useState(false)
    const [active, setActive] = useState(0)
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

    // Keep fresh callbacks accessible inside ProseMirror's editorProps handlers.
    const stateRef = useRef({
        opened,
        results,
        selection,
        trigger,
        projectId,
        locale,
        listId,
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
        onChange,
        onSend,
        onMediaError,
        onUploadingChange,
    }

    const extensions = useMemo(
        () => [
            StarterKit.configure({
                blockquote: false,
                bold: false,
                bulletList: false,
                code: false,
                codeBlock: false,
                /* cspell:ignore dropcursor gapcursor */
                dropcursor: false,
                gapcursor: false,
                heading: false,
                horizontalRule: false,
                italic: false,
                link: false,
                listItem: false,
                listKeymap: false,
                orderedList: false,
                strike: false,
                trailingNode: false,
                underline: false,
            }),
            AssistantMentionNode,
            AssistantMediaNode,
        ],
        []
    )

    const insertMentionRef = useRef<(reference: AssistantReference) => void>(() => {})
    const uploadFilesRef = useRef<(files: readonly File[], from: number, to: number) => void>(
        () => {}
    )

    const editor = useEditor({
        extensions,
        content: parseAssistantComposerDoc(value),
        editorProps: {
            attributes: {
                role: 'textbox',
                'aria-multiline': 'true',
                'aria-label': m.assistant_placeholder(),
                'aria-autocomplete': 'list',
                'data-assistant-rich-input': 'true',
                class: 'min-h-11 w-full whitespace-pre-wrap break-words outline-none [&_p]:min-h-[1.375rem] [&_p]:leading-relaxed',
            },
            handleKeyDown(view, event) {
                if (event.isComposing || view.composing) return false
                const current = stateRef.current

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
                    const tr = view.state.tr.deleteSelection()
                    view.dispatch(tr.split(tr.selection.from).scrollIntoView())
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
            setIsEmpty(serialized.length === 0 && !uploading)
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
        },
    })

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
        setIsEmpty(value.length === 0)
        stateRef.current.onUploadingChange?.(false)
    }, [editor, value])

    // Update ARIA combobox/textbox attributes reactively as mention popup opens/closes.
    useLayoutEffect(() => {
        if (!editor || editor.isDestroyed) return
        const dom = editor.view.dom
        dom.setAttribute('aria-label', m.assistant_placeholder())
        if (opened) {
            dom.setAttribute('role', 'combobox')
            dom.removeAttribute('aria-multiline')
            dom.setAttribute('aria-expanded', 'true')
            dom.setAttribute('aria-controls', listId)
            if (selection >= 0) {
                dom.setAttribute('aria-activedescendant', `${listId}-${selection}`)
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
    }, [editor, opened, listId, selection])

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
        const currentProjectId = stateRef.current.projectId
        if (!editor || currentProjectId === null || files.length === 0) return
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
                                  .join(' · '),
                          })
                )
                continue
            }
            const pendingId = `pending-${crypto.randomUUID()}`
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

    useLayoutEffect(() => {
        if (!composerRef) return
        composerRef.current = {
            insertText: insertDictatedText,
            insertMedia: insertMediaReferences,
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
                        'relative max-h-40 min-h-16 w-full overflow-y-auto rounded-md border bg-surface-field px-3 py-2 text-base shadow-field transition-[background-color,border-color,color,box-shadow] focus-within:border-field-focus focus-within:ring-1 focus-within:ring-inset focus-within:ring-field-focus md:text-sm ' +
                        (dragActive
                            ? 'border-field-focus ring-1 ring-inset ring-field-focus'
                            : 'border-input')
                    }
                    onClick={event => {
                        if (event.target === event.currentTarget) editor?.commands.focus()
                    }}
                    onDragEnter={event => {
                        if (projectId === null) return
                        if (!event.dataTransfer.types.includes('Files')) return
                        dragDepth.current += 1
                        setDragActive(true)
                    }}
                    onDragOver={event => {
                        if (projectId === null) return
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
                        if (
                            projectId === null ||
                            !editor ||
                            editor.view.dom.contains(event.target as globalThis.Node)
                        )
                            return
                        const files = Array.from(event.dataTransfer?.files ?? [])
                        if (files.length === 0) return
                        event.preventDefault()
                        const range = resolveInsertionRange()
                        uploadInlineFiles(files, range.from, range.to)
                    }}>
                    {isEmpty ? (
                        <span
                            aria-hidden="true"
                            className="pointer-events-none absolute top-2 left-3 select-none text-muted-foreground">
                            {m.assistant_placeholder()}
                        </span>
                    ) : null}
                    <EditorContent editor={editor} />
                </div>
                {opened ? (
                    <div className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-60 overflow-y-auto overscroll-contain rounded-lg border bg-surface-raised p-1 shadow-surface">
                        <ul id={listId} role="listbox" aria-label={m.assistant_references()}>
                            {results.map((result, index) => (
                                <li
                                    id={`${listId}-${index}`}
                                    key={`${result.kind}:${result.projectId}:${result.id}`}
                                    role="option"
                                    aria-selected={index === selection}
                                    className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm aria-selected:bg-surface-hover"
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
                            <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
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
