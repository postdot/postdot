import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { SmileCircleIcon } from '@solar-icons/react/linear/smile-circle'
import { Extension } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'

import type { ComposerMentionSuggestion } from '@/lib/channel-composer'
import {
    editorExtensions,
    markdownCodec,
    plainDocument,
    plainSelectionOffsets,
    plainText,
    requiresSourceMode,
    type EditorProfile,
} from '@/lib/editor-experiment/configuration'
import {
    cycleMentionIndex,
    detectMentionQuery,
    formatMentionInsertion,
    mentionKeyAction,
} from '@/lib/mention-autocomplete'
import type { ChannelCustomEmojiSet } from '@/lib/use-channel-composer-emoji'
import { useMentionSuggestions } from '@/lib/use-channel-composer-emoji'
import * as m from '@/paraglide/messages.js'
import { providerEditorDialect } from '@/providers/editor-dialects'

import { ArticleImageControl } from './article-image-control'
import { MentionSuggestionList } from './mention-suggestion-list'
import { PublicationEmojiPickerSkeleton } from './publication-emoji-picker-skeleton'
import { PublicationTextEditor } from './publication-text-editor'

const loadEmojiPicker = () => import('./publication-emoji-picker')
const EmojiPicker = lazy(loadEmojiPicker)

/**
 * Mod+Home as a state selection, moved before the browser acts on the key. Left to
 * the browser, the caret lands at the document start in the DOM only, and
 * ProseMirror discards a collapsed start selection within 200ms of focus as a
 * presumed browser focus reset, writing the old caret back over it.
 */
function modHomeSelection(view: EditorView, event: KeyboardEvent): boolean {
    if (
        event.key !== 'Home' ||
        (!event.ctrlKey && !event.metaKey) ||
        event.altKey ||
        event.isComposing ||
        !view.editable
    )
        return false
    const { doc, selection } = view.state
    const start = Selection.atStart(doc)
    const next = event.shiftKey
        ? TextSelection.between(doc.resolve(selection.anchor), start.$from, -1)
        : start
    view.dispatch(view.state.tr.setSelection(next).scrollIntoView())
    return true
}

/** Controlled string boundary; engine documents never enter publishing or recovery payloads. */
export function ConfiguredPublicationEditor({
    profile,
    value,
    onValueChange,
    label,
    disabled,
    describedBy,
    invalid,
    id,
    maxLength,
    compact = false,
    onToolbarMount,
    signatures,
    customEmojiSets,
    mentionTarget = null,
    onSelectionChange,
}: {
    readonly profile: EditorProfile
    readonly value: string
    readonly onValueChange: (value: string) => void
    readonly label: string
    readonly disabled?: boolean
    readonly describedBy?: string
    readonly invalid?: boolean
    readonly id?: string
    readonly maxLength?: number
    readonly compact?: boolean
    readonly onToolbarMount?: (node: HTMLDivElement | null) => void
    /** Reusable text blocks offered in the toolbar, inserted at the caret. */
    readonly signatures?: readonly string[]
    /** Custom emoji of the selected fediverse channels, one picker tab per server. */
    readonly customEmojiSets?: readonly ChannelCustomEmojiSet[]
    /** The channel whose connection suggests mention accounts, when it supports them. */
    readonly mentionTarget?: { readonly projectId: string; readonly channelId: string } | null
    /**
     * Reports the selected range as plain-text offsets: in source mode from the field,
     * in the plain rich document from its document positions. Rich formatted documents
     * keep their own selection and report nothing, so no action can splice a proposal
     * at document positions read as string offsets.
     */
    readonly onSelectionChange?: (
        selection: { readonly start: number; readonly end: number } | null
    ) => void
}) {
    const codec = useMemo(
        () => (profile === 'plain' ? undefined : markdownCodec(profile)),
        [profile]
    )
    const output = value
    const lastEmitted = useRef(value)
    const [initial] = useState(value)
    const publish = (text: string) => {
        lastEmitted.current = text
        onValueChange(text)
    }
    const sourceEntry = useRef(initial)
    const [emojiOpen, setEmojiOpen] = useState(false)
    const [signaturesOpen, setSignaturesOpen] = useState(false)
    const [linkOpen, setLinkOpen] = useState(false)
    const [linkValue, setLinkValue] = useState('')
    const [linkError, setLinkError] = useState(false)
    const linkErrorId = useId()
    const linkSelection = useRef({ from: 1, to: 1 })
    const [source, setSource] = useState(() => requiresSourceMode(profile, initial))
    const mentionListboxId = useId()
    const editorWrapper = useRef<HTMLDivElement>(null)
    const [dismissedMentionQuery, setDismissedMentionQuery] = useState<string | null>(null)
    const [activeMentionIndex, setActiveMentionIndex] = useState(0)
    const [mentionPopup, setMentionPopup] = useState<{ left: number; top: number } | null>(null)
    // The editor owns focus, so its key handler reads the current mention state
    // through this ref instead of closing over a render.
    const mentionKeyHandler = useRef<((event: KeyboardEvent) => boolean) | null>(null)
    const blocked = useMemo(
        () => requiresSourceMode(profile, output, codec),
        [profile, output, codec]
    )
    const extensions = useMemo(
        () => [
            ...editorExtensions(profile),
            Extension.create({
                // Provider limits count serialized delimiters, not only visible text.
                name: 'serializedLengthLimit',
                addProseMirrorPlugins: () => [
                    new Plugin({
                        filterTransaction: (transaction, previous) => {
                            if (
                                !transaction.docChanged ||
                                maxLength === undefined ||
                                transaction.getMeta('postdotExternalContent')
                            )
                                return true
                            const length = (doc: typeof transaction.doc) =>
                                (codec ? codec.serialize(doc.toJSON()) : plainText(doc.toJSON()))
                                    .length
                            const next = length(transaction.doc)
                            return next <= maxLength || next <= length(previous.doc)
                        },
                    }),
                ],
            }),
        ],
        [profile, codec, maxLength]
    )
    // The editor reads the latest reporter through this ref, like the mention handler
    // below: the instance outlives the render that created its callbacks.
    const selectionReporter = useRef(onSelectionChange)
    selectionReporter.current = onSelectionChange
    const editor = useEditor({
        extensions,
        onSelectionUpdate: ({ editor: current }) => {
            const report = selectionReporter.current
            if (report === undefined || profile !== 'plain' || !current.isEditable) return
            const { from, to } = current.state.selection
            report(plainSelectionOffsets(current.state.doc, from, to))
        },
        editable: !disabled,
        content:
            codec && !requiresSourceMode(profile, initial)
                ? codec.parse(initial)
                : plainDocument(initial),
        enableContentCheck: true,
        editorProps: {
            attributes: {
                role: 'textbox',
                ...(id && !source ? { id } : {}),
                'aria-label': label,
                ...(describedBy ? { 'aria-describedby': describedBy } : {}),
                ...(invalid ? { 'aria-invalid': 'true' } : {}),
                'aria-disabled': String(Boolean(disabled)),
                'aria-multiline': 'true',
                class: `${compact ? 'min-h-32' : 'min-h-64'} whitespace-pre-wrap p-4 outline-none rounded-md [&_p]:min-h-6 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-6 [&_ol]:ps-6 [&_h2]:text-xl [&_h3]:text-lg [&_blockquote]:ps-4 [&_blockquote]:text-muted-foreground [&_pre]:bg-surface-inset [&_pre]:p-3 [&_a]:text-primary [&_a]:underline [&_mark]:bg-primary/20 [&_mark]:text-inherit`,
            },
            transformPastedText: text => text,
            handleKeyDown: (view, event) =>
                mentionKeyHandler.current?.(event) || modHomeSelection(view, event),
        },
        onUpdate: ({ editor: updated }) => {
            const text = codec ? codec.serialize(updated.getJSON()) : plainText(updated.getJSON())
            publish(text)
        },
    })
    const state = useEditorState({
        editor,
        selector: ({ editor: current }) => ({
            providerMarks: Object.fromEntries(
                (providerEditorDialect(profile)?.marks ?? []).map(mark => [
                    mark.name,
                    current?.isActive(mark.name) ?? false,
                ])
            ),
            bold: current?.isActive('bold') ?? false,
            italic: current?.isActive('italic') ?? false,
            link: current?.isActive('link') ?? false,
            heading: current?.isActive('heading', { level: 2 }) ?? false,
            list: current?.isActive('bulletList') ?? false,
            strike: current?.isActive('strike') ?? false,
            code: current?.isActive('code') ?? false,
        }),
    })
    useEffect(() => {
        if (!editor || value === lastEmitted.current) return
        lastEmitted.current = value
        const raw = requiresSourceMode(profile, value, codec)
        setSource(raw)
        editor
            .chain()
            .command(({ tr }) => {
                tr.setMeta('postdotExternalContent', true)
                return true
            })
            .setContent(codec && !raw ? codec.parse(value) : plainDocument(value), {
                emitUpdate: false,
            })
            .run()
    }, [editor, profile, value, codec])
    useEffect(() => {
        editor?.setEditable(!disabled, false)
    }, [editor, disabled])
    // The `@query` at the caret, as absolute document positions, when the active
    // channel's connection can suggest accounts.
    const mentionRange = useEditorState({
        editor,
        selector: ({ editor: current }) => {
            if (current === null || mentionTarget === null || disabled) return null
            const { from, to } = current.state.selection
            if (from !== to) return null
            const before = current.state.doc.textBetween(Math.max(0, from - 100), from, '\n', '￼')
            const detected = detectMentionQuery(before)
            if (detected === null) return null
            return {
                start: from - before.length + detected.start,
                end: from,
                query: detected.query,
            }
        },
    })
    const mentionOpen =
        mentionRange !== null && mentionRange.query !== dismissedMentionQuery && !source
    const {
        suggestions: mentionSuggestions,
        pending: mentionPending,
        settled: mentionSettled,
    } = useMentionSuggestions(
        mentionTarget?.projectId ?? '',
        mentionTarget?.channelId ?? null,
        mentionOpen && mentionRange !== null ? mentionRange.query : ''
    )
    useEffect(() => {
        setActiveMentionIndex(0)
    }, [mentionRange?.query])
    // Anchor the list under the caret while it is open.
    useEffect(() => {
        if (!mentionOpen || editor === null || mentionRange === null || !editorWrapper.current) {
            setMentionPopup(null)
            return
        }
        const coords = editor.view.coordsAtPos(mentionRange.end)
        const rect = editorWrapper.current.getBoundingClientRect()
        setMentionPopup({
            left: Math.max(0, coords.left - rect.left),
            top: coords.bottom - rect.top,
        })
    }, [mentionOpen, mentionRange, editor, mentionSuggestions.length])
    function pickMention(suggestion: ComposerMentionSuggestion) {
        if (editor === null || mentionRange === null) return
        editor
            .chain()
            .focus()
            .insertContentAt(
                { from: mentionRange.start, to: mentionRange.end },
                formatMentionInsertion(suggestion.handle)
            )
            .run()
        setDismissedMentionQuery(null)
    }
    mentionKeyHandler.current = event => {
        if (!mentionOpen || mentionRange === null) return false
        const action = mentionKeyAction(event.key, true, mentionSuggestions.length)
        if (action === null) return false
        if (action === 'dismiss') {
            setDismissedMentionQuery(mentionRange.query)
            return true
        }
        event.preventDefault()
        if (action === 'next')
            setActiveMentionIndex(index =>
                cycleMentionIndex(index, mentionSuggestions.length, 'next')
            )
        else if (action === 'previous')
            setActiveMentionIndex(index =>
                cycleMentionIndex(index, mentionSuggestions.length, 'previous')
            )
        else if (action === 'select') {
            const suggestion = mentionSuggestions[activeMentionIndex]
            if (suggestion !== undefined) pickMention(suggestion)
        }
        return true
    }
    if (!editor) return null
    function prepareLink() {
        if (!editor) return
        let selection = { from: editor.state.selection.from, to: editor.state.selection.to }
        const view = editor.view
        const visibleSelection = view.dom.ownerDocument.getSelection()
        if (
            visibleSelection?.anchorNode &&
            visibleSelection.focusNode &&
            view.dom.contains(visibleSelection.anchorNode) &&
            view.dom.contains(visibleSelection.focusNode)
        ) {
            // DOM selection can precede ProseMirror's selection observer on a fast toolbar click.
            const anchor = view.posAtDOM(visibleSelection.anchorNode, visibleSelection.anchorOffset)
            const focus = view.posAtDOM(visibleSelection.focusNode, visibleSelection.focusOffset)
            selection = { from: Math.min(anchor, focus), to: Math.max(anchor, focus) }
            editor.commands.setTextSelection(selection)
        }
        linkSelection.current = selection
        setLinkValue(String(editor.getAttributes('link').href ?? ''))
        setLinkError(false)
    }
    function applyLink(remove = false) {
        if (!editor) return
        const href = linkValue.trim()
        if (!remove) {
            try {
                const url = new URL(href)
                if (
                    !['https:', 'http:', 'mailto:'].includes(url.protocol) ||
                    url.username ||
                    url.password
                )
                    throw new Error('invalid_link')
            } catch {
                setLinkError(true)
                return
            }
        }
        const selection = linkSelection.current
        const chain = editor.chain().setTextSelection(selection).extendMarkRange('link')
        if (remove) chain.unsetLink().run()
        else if (selection.from === selection.to && !editor.isActive('link'))
            chain
                .insertContent({
                    type: 'text',
                    text: href,
                    marks: [{ type: 'link', attrs: { href } }],
                })
                .run()
        else chain.setLink({ href }).run()
        setLinkOpen(false)
    }
    const commands = [
        {
            label: m.editor_lab_bold(),
            glyph: <strong>B</strong>,
            active: state?.bold,
            run: () => editor.chain().focus().toggleBold().run(),
        },
        {
            label: m.editor_lab_italic(),
            glyph: <em>I</em>,
            active: state?.italic,
            run: () => editor.chain().focus().toggleItalic().run(),
        },
        {
            label: m.editor_format_strike(),
            glyph: <s>S</s>,
            active: state?.strike,
            run: () => editor.chain().focus().toggleStrike().run(),
        },
        {
            label: m.editor_format_code(),
            glyph: '</>',
            active: state?.code,
            run: () => editor.chain().focus().toggleCode().run(),
        },
        ...(providerEditorDialect(profile)?.marks ?? []).map(mark => ({
            label: mark.label(),
            glyph: mark.glyph,
            active: state?.providerMarks[mark.name],
            run: () => editor.chain().focus().toggleMark(mark.name).run(),
        })),
        ...(profile === 'article'
            ? [
                  {
                      label: m.editor_lab_heading(),
                      glyph: 'H2',
                      active: state?.heading,
                      run: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
                  },
                  {
                      label: m.editor_lab_list(),
                      glyph: '•',
                      active: state?.list,
                      run: () => editor.chain().focus().toggleBulletList().run(),
                  },
              ]
            : []),
    ]
    return (
        <div className="space-y-4">
            {blocked ? (
                <p role="status" className="text-sm text-muted-foreground">
                    {m.editor_lab_unsupported()}
                </p>
            ) : null}
            <div className="min-w-0">
                <div data-editor-toolbar="true" className="flex flex-wrap items-center gap-1 p-2">
                    <div ref={onToolbarMount} className="contents" />
                    {profile !== 'plain'
                        ? commands.map(command => (
                              <IconButton
                                  key={command.label}
                                  type="button"
                                  size="icon"
                                  variant={command.active ? 'secondary' : 'ghost'}
                                  label={command.label}
                                  aria-pressed={Boolean(command.active)}
                                  disabled={source || disabled}
                                  onMouseDown={event => event.preventDefault()}
                                  onClick={command.run}>
                                  {command.glyph}
                              </IconButton>
                          ))
                        : null}
                    {profile === 'article' ? (
                        <Popover open={linkOpen} onOpenChange={setLinkOpen}>
                            <PopoverTrigger
                                onPointerDown={prepareLink}
                                onKeyDown={event => {
                                    if (event.key === 'Enter' || event.key === ' ') prepareLink()
                                }}
                                render={
                                    <IconButton
                                        type="button"
                                        size="icon"
                                        variant={state?.link ? 'secondary' : 'ghost'}
                                        label={m.editor_format_link()}
                                        disabled={source || disabled}
                                    />
                                }>
                                <LinkIcon aria-hidden="true" />
                            </PopoverTrigger>

                            <PopoverContent
                                aria-label={m.editor_format_link()}
                                className="w-80 max-w-[calc(100vw-2rem)]"
                                align="start"
                                finalFocus={() => {
                                    editor.view.focus()
                                    return false
                                }}>
                                <Input
                                    aria-label={m.editor_link_address()}
                                    value={linkValue}
                                    inputMode="url"
                                    autoComplete="url"
                                    placeholder="https://"
                                    aria-invalid={linkError || undefined}
                                    aria-describedby={linkError ? linkErrorId : undefined}
                                    onChange={event => {
                                        setLinkValue(event.target.value)
                                        setLinkError(false)
                                    }}
                                    onKeyDown={event => {
                                        if (event.key === 'Enter') {
                                            event.preventDefault()
                                            applyLink()
                                        }
                                    }}
                                />
                                {linkError ? (
                                    <p
                                        id={linkErrorId}
                                        role="alert"
                                        className="mt-2 text-xs text-foreground">
                                        {m.editor_link_invalid()}
                                    </p>
                                ) : null}
                                <div className="mt-3 flex justify-end gap-2">
                                    {state?.link ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => applyLink(true)}>
                                            {m.editor_link_remove()}
                                        </Button>
                                    ) : null}
                                    <Button type="button" size="sm" onClick={() => applyLink()}>
                                        {m.common_apply()}
                                    </Button>
                                </div>
                            </PopoverContent>
                        </Popover>
                    ) : null}
                    {profile === 'article' ? (
                        <ArticleImageControl editor={editor} disabled={source || disabled} />
                    ) : null}
                    {!source ? (
                        <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                            <PopoverTrigger
                                render={
                                    <IconButton
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        disabled={source || disabled}
                                        label={m.publication_emoji_insert()}
                                        onPointerEnter={() => {
                                            void loadEmojiPicker()
                                        }}
                                        onFocus={() => {
                                            void loadEmojiPicker()
                                        }}
                                    />
                                }>
                                <SmileCircleIcon aria-hidden="true" />
                            </PopoverTrigger>

                            <PopoverContent
                                padded={false}
                                aria-label={m.publication_emoji_insert()}
                                side="bottom"
                                align="start"
                                className="w-80 max-w-[calc(100vw-2rem)]"
                                finalFocus={() => {
                                    editor.view.focus()
                                    return false
                                }}>
                                <Suspense fallback={<PublicationEmojiPickerSkeleton />}>
                                    {emojiOpen ? (
                                        <EmojiPicker
                                            onSelect={emoji => {
                                                // One undo step per emoji, even right after another edit.
                                                editor
                                                    .chain()
                                                    .command(({ tr }) => {
                                                        closeHistory(tr)
                                                        return true
                                                    })
                                                    .insertContent({ type: 'text', text: emoji })
                                                    .run()
                                                setEmojiOpen(false)
                                            }}
                                            customSets={customEmojiSets}
                                        />
                                    ) : null}
                                </Suspense>
                            </PopoverContent>
                        </Popover>
                    ) : null}
                    {!source && signatures !== undefined && signatures.length > 0 ? (
                        <Popover open={signaturesOpen} onOpenChange={setSignaturesOpen}>
                            <PopoverTrigger
                                render={
                                    <IconButton
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        disabled={disabled}
                                        label={m.signatures_insert()}
                                    />
                                }>
                                <PenIcon aria-hidden="true" />
                            </PopoverTrigger>
                            <PopoverContent
                                padded={false}
                                aria-label={m.signatures_insert()}
                                side="bottom"
                                align="start"
                                className="w-72 max-w-[calc(100vw-2rem)]"
                                finalFocus={() => {
                                    editor.view.focus()
                                    return false
                                }}>
                                <ul className="max-h-64 overflow-y-auto p-1">
                                    {signatures.map((signature, index) => (
                                        <li key={index}>
                                            <button
                                                type="button"
                                                className="w-full rounded-sm px-2 py-1.5 text-left text-sm whitespace-pre-wrap wrap-anywhere hover:bg-surface-control-hover"
                                                onClick={() => {
                                                    // One undo step per insertion, like the emoji.
                                                    editor
                                                        .chain()
                                                        .command(({ tr }) => {
                                                            closeHistory(tr)
                                                            return true
                                                        })
                                                        .insertContent({
                                                            type: 'text',
                                                            text: signature,
                                                        })
                                                        .run()
                                                    setSignaturesOpen(false)
                                                }}>
                                                {signature}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </PopoverContent>
                        </Popover>
                    ) : null}
                    {profile !== 'plain' ? (
                        <Button
                            type="button"
                            className="ms-auto"
                            variant="ghost"
                            aria-pressed={source}
                            disabled={disabled || (source && blocked)}
                            onClick={() => {
                                if (source && output !== sourceEntry.current)
                                    editor.commands.setContent(
                                        codec ? codec.parse(output) : plainDocument(output),
                                        { emitUpdate: false }
                                    )
                                if (!source) sourceEntry.current = output
                                setSource(value => !value)
                            }}>
                            {m.editor_lab_source()}
                        </Button>
                    ) : null}
                </div>
                <div hidden={source} className="relative" ref={editorWrapper}>
                    <EditorContent editor={editor} />
                    {mentionOpen &&
                    mentionRange !== null &&
                    mentionPopup !== null &&
                    (mentionSuggestions.length > 0 || mentionPending || mentionSettled) ? (
                        <div
                            className="absolute z-50"
                            style={{ left: mentionPopup.left, top: mentionPopup.top }}>
                            <MentionSuggestionList
                                id={mentionListboxId}
                                suggestions={mentionSuggestions}
                                activeIndex={activeMentionIndex}
                                settled={mentionSettled}
                                onActiveIndexChange={setActiveMentionIndex}
                                onSelect={pickMention}
                            />
                        </div>
                    ) : null}
                    {value === '' ? (
                        <span
                            aria-hidden="true"
                            className="pointer-events-none absolute start-4 top-4 text-muted-foreground">
                            {m.publication_new_source_placeholder()}
                        </span>
                    ) : null}
                </div>
                {source ? (
                    <PublicationTextEditor
                        id={id}
                        maxLength={maxLength}
                        signatures={signatures}
                        customEmojiSets={customEmojiSets}
                        mentionTarget={mentionTarget}
                        onSelectionChange={onSelectionChange}
                        aria-label={m.editor_lab_raw()}
                        aria-describedby={describedBy}
                        aria-invalid={invalid || undefined}
                        value={output}
                        disabled={disabled}
                        className={`${compact ? 'min-h-32' : 'min-h-64'} font-mono`}
                        onValueChange={publish}
                    />
                ) : null}
            </div>
        </div>
    )
}
