import {
    adaptSourceContentToProfile,
    MAX_THREAD_MESSAGES,
    readJsonPointer,
    splitThreadText,
    type TextMeasure,
    THREAD_CONTENT_PATH,
} from '@postdot/core'
import { channelTextMeasure, postLookFor } from '@postdot/post-look'

/**
 * What one channel publishes when it does not publish the post as written for
 * all of them. A null text follows the post; the thread goes on after it.
 */
export interface ChannelVersion {
    readonly text: string | null
    readonly thread: readonly string[]
}

export type ChannelVersions = Readonly<Record<string, ChannelVersion>>

/** What a channel takes, read from its profile. */
export interface ChannelRules {
    /** Where its first message is written. */
    readonly textPath: string | null
    /** How the network counts a message, and up to how much it takes. */
    readonly measure: TextMeasure | null
    readonly takesThread: boolean
    /** Whether it publishes the post's title. */
    readonly takesTitle: boolean
}

const FOLLOWS: ChannelVersion = { text: null, thread: [] }

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function executionOf(profile: unknown): { kind?: string; contractId?: string } | null {
    const execution = isRecord(profile) ? profile.execution : null
    return isRecord(execution) ? execution : null
}

/** How much more the channel takes; negative once the message is too long. */
export function roomLeft(message: string, measure: TextMeasure): number {
    return measure.limit - (measure.count(message) ?? 0)
}

export function channelRules(profile: unknown): ChannelRules {
    const bindings = isRecord(profile) ? profile.fieldBindings : null
    const binding: unknown = Array.isArray(bindings)
        ? bindings.find(entry => isRecord(entry) && entry.semantic === 'primary_text')
        : null
    const schema = isRecord(profile) ? profile.contentSchema : null
    const properties = isRecord(schema) ? schema.properties : null
    return {
        textPath: isRecord(binding) && typeof binding.path === 'string' ? binding.path : null,
        measure: channelTextMeasure(profile, postLookFor(executionOf(profile))?.text),
        takesTitle:
            Array.isArray(bindings) &&
            bindings.some(entry => isRecord(entry) && entry.semantic === 'headline'),
        takesThread: isRecord(properties) && THREAD_CONTENT_PATH.slice(1) in properties,
    }
}

export function versionOf(versions: ChannelVersions, channelId: string): ChannelVersion {
    return versions[channelId] ?? FOLLOWS
}

/** A version that says nothing of its own is no version: the channel follows the post. */
export function withVersion(
    versions: ChannelVersions,
    channelId: string,
    version: ChannelVersion
): ChannelVersions {
    const { [channelId]: _, ...rest } = versions
    return version.text === null && version.thread.length === 0
        ? rest
        : { ...rest, [channelId]: version }
}

/** The versions of these channels only, for what is saved and sent. */
export function versionsFor(
    versions: ChannelVersions,
    channelIds: Iterable<string>
): ChannelVersions {
    const kept = new Set(channelIds)
    return Object.fromEntries(Object.entries(versions).filter(([id]) => kept.has(id)))
}

/** The messages a channel publishes, first one included; empty replies are left out. */
export function channelMessages(shared: string, version: ChannelVersion): readonly string[] {
    return [version.text ?? shared, ...version.thread]
        .map(message => message.trim())
        .filter((message, index) => index === 0 || message.length > 0)
}

/** Whether one of the channel's messages is longer than the channel takes. */
export function channelIsOver(
    shared: string,
    version: ChannelVersion,
    rules: ChannelRules | undefined
): boolean {
    const measure = rules?.measure ?? null
    return (
        measure !== null &&
        channelMessages(shared, version).some(message => roomLeft(message, measure) < 0)
    )
}

/**
 * The channel's text cut into a thread, or null when it already fits, cannot
 * be cut between words, or would need more messages than a thread holds.
 */
export function splitIntoThread(
    shared: string,
    version: ChannelVersion,
    rules: ChannelRules | undefined
): ChannelVersion | null {
    if (rules === undefined || !rules.takesThread || rules.measure === null) return null
    const parts = splitThreadText(version.text ?? shared, {
        measure: rules.measure,
        maxParts: MAX_THREAD_MESSAGES - version.thread.length,
    })
    if (parts === null) return null
    const [first, ...rest] = parts
    return { text: first!, thread: [...rest, ...version.thread] }
}

function setAtPath(
    content: Readonly<Record<string, unknown>>,
    path: string,
    value: unknown
): Record<string, unknown> {
    const [key, ...rest] = path.slice(1).split('/')
    if (key === undefined || key === '') return { ...content }
    const child = content[key]
    return {
        ...content,
        [key]:
            rest.length === 0
                ? value
                : setAtPath(isRecord(child) ? child : {}, `/${rest.join('/')}`, value),
    }
}

/** Writes a channel's messages in its own shape, everything else kept as it is. */
export function writeVersion(
    content: Readonly<Record<string, unknown>>,
    rules: ChannelRules,
    shared: string,
    version: ChannelVersion
): Record<string, unknown> {
    const [first, ...replies] = channelMessages(shared, version)
    const written =
        rules.textPath === null ? { ...content } : setAtPath(content, rules.textPath, first)
    if (!rules.takesThread) return written
    const { thread: before, ...rest } = written
    // The phone does not show a reply's media yet, so it must not move to another
    // reply: when one was added or removed, only an unchanged text keeps its own.
    const kept = (Array.isArray(before) ? before : []).filter(isRecord)
    const mediaOf = (text: string, index: number): unknown =>
        (kept.length === replies.length ? kept[index] : kept.find(reply => reply.text === text))
            ?.media
    return replies.length === 0
        ? rest
        : {
              ...rest,
              thread: replies.map((text, index) => {
                  const media = mediaOf(text, index)
                  return media === undefined ? { text } : { text, media }
              }),
          }
}

/** What a new post sends for a channel that has a version of its own. */
export function newChannelContent(input: {
    readonly profile: unknown
    readonly title: string
    readonly shared: string
    readonly mediaAssetIds: readonly string[]
    readonly version: ChannelVersion
}): Record<string, unknown> {
    const projected = adaptSourceContentToProfile(
        {
            ...(input.title.trim() === '' ? {} : { headline: input.title.trim() }),
            body: { text: input.version.text ?? input.shared, format: 'plain_text' },
            media: input.mediaAssetIds.map(assetId => ({ assetId })),
        },
        input.profile as Parameters<typeof adaptSourceContentToProfile>[1]
    )
    return writeVersion(projected, channelRules(input.profile), input.shared, input.version)
}

/** The version an existing channel carries, against the text of its post. */
export function readVersion(
    content: Readonly<Record<string, unknown>> | null,
    rules: ChannelRules,
    shared: string
): ChannelVersion {
    if (content === null) return FOLLOWS
    const text = rules.textPath === null ? undefined : readJsonPointer(content, rules.textPath)
    const thread = Array.isArray(content.thread) ? content.thread : []
    return {
        text: typeof text === 'string' && text.trim() !== shared.trim() ? text : null,
        thread: thread.flatMap(message =>
            isRecord(message) && typeof message.text === 'string' ? [message.text] : []
        ),
    }
}

/** Versions as a local draft keeps them; anything unexpected reads as none. */
export function parseVersions(value: unknown): ChannelVersions {
    if (!isRecord(value)) return {}
    return Object.fromEntries(
        Object.entries(value).flatMap(([channelId, version]) =>
            isRecord(version) &&
            (version.text === null || typeof version.text === 'string') &&
            Array.isArray(version.thread)
                ? [
                      [
                          channelId,
                          {
                              text: version.text,
                              thread: version.thread.filter(
                                  (message): message is string => typeof message === 'string'
                              ),
                          },
                      ],
                  ]
                : []
        )
    )
}
