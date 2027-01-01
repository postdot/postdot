import Type, { type Static } from 'typebox'
import { Check } from 'typebox/value'

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const date = Type.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })
const timestamp = Type.Integer({ minimum: 0 })

export const assistantQueueState = Type.Union([
    Type.Literal('draft'),
    Type.Literal('scheduled'),
    Type.Literal('published'),
])
export const assistantHistoryProvider = Type.Union([
    Type.Literal('bluesky'),
    Type.Literal('mastodon'),
    Type.Literal('dailydev'),
    Type.Literal('devto'),
    Type.Literal('facebook'),
    Type.Literal('instagram'),
    Type.Literal('x'),
    Type.Literal('linkedin'),
])

// Store the selection made by the tool; Studio reads the selected records with live access.
export const assistantBlockSchema = Type.Union([
    Type.Object({
        kind: Type.Literal('post-preview'),
        projectId: id,
        publicationId: id,
        postId: id,
    }),
    Type.Object({
        kind: Type.Literal('publication-list'),
        projectId: id,
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
        publicationIds: Type.Array(id, { maxItems: 10, uniqueItems: true }),
        channelId: Type.Optional(id),
        state: Type.Optional(assistantQueueState),
        more: Type.Boolean(),
    }),
    Type.Object({
        kind: Type.Literal('calendar-extract'),
        projectId: id,
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
        publicationIds: Type.Array(id, { maxItems: 100, uniqueItems: true }),
        date,
        view: Type.Union([Type.Literal('week'), Type.Literal('month')]),
        from: timestamp,
        to: timestamp,
        more: Type.Boolean(),
    }),
    Type.Object({
        kind: Type.Literal('performance-chart'),
        projectId: id,
        publicationId: id,
        provider: assistantHistoryProvider,
        metric: Type.String({ pattern: '^[A-Za-z][A-Za-z0-9_]{0,63}$' }),
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
        observationIds: Type.Array(id, { maxItems: 100, uniqueItems: true }),
        from: Type.Optional(timestamp),
        to: Type.Optional(timestamp),
    }),
    Type.Object({
        kind: Type.Literal('choices'),
        question: Type.String({ minLength: 1, maxLength: 200 }),
        options: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), {
            minItems: 2,
            maxItems: 5,
            uniqueItems: true,
        }),
    }),
    // A preference saved from a memory card (ADR-106); Undo is answered from the server copy.
    Type.Object({
        kind: Type.Literal('guideline-saved'),
        entryId: id,
        statement: Type.String({ minLength: 1, maxLength: 600 }),
        projectName: Type.String({ minLength: 1, maxLength: 200 }),
    }),
    Type.Object({
        kind: Type.Literal('memory-saved'),
        entryId: id,
        statement: Type.String({ minLength: 1, maxLength: 400 }),
        scope: Type.Union([Type.Literal('all_projects'), Type.Literal('project')]),
        projectName: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
        replaced: Type.Integer({ minimum: 0, maximum: 100 }),
    }),
    // Web pages a draft relies on, shown next to it (SPEC-019); never part of the post.
    Type.Object({
        kind: Type.Literal('web-sources'),
        sources: Type.Array(
            Type.Object({
                url: Type.String({ minLength: 1, maxLength: 2048, pattern: '^https?://' }),
                title: Type.String({ minLength: 1, maxLength: 200 }),
                retrievedAt: timestamp,
            }),
            { minItems: 1, maxItems: 10 }
        ),
    }),
    // The project's channels; Studio reads them live with the person's access.
    Type.Object({
        kind: Type.Literal('channel-list'),
        projectId: id,
        channelIds: Type.Array(id, { maxItems: 50, uniqueItems: true }),
        more: Type.Boolean(),
    }),
    // The same delivery projection the Performance page shows: key numbers and a daily bar
    // series. Studio reads the report live for the stored period.
    Type.Object({
        kind: Type.Literal('analytics-overview'),
        projectId: id,
        timeZone: Type.String({ minLength: 1, maxLength: 100 }),
        days: Type.Union([Type.Literal(7), Type.Literal(30), Type.Literal(90)]),
        channelId: Type.Optional(id),
    }),
    // One image the assistant generated and approved. Studio reads the asset live with the
    // person's access; the prompt and model name the generation that produced it.
    Type.Object({
        kind: Type.Literal('media-asset'),
        projectId: id,
        mediaAssetId: id,
        jobId: id,
        prompt: Type.String({ minLength: 1, maxLength: 2000 }),
        model: Type.String({ minLength: 1, maxLength: 200 }),
    }),
    // A design of the image editor the assistant made or changed. Studio draws its latest saved
    // version and opens it in the editor.
    Type.Object({
        kind: Type.Literal('image-design'),
        projectId: id,
        designId: id,
        name: Type.String({ minLength: 1, maxLength: 240 }),
    }),
    // One long-running generation (a video) the assistant queued and approved. There is
    // no asset yet: Studio shows the job and reads the library again when it completes.
    Type.Object({
        kind: Type.Literal('media-generation-job'),
        projectId: id,
        jobId: id,
        modality: Type.Union([Type.Literal('video'), Type.Literal('audio')]),
        status: Type.Union([
            Type.Literal('queued'),
            Type.Literal('submitting'),
            Type.Literal('running'),
            Type.Literal('submit_ambiguous'),
            Type.Literal('completed'),
            Type.Literal('failed'),
            Type.Literal('cancelled'),
        ]),
        prompt: Type.String({ minLength: 1, maxLength: 2000 }),
        model: Type.String({ minLength: 1, maxLength: 200 }),
        durationSeconds: Type.Optional(Type.Integer({ minimum: 3, maximum: 15 })),
        aspectRatio: Type.Optional(
            Type.Union([Type.Literal('16:9'), Type.Literal('9:16'), Type.Literal('1:1')])
        ),
    }),
    // A picture or a clip of the library, shown because the person asked to see it.
    Type.Object({
        kind: Type.Literal('media-picture'),
        projectId: id,
        mediaAssetId: id,
        name: Type.String({ minLength: 1, maxLength: 240 }),
    }),
    // One public comment, as it was read. With a reply, the person posts it themselves where the
    // comment is: Postdot cannot.
    Type.Object({
        kind: Type.Literal('comment'),
        projectId: id,
        publicationId: id,
        author: Type.String({ maxLength: 200 }),
        text: Type.String({ minLength: 1, maxLength: 5000 }),
        publishedAt: timestamp,
        channelName: Type.String({ minLength: 1, maxLength: 200 }),
        url: Type.Optional(Type.String({ maxLength: 2048, pattern: '^https?://' })),
        reply: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })),
    }),
    // Versions of one post, for one choice (ADR-121): read live, with what was chosen since.
    Type.Object({ kind: Type.Literal('versions'), projectId: id, versionsId: id }),
    // A sentence about how the project speaks, proposed or kept; the answer is read live.
    Type.Object({ kind: Type.Literal('voice-note'), projectId: id, noteId: id }),
    // A way of going about posts (ADR-122): proposed, kept or refused, read live.
    Type.Object({ kind: Type.Literal('method'), projectId: id, methodId: id }),
    // Something the person connects themselves: a service the project reads, or an account that
    // posts. What they type goes from the card to the server; no model and no message holds it.
    Type.Object({
        kind: Type.Literal('connect'),
        projectId: id,
        projectName: Type.String({ minLength: 1, maxLength: 200 }),
        /** github, notion, or the id of a network. */
        what: Type.String({ pattern: '^[a-z0-9-]{1,60}$' }),
        /** The repository it is for, as owner/name. */
        about: Type.Optional(
            Type.String({ pattern: '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$' })
        ),
        channelId: Type.Optional(id),
        /** What they said of the account: its handle, or the address of its server. */
        account: Type.Optional(Type.String({ minLength: 1, maxLength: 253 })),
        /** What was connected after this answers it. */
        askedAt: timestamp,
    }),
    // A bot that was just created: the line leads to it.
    Type.Object({
        kind: Type.Literal('bot'),
        dotId: id,
        name: Type.String({ minLength: 1, maxLength: 60 }),
        face: Type.String({ minLength: 1, maxLength: 200 }),
    }),
    // The person's notification inbox. Notifications stay session-only, so the tool stores no
    // selection: Studio reads the latest items live with the person's session.
    Type.Object({
        kind: Type.Literal('notification-inbox'),
        projectId: Type.Optional(id),
        limit: Type.Integer({ minimum: 1, maximum: 10 }),
    }),
])

export type AssistantBlock = Static<typeof assistantBlockSchema>

export function readAssistantBlock(value: unknown): AssistantBlock | undefined {
    return Check(assistantBlockSchema, value) ? value : undefined
}

export const assistantDisplayToolNames = [
    'show_post_preview',
    'show_publications',
    'show_calendar',
    'show_performance',
    'show_choices',
    'show_channels',
    'show_analytics',
    'show_notifications',
] as const
