import { Option, type Command } from 'commander'

import {
    commaSeparatedIds,
    nonnegativeInteger,
    readJsonArray,
    readJsonObject,
    textOrNone,
} from './input'
import { commandAt, runOperation, useProject, requireConfirmation } from './operation-commands'

export function registerPublicationOperations(program: Command) {
    {
        const command = useProject(
            commandAt(
                program,
                'publications platform-review list',
                'List platform actions awaiting review.'
            )
        )
        command.requiredOption('--publication <id>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['platform-review'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications platform-review resolve',
                'Record what you observed after checking the platform.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <id>', 'Publication id')
        command.requiredOption('--attempt-id <id>', 'Attempt id from platform-review list')
        command.addOption(
            new Option('--action <action>', 'Platform action')
                .choices(['edit', 'pin', 'like', 'repost', 'remove', 'comment', 'reply', 'quote'])
                .makeOptionMandatory()
        )
        command.addOption(
            new Option('--observed <outcome>', 'Observed outcome')
                .choices(['done', 'not_done'])
                .makeOptionMandatory()
        )
        command.option(
            '--external-id <id>',
            'Platform identifier of a completed quote post, repost or comment'
        )
        command.option('--external-url <url>', 'URL of the published quote post, if available')
        runOperation<{
            publication: string
            attemptId: string
            action: 'edit' | 'pin' | 'like' | 'repost' | 'remove' | 'comment' | 'reply' | 'quote'
            observed: 'done' | 'not_done'
            externalId?: string
            externalUrl?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['platform-review'].post({
                    action: options.action,
                    attemptId: options.attemptId,
                    observed: options.observed,
                    externalId: options.externalId,
                    externalUrl: options.externalUrl,
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publications tags list', 'List tags assigned to a publication.')
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--include-archived', 'Include archived')
        runOperation<{ publication: string; includeArchived?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .tags.get({ query: { includeArchived: options.includeArchived } })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publications tags replace', 'Replace a publication tag set.')
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption('--tag-ids <value>', 'Tag ids', commaSeparatedIds)
        runOperation<{ publication: string; tagIds: string[] }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .tags.put({ tagIds: options.tagIds })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'posts show', 'Read the current source post revision.')
        )
        command.requiredOption('--post <value>', 'Post id')
        command.option('--include-publications', 'Include the publications of this post')
        runOperation<{ post: string; includePublications?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .get({ query: { includePublications: options.includePublications } })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'posts pending-quotes list',
                'List quotes kept on a post until it is published.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        runOperation<{ post: string }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .posts({ postId: options.post })
                ['pending-quotes'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'posts pending-quotes add',
                'Keep a quote from another account on a post. Postdot never publishes it.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        command.requiredOption('--label <text>', 'Who posts the quote')
        command.requiredOption('--text <text>', 'Quote text')
        runOperation<{ post: string; label: string; text: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    ['pending-quotes'].post({ label: options.label, text: options.text })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'posts pending-quotes remove',
                'Remove a kept quote once it is posted or no longer wanted.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        command.requiredOption('--quote <id>', 'Pending quote id')
        runOperation<{ post: string; quote: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    ['pending-quotes']({ quoteId: options.quote })
                    .delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'posts save-source',
                'Save the shared source without modifying destinations.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        command.requiredOption(
            '--expected-source-revision <value>',
            'Expected source revision',
            nonnegativeInteger
        )
        command.requiredOption('--source-content-file <file>', 'Source content JSON file')
        runOperation<{ post: string; expectedSourceRevision: number; sourceContentFile: string }>(
            command,
            'project',
            async ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .posts({ postId: options.post })
                    .patch({
                        expectedSourceRevision: options.expectedSourceRevision,
                        sourceContent: await readJsonObject(options.sourceContentFile),
                    })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'posts add-destinations',
                'Add unscheduled destination drafts to an existing source post.'
            )
        )
        command.requiredOption('--post <value>', 'Post id')
        command.requiredOption(
            '--expected-source-revision <value>',
            'Expected source revision',
            nonnegativeInteger
        )
        command.option('--confirm-existing-channels', 'Confirm existing channels')
        command.requiredOption('--publications-file <file>', 'Publications JSON file')
        runOperation<{
            post: string
            expectedSourceRevision: number
            confirmExistingChannels?: boolean
            publicationsFile: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .posts({ postId: options.post })
                .destinations.post({
                    expectedSourceRevision: options.expectedSourceRevision,
                    confirmExistingChannels: options.confirmExistingChannels,
                    publications: await readJsonArray(options.publicationsFile),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications destination',
                'Read current destination confirmation and captured execution identities.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .destination.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications confirm-destination',
                'Explicitly accept the current destination for an existing selected target.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--expected-target-revision-id <value>',
            'Expected target revision id (use none to clear)',
            textOrNone
        )
        runOperation<{
            publication: string
            expectedRevision: number
            expectedTargetRevisionId: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['confirm-destination'].post({
                    expectedRevision: options.expectedRevision,
                    expectedTargetRevisionId:
                        options.expectedTargetRevisionId === 'none'
                            ? null
                            : options.expectedTargetRevisionId,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications approvals list',
                'List publications awaiting human approval.'
            )
        )

        runOperation(command, 'project', ({ client, projectId }) =>
            client.api.projects({ projectId }).publications['approval-requests'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications delete-draft',
                'Delete a publication that is still a draft.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications duplicate',
                'Create an independent copy of a draft publication.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--locale <code>', 'Language of the copy marker in the title')
        runOperation<{ publication: string; locale?: string }>(
            command,
            'project',
            ({ client, projectId, options }) => {
                const route = client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication }).duplicate
                return route.post(
                    options.locale === undefined
                        ? undefined
                        : ({ locale: options.locale } as Parameters<typeof route.post>[0])
                )
            }
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications approvals submit',
                'Submit a proposed publication schedule for human approval.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption(
            '--expected-draft-revision <value>',
            'Expected draft revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--proposed-scheduled-at <value>',
            'Proposed scheduled at',
            nonnegativeInteger
        )
        runOperation<{
            publication: string
            expectedDraftRevision: number
            proposedScheduledAt: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['approval-request'].post({
                    expectedDraftRevision: options.expectedDraftRevision,
                    proposedScheduledAt: options.proposedScheduledAt,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications review-links list',
                'List the review links shared for a publication.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['review-links'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications review-links create',
                'Share an unpublished post with a reviewer outside the project through an expiring link, with or without a pending approval request. The reviewer decides once and the decision only records feedback on the post; it never decides a team approval request.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--request <value>', 'Approval request id, when the link hangs on one')
        command.requiredOption('--reviewer <value>', 'Reviewer name')
        command.option('--email <value>', 'Reviewer email, for display only')
        command.option(
            '--days <value>',
            'Days the link stays valid: 1, 7 or 30',
            nonnegativeInteger
        )
        runOperation<{
            publication: string
            request?: string
            reviewer: string
            email?: string
            days?: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['review-links'].post({
                    ...(options.request === undefined ? {} : { requestId: options.request }),
                    reviewerName: options.reviewer,
                    ...(options.email === undefined ? {} : { reviewerEmail: options.email }),
                    expiresInDays: (options.days ?? 7) as 1 | 7 | 30,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications review-links revoke',
                'Turn a review link off so it stops opening the post.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption('--review-link <value>', 'Review link id')
        runOperation<{ publication: string; reviewLink: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['review-links']({ reviewLinkId: options.reviewLink })
                    .delete()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications approvals approve',
                'Approve a publication and schedule the reviewed revision.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--cadence-confirmation <value>', 'Cadence confirmation')
        command.option('--scheduled-at <value>', 'Scheduled at', nonnegativeInteger)
        command.option('--publish-now', 'Publish now')
        runOperation<{
            publication: string
            cadenceConfirmation?: string
            scheduledAt?: number
            publishNow?: boolean
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['approval-request'].approve.post({
                    cadenceConfirmation: options.cadenceConfirmation,
                    scheduledAt: options.scheduledAt,
                    publishNow: options.publishNow,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications approvals reject',
                'Reject a publication approval request.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--rejection-reason <value>', 'Rejection reason')
        runOperation<{ publication: string; rejectionReason?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['approval-request'].reject.post({ rejectionReason: options.rejectionReason })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publications adoptions', 'listPublicationDraftAdoptions.')
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .draft.adoptions.get()
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publications assess-adoption', 'assessPublicationDraftAdoption.')
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--expected-source-revision <value>',
            'Expected source revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--expected-profile-version-id <value>',
            'Expected profile version id'
        )
        command.requiredOption('--active-profile-version-id <value>', 'Active profile version id')
        command.requiredOption('--target-content-file <file>', 'Target content JSON file')
        command.option('--previous-local-content-file <file>', 'Previous local content JSON file')
        runOperation<{
            publication: string
            expectedRevision: number
            expectedSourceRevision: number
            expectedProfileVersionId: string
            activeProfileVersionId: string
            targetContentFile: string
            previousLocalContentFile?: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                .draft['assess-adoption'].post({
                    expectedRevision: options.expectedRevision,
                    expectedSourceRevision: options.expectedSourceRevision,
                    expectedProfileVersionId: options.expectedProfileVersionId,
                    activeProfileVersionId: options.activeProfileVersionId,
                    targetContent: await readJsonObject(options.targetContentFile),
                    previousLocalContent:
                        options.previousLocalContentFile === undefined
                            ? undefined
                            : await readJsonObject(options.previousLocalContentFile),
                })
        )
    }
    {
        const command = useProject(
            commandAt(program, 'publications adopt-profile', 'adoptPublicationDraftProfile.')
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--expected-source-revision <value>',
            'Expected source revision',
            nonnegativeInteger
        )
        command.requiredOption(
            '--expected-profile-version-id <value>',
            'Expected profile version id'
        )
        command.requiredOption('--active-profile-version-id <value>', 'Active profile version id')
        command.requiredOption('--target-content-file <file>', 'Target content JSON file')
        command.option('--previous-local-content-file <file>', 'Previous local content JSON file')
        runOperation<{
            publication: string
            expectedRevision: number
            expectedSourceRevision: number
            expectedProfileVersionId: string
            activeProfileVersionId: string
            targetContentFile: string
            previousLocalContentFile?: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                .draft['adopt-profile'].post({
                    expectedRevision: options.expectedRevision,
                    expectedSourceRevision: options.expectedSourceRevision,
                    expectedProfileVersionId: options.expectedProfileVersionId,
                    activeProfileVersionId: options.activeProfileVersionId,
                    targetContent: await readJsonObject(options.targetContentFile),
                    previousLocalContent:
                        options.previousLocalContentFile === undefined
                            ? undefined
                            : await readJsonObject(options.previousLocalContentFile),
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications rebase',
                'Rebase a stale publication draft onto the current source.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.option(
            '--expected-source-revision <value>',
            'Expected source revision',
            nonnegativeInteger
        )
        command.option('--replace-content', 'Replace content')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{
            publication: string
            expectedSourceRevision?: number
            replaceContent?: boolean
            expectedRevision: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                .draft.rebase.post({
                    expectedSourceRevision: options.expectedSourceRevision,
                    replaceContent: options.replaceContent,
                    expectedRevision: options.expectedRevision,
                })
        )
    }

    {
        const command = useProject(
            commandAt(
                program,
                'publications comments get',
                'Read the stored comment snapshot for a published publication.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .comments.get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications comments refresh',
                'Refresh the latest public comment snapshot from the platform.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .comments.refresh.post({})
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications comments replies',
                'Read outgoing conversation reply history for a publication.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        command.option('--before <value>', 'Cursor reply id')
        runOperation<{ publication: string; before?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    .comments.replies.get(
                        options.before ? { query: { before: options.before } } : undefined
                    )
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications comments reply',
                'Send a public text reply to a stored comment.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption('--parent <value>', 'Parent comment id or URI')
        command.requiredOption('--text <value>', 'Reply text')
        command.option('--request-id <value>', 'Client request UUID for idempotent retries')
        runOperation<{
            publication: string
            parent: string
            text: string
            requestId?: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                .comments.replies.post({
                    requestId: options.requestId ?? crypto.randomUUID(),
                    parentUri: options.parent,
                    text: options.text,
                })
        )
    }

    {
        const command = useProject(
            commandAt(
                program,
                'publications first-comment get',
                'Read prepared first comment and its independent outcome.'
            )
        )
        command.requiredOption('--publication <value>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['first-comment'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications first-comment set',
                'Save and enable a prepared first comment.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption('--text <value>', 'Text')
        command.requiredOption('--delay-seconds <value>', 'Delay seconds', nonnegativeInteger)
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{
            publication: string
            text: string
            delaySeconds: number
            expectedRevision: number
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['first-comment'].put({
                    text: options.text,
                    delaySeconds: options.delaySeconds,
                    expectedRevision: options.expectedRevision,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications first-comment cancel',
                'Cancel an unclaimed prepared first comment.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.requiredOption(
            '--expected-revision <value>',
            'Expected revision',
            nonnegativeInteger
        )
        runOperation<{ publication: string; expectedRevision: number }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['first-comment'].cancel.post({ expectedRevision: options.expectedRevision })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications edit-details',
                'Read fields that can be edited on the platform.'
            )
        )
        command.requiredOption('--publication <id>', 'Publication id')
        runOperation<{ publication: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['edit-remote'].get()
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications edit-remote',
                'Edit a published publication on its platform.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <id>', 'Publication id')
        command.requiredOption(
            '--expected-external-id <id>',
            'External identifier returned by edit-details'
        )
        command.option('--expected-revision <id>', 'Revision returned by edit-details, if present')
        command.requiredOption(
            '--request-id <id>',
            'Unique identifier to reuse when retrying the same request'
        )
        command.requiredOption('--content-file <path>', 'JSON file containing the fields to update')
        runOperation<{
            publication: string
            expectedExternalId: string
            expectedRevision?: string
            requestId: string
            contentFile: string
        }>(command, 'project', async ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['edit-remote'].post({
                    requestId: options.requestId,
                    expectedExternalId: options.expectedExternalId,
                    expectedRevision: options.expectedRevision ?? null,
                    content: await readJsonObject(options.contentFile),
                })
        )
    }
    for (const action of ['like', 'repost'] as const) {
        const details = useProject(
            commandAt(
                program,
                `publications ${action}-details`,
                `Read ${action} availability and state.`
            )
        )
        details.requiredOption('--publication <id>', 'Publication id')
        details.option('--refresh', 'Read the current state from the platform')
        runOperation<{ publication: string; refresh?: boolean }>(
            details,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['engagement-remote'].get({
                        query: { action, refresh: options.refresh ? 'true' : undefined },
                    })
        )
        for (const active of [true, false]) {
            const verb = active ? action : action === 'like' ? 'unlike' : 'undo-repost'
            const command = useProject(
                commandAt(
                    program,
                    `publications ${verb}-remote`,
                    `Change the ${action} state on the platform.`
                )
            )
            requireConfirmation(command)
            command.requiredOption('--publication <id>', 'Publication id')
            command.requiredOption(
                '--expected-external-id <id>',
                `External identifier returned by ${action}-details`
            )
            command.option(
                '--expected-revision <id>',
                `Revision returned by ${action}-details, if present`
            )
            command.requiredOption(
                '--request-id <id>',
                'Unique identifier to reuse when retrying the same request'
            )
            runOperation<{
                publication: string
                expectedExternalId: string
                expectedRevision?: string
                requestId: string
            }>(command, 'project', ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['engagement-remote'].post({
                        action,
                        active,
                        requestId: options.requestId,
                        expectedExternalId: options.expectedExternalId,
                        expectedRevision: options.expectedRevision ?? null,
                    })
            )
        }
    }
    {
        const command = useProject(
            commandAt(program, 'publications pin-details', 'Read pin availability and state.')
        )
        command.requiredOption('--publication <id>', 'Publication id')
        command.option('--refresh', 'Read the current pin from the platform')
        runOperation<{ publication: string; refresh?: boolean }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['pin-remote'].get({ query: options.refresh ? { refresh: 'true' } : {} })
        )
    }
    for (const pinned of [true, false]) {
        const action = pinned ? 'pin' : 'unpin'
        const command = useProject(
            commandAt(
                program,
                `publications ${action}-remote`,
                `${pinned ? 'Pin' : 'Unpin'} a published publication on its platform.`
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <id>', 'Publication id')
        command.requiredOption(
            '--expected-external-id <id>',
            'External identifier returned by pin-details'
        )
        command.option('--expected-revision <id>', 'Revision returned by pin-details, if present')
        command.requiredOption(
            '--request-id <id>',
            'Unique identifier to reuse when retrying the same request'
        )
        runOperation<{
            publication: string
            expectedExternalId: string
            expectedRevision?: string
            requestId: string
        }>(command, 'project', ({ client, projectId, options }) =>
            client.api
                .projects({ projectId })
                .publications({ publicationId: options.publication })
                ['pin-remote'].post({
                    requestId: options.requestId,
                    expectedExternalId: options.expectedExternalId,
                    expectedRevision: options.expectedRevision ?? null,
                    pinned,
                })
        )
    }
    {
        const command = useProject(
            commandAt(
                program,
                'publications remove-remote',
                'Remove a published publication from its remote platform.'
            )
        )
        requireConfirmation(command)
        command.requiredOption('--publication <value>', 'Publication id')
        command.option(
            '--expected-external-id <value>',
            'Expected remote post identifier to verify before removing'
        )
        runOperation<{ publication: string; expectedExternalId?: string }>(
            command,
            'project',
            ({ client, projectId, options }) =>
                client.api
                    .projects({ projectId })
                    .publications({ publicationId: options.publication })
                    ['remove-remote'].post(
                        options.expectedExternalId
                            ? { expectedExternalId: options.expectedExternalId }
                            : {}
                    )
        )
    }
}
