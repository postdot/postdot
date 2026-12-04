import { isLinkedInPostUrn, linkedInCommentUrn, readLinkedInComments } from '@postdot/linkedin'

import type { PublicationComment } from '../comment-snapshot'
import {
    commentReadFailure,
    connectedCommentsReader,
    unavailableComments,
} from '../connected-comments-reader'
import { linkedInCommunityManagementEnabled } from './community-management'
import { prepareLinkedInAccessToken } from './credentials'

export const linkedInCommentsReader = connectedCommentsReader({
    id: 'linkedin',
    validRoot: isLinkedInPostUrn,
    async access(context, connection) {
        if (
            !(await linkedInCommunityManagementEnabled(
                context.publisher!,
                context.projectId,
                connection.credentialId
            ))
        )
            return 'application_disabled'
        const type = connection.destination?.type ?? 'member'
        if (type === 'member') {
            const credential = await context.publisher!.credentialStore.getPublisherCredential(
                context.projectId,
                connection.credentialId
            )
            const application = await context.publisher!.resolveLinkedInApplication(
                credential?.providerApplicationId ?? null
            )
            if (!application?.memberFeedRead) return 'application_disabled'
        }
        return connection.scopes.includes(`r_${type}_social_feed`) ? 'ok' : 'reconnect_required'
    },
    async read(context, connection, at) {
        const publisher = context.publisher!
        const root = context.externalId
        const signal = AbortSignal.timeout(10_000)
        try {
            const token = await prepareLinkedInAccessToken(
                {
                    credentials: publisher.credentialStore,
                    signal,
                    assertActive: async () => signal.throwIfAborted(),
                },
                { projectId: context.projectId, credentialId: connection.credentialId },
                { oauth: publisher.linkedin, resolveOAuth: publisher.resolveLinkedInOAuth }
            )
            if (token.kind === 'failed') return unavailableComments(root, at, 'not_authorized')
            const pending = [{ id: root, depth: 0 }]
            const comments: PublicationComment[] = []
            const seen = new Set<string>()
            const canReply = connection.scopes.includes(
                `w_${connection.destination?.type ?? 'member'}_social_feed`
            )
            let truncated = false
            for (
                let index = 0;
                index < pending.length && index < 12 && comments.length < 100;
                index++
            ) {
                const parent = pending[index]!
                const page = await readLinkedInComments(parent.id, token.accessToken, signal)
                if ('status' in page && page.status !== undefined) {
                    if (index === 0)
                        return unavailableComments(root, at, commentReadFailure(page.status))
                    truncated = true
                    break
                }
                truncated ||= page.truncated
                for (const element of page.elements) {
                    if (comments.length === 100) {
                        truncated = true
                        break
                    }
                    const id = element && linkedInCommentUrn(element)
                    if (!id || seen.has(id) || typeof element.message?.text !== 'string') {
                        truncated = true
                        continue
                    }
                    seen.add(id)
                    const createdAt = element.created?.time
                    comments.push({
                        id,
                        parentUri: parent.id,
                        depth: parent.depth,
                        availability: 'available',
                        authorDid: typeof element.actor === 'string' ? element.actor : null,
                        authorHandle: null,
                        text: element.message.text,
                        createdAt:
                            typeof createdAt === 'number' &&
                            Number.isSafeInteger(createdAt) &&
                            createdAt >= 0
                                ? createdAt
                                : null,
                        externalUrl: null,
                        canReply,
                    })
                    if ((element.commentsSummary?.totalFirstLevelComments ?? 0) > 0) {
                        if (parent.depth < 6) pending.push({ id, depth: parent.depth + 1 })
                        else truncated = true
                    }
                }
                if (index < pending.length - 1 && (index === 11 || comments.length === 100))
                    truncated = true
            }
            return { fetchedAt: at, rootUri: root, availability: 'available', truncated, comments }
        } catch {
            return unavailableComments(root, at, 'temporarily_unavailable')
        }
    },
})
