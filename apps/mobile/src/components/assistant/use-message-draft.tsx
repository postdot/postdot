import type { AssistantReference } from '@postdot/core'
import { detectAssistantSlashQuery } from '@postdot/core/assistant-commands'
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ComponentProps,
    type ComponentRef,
} from 'react'
import { AppState, Pressable, ScrollView, Text, type TextInput } from 'react-native'

import { isAuthenticationError, uploadPickedMedia } from '../../lib/api'
import {
    draftWithMentions,
    editedAt,
    mentionQuery,
    messageWith,
    withMention,
} from '../../lib/assistant-chat'
import { pickedMediaFile } from '../../lib/media-attachments'
import type { MessageDraftScope } from '../../lib/message-draft'
import { chooseFromPhone, takeWithCamera, type PhoneMedia } from '../../lib/phone-media'
import { messageDraftStore, useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'
import { MediaLibraryPickerSheet } from '../../screens/MediaScreen'
import { SolarIcon } from '../Icon'
import { LoadingRow } from '../ui'
import type { Composer } from './Composer'
import { CommandPanel, MentionPanel } from './ComposerPanel'
import { useDictation } from './use-dictation'

const NOTHING: readonly never[] = []

/** What is being written, kept while the page that shows it is away. */
export interface MessageParts {
    readonly text: string
    readonly attached: readonly AssistantReference[]
    readonly mentions: readonly AssistantReference[]
}

/**
 * A message being written, to the Assistant or to a bot: its words, what goes with them from the
 * phone, the camera or the library, what it names after an `@`, and what is dictated.
 */
export function useMessageDraft({
    projectId,
    transcription,
    begin,
    onProblem,
    draftAccount,
    draftConversation,
}: {
    /** Where pictures are kept and names are looked for. */
    readonly projectId: string | null
    /** Absent when this installation writes no speech down. */
    readonly transcription: { readonly maxSeconds: number } | undefined
    readonly begin?: MessageParts | undefined
    readonly onProblem: (problem: string | null) => void
    /** The account whose words these are; with `draftConversation`, the unsent text is kept on the device. */
    readonly draftAccount?: string | undefined
    /** The conversation the words belong to. Absent for a chat with nowhere to keep them. */
    readonly draftConversation?: string | undefined
}) {
    const { say, t, theme, locale, client, connection, expireSession } = useApp()
    const [draft, setDraft] = useState(begin?.text ?? '')
    const [attached, setAttached] = useState(begin?.attached ?? NOTHING)
    const [mentions, setMentions] = useState(begin?.mentions ?? NOTHING)
    const input = useRef<ComponentRef<typeof TextInput>>(null)
    const cursor = useRef(draft.length)
    // The words as last typed: the cursor is told between two renders.
    const words = useRef(draft)
    // Set for the one render that moves the cursor: the person moves it the rest of the time.
    const [moveTo, setMoveTo] = useState<number | null>(null)
    const [mention, setMention] = useState<string | null>(null)
    const [library, setLibrary] = useState(false)
    const [uploading, setUploading] = useState(false)

    // The key that ends a recording becomes the one that sends: a second tap on it would send
    // words nobody has read yet.
    const dictatedAt = useRef(0)
    const dictation = useDictation({
        connection,
        maxSeconds: transcription?.maxSeconds ?? 60,
        onText: text => {
            const said = words.current.trimEnd()
            words.current = said === '' ? text : `${said} ${text}`
            cursor.current = words.current.length
            setDraft(words.current)
            dictatedAt.current = Date.now()
        },
        onProblem: kind =>
            onProblem(
                kind === 'refused'
                    ? say('assistant_microphone_refused')
                    : kind === 'silent'
                      ? say('assistant_dictation_no_speech')
                      : say('assistant_dictation_failed')
            ),
    })

    /** Puts words in the field and leaves the keyboard where it is. */
    const fill = useCallback((text: string) => {
        words.current = text
        cursor.current = text.length
        setDraft(text)
    }, [])
    const dropNames = useCallback(() => {
        setAttached(NOTHING)
        setMentions(NOTHING)
    }, [])
    const scopesRef = useRef<Set<string>>(new Set())
    const settledRef = useRef(
        draftAccount === undefined || draftConversation === undefined || (begin?.text ?? '') !== ''
    )
    function clear() {
        fill('')
        dropNames()
        setMention(null)
        // The kept words go with the message: every scope this draft was
        // saved under (a new chat is created under a real id while sending).
        const scopes = new Set(scopesRef.current)
        if (draftAccount !== undefined && draftConversation !== undefined)
            scopes.add(JSON.stringify({ account: draftAccount, conversation: draftConversation }))
        for (const raw of scopes)
            void messageDraftStore
                .clear(JSON.parse(raw) as MessageDraftScope)
                .catch(() => undefined)
    }

    // Unsent words are kept on the device, text only, at the post composer's
    // pace. Words already in hand from this session (`begin`) win over the
    // stored copy, which can lag by one debounce; either way, nothing is
    // saved until the stored copy had its chance to come back.
    const loadStartedRef = useRef(false)
    useEffect(() => {
        if (
            draftAccount === undefined ||
            draftConversation === undefined ||
            loadStartedRef.current ||
            settledRef.current
        )
            return
        loadStartedRef.current = true
        const scope = { account: draftAccount, conversation: draftConversation }
        void messageDraftStore
            .load(scope)
            .then(text => {
                if (words.current === '') {
                    if (text !== null) fill(text)
                } else {
                    messageDraftStore.saveDebounced(scope, words.current)
                }
                settledRef.current = true
            })
            .catch(() => {
                settledRef.current = true
            })
    }, [draftAccount, draftConversation, fill])
    useEffect(() => {
        if (draftAccount === undefined || draftConversation === undefined || !settledRef.current)
            return
        const scope = { account: draftAccount, conversation: draftConversation }
        scopesRef.current.add(JSON.stringify(scope))
        messageDraftStore.saveDebounced(scope, draft)
    }, [draft, draftAccount, draftConversation])
    useEffect(() => {
        if (draftAccount === undefined || draftConversation === undefined) return
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') void messageDraftStore.flush().catch(() => undefined)
        })
        return () => subscription.remove()
    }, [draftAccount, draftConversation])

    /** Writes for the person, and leaves the cursor where they go on. */
    function write(text: string, at = text.length) {
        fill(text)
        cursor.current = at
        setMoveTo(at)
        setMention(mentionQuery(text, at))
        // The field takes the keyboard once the sheet that asked is gone.
        setTimeout(() => input.current?.focus(), 60)
    }

    function chooseMention(reference: AssistantReference) {
        const next = withMention(draft, cursor.current, reference)
        setMentions(now => [...now.filter(({ title }) => title !== reference.title), reference])
        write(next.draft, next.cursor)
        setMention(null)
    }

    const attach = (kind: AssistantReference['kind'], id: string, title: string) =>
        setAttached(now =>
            projectId === null || now.some(item => item.id === id)
                ? now
                : [...now, { kind, projectId, id, title }]
        )

    async function attachFromPhone(take: () => Promise<PhoneMedia>) {
        if (client === null || connection === null || projectId === null) return
        const taken = await take()
        if (taken.kind === 'left') return
        if (taken.kind !== 'chosen') return onProblem(t('media_upload_failed'))
        setUploading(true)
        try {
            for (const asset of taken.assets) {
                const file = pickedMediaFile(asset)
                const { serverUrl, credentials } = connection
                const id = await uploadPickedMedia(serverUrl, client, credentials, projectId, file)
                attach('media', id, file.fileName)
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else onProblem(t('media_upload_failed'))
        } finally {
            setUploading(false)
        }
    }

    const slash = detectAssistantSlashQuery(draft)
    const field = {
        inputRef: input,
        value: draft,
        mentions,
        cursor: moveTo,
        onCursor: (at: number) => {
            cursor.current = at
            setMoveTo(null)
            setMention(mentionQuery(words.current, at))
        },
        onChangeText: (text: string) => {
            cursor.current = editedAt(words.current, text)
            words.current = text
            setDraft(text)
            setMention(mentionQuery(text, cursor.current))
        },
        dictation: transcription === undefined ? null : dictation,
        attachLabel: say('assistant_attach'),
        attach: [
            projectId === null
                ? []
                : [
                      {
                          id: 'camera',
                          icon: 'camera',
                          label: say('media_webcam_title'),
                          onPress: () => void attachFromPhone(takeWithCamera),
                      },
                      {
                          id: 'phone',
                          icon: 'upload',
                          label: t('media_add'),
                          onPress: () => void attachFromPhone(chooseFromPhone),
                      },
                      {
                          id: 'library',
                          icon: 'gallery',
                          label: say('assistant_attach_library'),
                          onPress: () => setLibrary(true),
                      },
                  ],
            [
                {
                    id: 'mention',
                    icon: 'mention',
                    label: say('assistant_attach_mention'),
                    onPress: () => {
                        const at = cursor.current
                        const lead = /(?:^|\s)$/u.test(draft.slice(0, at)) ? '@' : ' @'
                        write(draft.slice(0, at) + lead + draft.slice(at), at + lead.length)
                    },
                },
            ],
        ],
        attached:
            attached.length === 0 && !uploading ? null : (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{ gap: 6, padding: 4 }}>
                    {attached.map(item => (
                        <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            accessibilityLabel={`${t('common_delete')}, ${item.title}`}
                            onPress={() =>
                                setAttached(now => now.filter(({ id }) => id !== item.id))
                            }
                            style={{
                                maxWidth: 200,
                                height: 36,
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 8,
                                paddingHorizontal: 10,
                                borderRadius: RADIUS,
                                backgroundColor: theme.recessed,
                            }}>
                            <SolarIcon
                                name={item.kind === 'media' ? 'gallery' : 'plug'}
                                color={theme.muted}
                                size={16}
                            />
                            <Text
                                numberOfLines={1}
                                style={{
                                    flexShrink: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 13,
                                }}>
                                {item.title}
                            </Text>
                            <SolarIcon name="close" color={theme.muted} size={14} />
                        </Pressable>
                    ))}
                    {uploading ? <LoadingRow label={t('compose_uploading')} /> : null}
                </ScrollView>
            ),
    } satisfies Partial<ComponentProps<typeof Composer>>

    return {
        draft,
        words,
        parts: { text: draft, attached, mentions },
        /** The message as it is sent, each name written the way Studio writes it. */
        written: messageWith(attached, draftWithMentions(draft, mentions)),
        uploading,
        /** False right after a dictation: its words were not read yet. */
        wasRead: () => Date.now() - dictatedAt.current > 800,
        fill,
        write,
        dropNames,
        clear,
        field,
        /** What opens over the field as it is typed; `images` offers to make some. */
        panel: (images: boolean, commands = true) =>
            commands && slash !== null ? (
                <CommandPanel
                    query={slash}
                    images={images}
                    onChoose={command => write(command.prompt)}
                />
            ) : mention !== null ? (
                <MentionPanel query={mention} onChoose={chooseMention} />
            ) : null,
        sheet: (
            <MediaLibraryPickerSheet
                visible={library}
                onClose={() => setLibrary(false)}
                initialSelection={NOTHING}
                onConfirm={chosen => {
                    for (const { assetId, fileName } of chosen) attach('media', assetId, fileName)
                    setLibrary(false)
                }}
            />
        ),
    }
}
