import type { PostdotClient } from '@postdot/client'
import { collectTargetEditorFields, type ChannelProfileImpactAssessment } from '@postdot/core'
import {
    builderRecord,
    compareBuilderRules,
    compareJsonBodyProperties,
    compareMappedRequests,
    compareQuery,
    editableProfile,
    isJsonBodyCreated,
    sameProfile,
    templatesFromPresets,
    type BuilderComparedRule,
    type BuilderField,
    type BuilderReason,
    type JsonBodyLeaf,
    type MappedRequestChange,
    type ShippedChannelProfile,
} from '@postdot/core/channel-rules'

import { listPublicationsPage, MobileApiError, parseApiError } from './api'
import { refusalWord } from './refusals'
import { read, routesOf, type Answer, type Call } from './routes'
import { studioKey, type StudioMessageKey, type StudioMessageParams } from './studio-messages'

/** What a channel accepts: its texts, its files and, for one of its own, the request it sends. */
export type Rules = Readonly<Record<string, unknown>>

interface RulesVersion {
    readonly id: string
    readonly revision?: number
    readonly profile: ShippedChannelProfile['profile']
}

interface RulesState {
    readonly channel: { readonly name: string }
    readonly active: RulesVersion
    readonly draft: RulesVersion | null
    readonly upgradeAvailable?: boolean
}

/** Rules the server keeps without applying them yet. */
export interface StoredRules {
    readonly id: string
    readonly revision: number | undefined
}

/** Rules that Postdot ships and that differ from those of the channel. */
export interface OfferedRules {
    readonly rules: Rules
    /** They are newer, not only what the channel started from. */
    readonly newer: boolean
}

export interface ChannelRules {
    readonly channel: string
    readonly active: Rules
    readonly current: Rules
    readonly stored: StoredRules | null
    readonly offered: OfferedRules | null
}

export type Impact = Pick<
    ChannelProfileImpactAssessment,
    'workingDrafts' | 'pendingTargets' | 'hasReviewRequired'
>

interface RulesRoutes {
    readonly 'channel-profile-presets': {
        readonly get: Call<{ readonly presets: readonly ShippedChannelProfile[] }>
    }
    projects(args: { readonly projectId: string }): {
        channels(args: { readonly channelId: string }): {
            readonly profile: { readonly get: Call<RulesState> }
            readonly 'profile-drafts': {
                readonly post: Call<
                    { readonly profile: RulesVersion },
                    { readonly profile: Rules; readonly expectedRevision?: number }
                >
            } & ((args: { readonly profileVersionId: string }) => {
                readonly preview: { readonly post: Call<{ readonly assessment: Impact }> }
                readonly activate: {
                    readonly post: Call<
                        { readonly assessment: Impact },
                        { readonly expectedRevision?: number }
                    >
                }
            })
        }
    }
}

const channelOf = (client: PostdotClient, projectId: string, channelId: string) =>
    routesOf<RulesRoutes>(client).projects({ projectId }).channels({ channelId })

/** What Postdot ships for this channel, when the channel has something else. */
export function offeredRules(
    { active, draft, upgradeAvailable = false }: RulesState,
    presets: readonly ShippedChannelProfile[]
): OfferedRules | null {
    // What was started and not applied is finished first.
    if (draft !== null) return null
    const { profile } = active
    if (profile.origin === 'built_in') {
        const shipped = presets.find(({ id }) => id === profile.id)
        if (shipped === undefined) return null
        const rules = editableProfile(shipped.profile)
        return upgradeAvailable || !sameProfile(rules, editableProfile(profile))
            ? { rules, newer: upgradeAvailable }
            : null
    }
    // A copy of a platform's rules made before the platform's own changed.
    const { execution } = profile
    if (!builderRecord(execution) || execution.kind !== 'built_in') return null
    const shipped = presets.find(
        ({ profile: { execution: other } }) =>
            builderRecord(other) &&
            other.kind === 'built_in' &&
            other.contractId === execution.contractId &&
            other.revision !== execution.revision
    )
    const copy = shipped === undefined ? undefined : templatesFromPresets([shipped])[0]
    return copy === undefined ? null : { rules: editableProfile(copy.profile), newer: true }
}

export async function readRules(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<ChannelRules> {
    const [state, { presets }] = await Promise.all([
        channelOf(client, projectId, channelId).profile.get().then(read),
        routesOf<RulesRoutes>(client)['channel-profile-presets'].get().then(read),
    ])
    const { active, draft } = state
    return {
        channel: state.channel.name,
        active: editableProfile(active.profile),
        current: editableProfile((draft ?? active).profile),
        stored: draft === null ? null : { id: draft.id, revision: draft.revision },
        offered: offeredRules(state, presets),
    }
}

/** The server found the rules themselves wrong, and says where. */
export class RulesRefusedError extends MobileApiError {
    constructor(
        readonly codes: readonly string[],
        readonly count: number
    ) {
        super(400, 'invalid_content', '')
        this.name = 'RulesRefusedError'
    }
}

/** Null when the refusal is about something else than what the rules say. */
export function rulesRefusal(status: number, error: unknown): RulesRefusedError | null {
    const value = builderRecord(error) && builderRecord(error.value) ? error.value : error
    const details = builderRecord(value) && builderRecord(value.error) ? value.error : value
    if (status !== 400 || !builderRecord(details) || !Array.isArray(details.issues)) return null
    const codes = details.issues.flatMap(issue =>
        builderRecord(issue) && typeof issue.code === 'string' ? [issue.code] : []
    )
    if (codes.length === 0) return null
    const count = typeof details.issueCount === 'number' ? details.issueCount : codes.length
    return new RulesRefusedError(codes, Math.max(count, codes.length))
}

/** Keeps the rules on the server without applying them. */
export async function storeRules(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    rules: Rules,
    stored: StoredRules | null
): Promise<StoredRules> {
    const answer: Answer<{ readonly profile: RulesVersion }> = await channelOf(
        client,
        projectId,
        channelId
    )['profile-drafts'].post({ profile: rules, ...expecting(stored) })
    if (answer.error !== null)
        throw (
            rulesRefusal(answer.status, answer.error) ?? parseApiError(answer.status, answer.error)
        )
    const { profile } = read(answer)
    return { id: profile.id, revision: profile.revision }
}

const expecting = (stored: StoredRules | null) =>
    stored?.revision === undefined ? {} : { expectedRevision: stored.revision }

/** What the stored rules change for the posts that wait. */
export async function weighRules(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    { id }: StoredRules
): Promise<Impact> {
    const draft = channelOf(client, projectId, channelId)['profile-drafts']({
        profileVersionId: id,
    })
    return read(await draft.preview.post()).assessment
}

export async function applyRules(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    stored: StoredRules
): Promise<Impact> {
    const draft = channelOf(client, projectId, channelId)['profile-drafts']({
        profileVersionId: stored.id,
    })
    return read(await draft.activate.post(expecting(stored))).assessment
}

export interface TouchedPost {
    readonly publicationId: string
    readonly review: boolean
    readonly draft: 'compatible' | 'review_required' | null
    readonly target: 'compatible' | 'review_required' | null
}

/** One line per publication, those to look at first. */
export function touchedPosts({ workingDrafts, pendingTargets }: Impact): readonly TouchedPost[] {
    const posts = new Map<string, TouchedPost>()
    for (const { id, kind, state } of [...workingDrafts, ...pendingTargets]) {
        const known = posts.get(id) ?? {
            publicationId: id,
            review: false,
            draft: null,
            target: null,
        }
        posts.set(id, {
            ...known,
            review: known.review || state === 'review_required',
            [kind === 'working_draft' ? 'draft' : 'target']: state,
        })
    }
    return [...posts.values()].sort((one, other) => Number(other.review) - Number(one.review))
}

/** The titles of these publications, by publication; one that has none is left out. */
export async function publicationTitles(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    ids: readonly string[]
): Promise<Readonly<Record<string, string>>> {
    const missing = new Set(ids)
    const titles: Record<string, string> = {}
    let cursor: string | undefined
    while (missing.size > 0) {
        const page = await listPublicationsPage(client, projectId, {
            channelId,
            includeSummary: false,
            ...(cursor === undefined ? {} : { cursor }),
        })
        for (const { id, postTitle, sourceExcerpt } of page.publications) {
            if (!missing.delete(id)) continue
            const title = postTitle?.trim() || sourceExcerpt?.trim()
            if (title) titles[id] = title
        }
        if (page.nextCursor === null) break
        cursor = page.nextCursor
    }
    return titles
}

const DIGITS = /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u0E50-\u0E59]/gu
const ZEROS = [0x0660, 0x06f0, 0x0966, 0x0e50]

/** A whole number, or an amount with decimals, as people type it in any of the app's languages. */
export function typedAmount(typed: string, decimals: boolean): number | null {
    const text = typed
        // Each of these sets of ten digits is written in order, from its own zero.
        .replaceAll(DIGITS, digit =>
            String(
                ZEROS.map(zero => digit.charCodeAt(0) - zero).find(
                    value => value >= 0 && value < 10
                ) ?? ''
            )
        )
        .trim()
        .replace(/[,\u066B]/u, '.')
    if (!(decimals ? /^(?:\d+\.?\d*|\.\d+)$/u : /^\d+$/u).test(text)) return null
    return Number(text)
}

type Say = (key: StudioMessageKey, params?: StudioMessageParams) => string

const reasonWords: Readonly<Record<BuilderReason, StudioMessageKey>> = {
    provider: studioKey('builder_provider'),
    relation: studioKey('builder_relation'),
    mismatch: studioKey('builder_mismatch'),
    complex: studioKey('builder_complex'),
}
export const reasonWord = (reason: BuilderReason): StudioMessageKey => reasonWords[reason]

export const families = ['image', 'video', 'audio', 'document'] as const
const familyWords: Readonly<Record<string, StudioMessageKey>> = {
    image: studioKey('media_filter_images'),
    video: studioKey('builder_videos'),
    audio: studioKey('media_filter_audio'),
    document: studioKey('media_filter_documents'),
}
export const textFormats = ['plain_text', 'markdown'] as const

/** An accepted format of a text, or family of files, in words. */
export function acceptedWord(value: string, say: Say): string {
    if (value === 'markdown') return 'Markdown'
    if (value === 'plain_text') return say('builder_plain_text')
    const word = familyWords[value]
    return word === undefined ? value : say(word)
}

const semanticWords: Readonly<Record<string, StudioMessageKey>> = {
    primary_text: studioKey('editor_source_body'),
    headline: studioKey('builder_title'),
    language: studioKey('builder_content_language'),
    ordered_media: studioKey('media_attachments_title'),
}
/** The names Postdot itself writes in a profile, in English. */
const ownTitles = ['Body', 'Headline', 'Language', 'Media', 'Text']

/** The parts of a post a request can carry, by their place in it. */
export const contentParts = (rules: unknown, say: Say) =>
    collectTargetEditorFields(rules).map(({ path, label, semantic }) => {
        const word = semanticWords[semantic]
        return { path, label: word !== undefined && ownTitles.includes(label) ? say(word) : label }
    })

/** What a part of the post is called: the name its rules give it, or Postdot's word. */
export function partTitle(rules: unknown, field: Pick<BuilderField, 'key' | 'semantic'>, say: Say) {
    const schema = builderRecord(rules) ? rules.contentSchema : null
    const properties = builderRecord(schema) ? schema.properties : null
    const part = builderRecord(properties) ? properties[field.key] : null
    const title = builderRecord(part) && typeof part.title === 'string' ? part.title.trim() : ''
    const word = semanticWords[field.semantic]
    if (title !== '' && !ownTitles.includes(title)) return title
    return word === undefined ? field.key : say(word)
}

const issueWords: Readonly<Record<string, StudioMessageKey>> = {
    'profile.object_required': studioKey('profile_issue_object'),
    'profile.array_required': studioKey('profile_issue_array'),
    'profile.string_required': studioKey('profile_issue_string'),
    'profile.number_required': studioKey('profile_issue_number'),
    'profile.boolean_required': studioKey('profile_issue_boolean'),
    'profile.root_object_required': studioKey('profile_issue_root_object'),
    'schema.root_object_required': studioKey('profile_issue_root_object'),
    'profile.execution_identity_required': studioKey('profile_issue_execution_identity'),
    'binding.id_blank': studioKey('profile_issue_nonblank'),
    'capability.revision_blank': studioKey('profile_issue_nonblank'),
    'binding.id_duplicate': studioKey('profile_issue_duplicate'),
    'binding.path_duplicate': studioKey('profile_issue_duplicate'),
    'capability.binding_duplicate': studioKey('profile_issue_duplicate'),
    'binding.path_invalid': studioKey('profile_issue_pointer'),
    'binding.path_missing': studioKey('profile_issue_schema_field'),
    'capability.binding_missing': studioKey('profile_issue_binding'),
    'binding.media_array_required': studioKey('profile_issue_media_array'),
    'capability.limit_invalid': studioKey('profile_issue_limit'),
    'capability.range_invalid': studioKey('profile_issue_range'),
    'capability.formats_invalid': studioKey('profile_issue_formats'),
    'capability.media_types_required': studioKey('profile_issue_media_types'),
    'capability.media_types_duplicate': studioKey('profile_issue_media_types'),
    'capability.weighted_algorithm_required': studioKey('profile_issue_weighted_algorithm'),
    'capability.weighted_algorithm_invalid': studioKey('profile_issue_weighted_algorithm'),
    'capability.self_relation': studioKey('profile_issue_self_relation'),
    'schema.keyword_forbidden': studioKey('profile_issue_schema_keyword'),
    'schema.dialect_required': studioKey('profile_issue_schema_dialect'),
}

/** Everything the server found wrong, each once, and how many it did not name. */
export function refusedLines({ codes, count }: RulesRefusedError, say: Say): readonly string[] {
    const words = codes.map(code => say(issueWords[code] ?? studioKey('profile_issue_general')))
    return [
        ...new Set(words),
        ...(count > codes.length
            ? [say('profile_issue_more', { count: count - codes.length })]
            : []),
    ]
}

/** Why rules were not kept, whether the server refused them or something else happened. */
export const rulesFailure = (error: unknown, say: Say): string =>
    error instanceof RulesRefusedError
        ? [say('profile_definition_invalid'), ...refusedLines(error, say)].join('\n')
        : say(refusalWord(error))

export interface RuleLine {
    readonly key: string
    readonly label: string
    readonly value: string
}

function ruleLabel(rule: BuilderComparedRule, kind: BuilderField['kind'], say: Say): string {
    switch (rule) {
        case 'present':
            return say('builder_field_present')
        case 'required':
            return say('builder_required')
        case 'maximum':
            return kind === 'media' ? say('builder_max_files') : say('builder_max_length')
        case 'formats':
            return say('builder_formats')
        case 'families':
            return say('builder_media_types')
        case 'maxBytes':
            return say('builder_max_bytes')
        case 'maxGraphemes':
            return say('builder_grapheme_limit')
        case 'maxWeightedLength':
            return say('builder_weighted_limit')
    }
}

function ruleValue(
    value: BuilderField[BuilderComparedRule],
    rule: BuilderComparedRule,
    say: Say,
    number: (value: number) => string
): string {
    if (value === undefined) return say('builder_no_extra_limit')
    if (typeof value === 'boolean')
        return value ? say('editor_target_yes') : say('editor_target_no')
    if (typeof value === 'number')
        return rule === 'maxBytes' ? `${number(value / 1_000_000)} MB` : number(value)
    return value.map(item => acceptedWord(item, say)).join(', ') || say('editor_target_no_values')
}

/** What a part accepts, to read: its limits when it cannot be changed. */
export function partLines(
    field: BuilderField,
    say: Say,
    number: (value: number) => string
): readonly RuleLine[] {
    const rules: readonly BuilderComparedRule[] =
        field.kind === 'media'
            ? field.maximum === 0
                ? ['maximum']
                : ['maximum', 'families', 'maxBytes']
            : field.semantic === 'language'
              ? ['required']
              : ['required', 'maximum', 'maxGraphemes', 'maxWeightedLength', 'formats']
    return rules
        .filter(rule => field[rule] !== undefined)
        .map(rule => ({
            key: rule,
            label: ruleLabel(rule, field.kind, say),
            value: ruleValue(field[rule], rule, say, number),
        }))
}

export interface RulesChange {
    readonly key: string
    readonly part: string
    readonly rule: string
    readonly before: string
    readonly after: string
}

/** What the new rules change from those in use, in words. */
export function rulesChanges(
    before: Rules,
    after: Rules,
    say: Say,
    number: (value: number) => string
): readonly RulesChange[] {
    const absent = say('request_body_absent')
    const quoted = (value: string | undefined | null) => (value == null ? absent : `“${value}”`)
    const body = say('request_json_body')
    return [
        ...compareBuilderRules(before, after).map(change => ({
            key: `${change.field.id}-${change.rule}`,
            part: partTitle(change.after === false ? before : after, change.field, say),
            rule: ruleLabel(change.rule, change.field.kind, say),
            before: ruleValue(change.before, change.rule, say, number),
            after: ruleValue(change.after, change.rule, say, number),
        })),
        ...(isJsonBodyCreated(before, after)
            ? [
                  {
                      key: 'body-created',
                      part: body,
                      rule: say('request_body_format'),
                      before: absent,
                      after: say('request_body_object'),
                  },
              ]
            : []),
        ...compareJsonBodyProperties(before, after).map(change => ({
            key: `body-${change.name}`,
            part: body,
            rule: change.name,
            before: leafWord(change.before, say),
            after: leafWord(change.after, say),
        })),
        ...compareQuery(before, after).map(change => ({
            key: `query-${change.name}`,
            part: say('request_query'),
            rule: change.name,
            before: quoted(change.before),
            after: quoted(change.after),
        })),
        ...compareMappedRequests(before, after).map(change => ({
            key: `http-${change.key}`,
            part: say('request_title'),
            rule: requestWord(change, say),
            before: change.before ?? say('request_not_extracted'),
            after: change.after ?? say('request_not_extracted'),
        })),
    ]
}

const requestWords = {
    method: studioKey('request_method'),
    successStatuses: studioKey('request_success'),
    retryableStatuses: studioKey('request_retryable'),
    rejectedStatuses: studioKey('request_rejected'),
    ambiguousStatuses: studioKey('request_ambiguous'),
    externalIdPointer: studioKey('request_external_id'),
    externalUrlPointer: studioKey('request_external_url'),
} as const
export const requestPart = (part: keyof typeof requestWords): StudioMessageKey => requestWords[part]

const requestWord = ({ key, segmentIndex }: MappedRequestChange, say: Say): string =>
    segmentIndex === undefined
        ? say(requestWords[key as keyof typeof requestWords])
        : say('request_segment', { number: segmentIndex + 1 })

function leafWord(leaf: JsonBodyLeaf | undefined, say: Say): string {
    if (leaf === undefined) return say('request_body_absent')
    if (leaf.kind === 'content') return say('request_body_content', { path: leaf.pointer })
    if (leaf.value === null) return say('request_body_null')
    return typeof leaf.value === 'string' ? `“${leaf.value}”` : String(leaf.value)
}
