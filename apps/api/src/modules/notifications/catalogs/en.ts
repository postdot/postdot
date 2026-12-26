import type { LocaleText } from '../messages'

export const catalogEn: LocaleText = {
    approval_waiting: {
        title: 'Approval requested',
        body: '{post} on {channel} is waiting for your approval.',
        genericBody: 'A publication is waiting for your approval.',
    },
    publication_failed: {
        title: 'Publication failed',
        body: '{post} on {channel} failed to publish.',
        genericBody: 'A publication failed to publish.',
    },
    publication_late: {
        title: 'Post not published, too late',
        body: '{post} ({channel}): Its time had passed by more than this project allows. Publish it now, choose a new time or cancel it.',
        genericBody:
            'Its time had passed by more than this project allows. Publish it now, choose a new time or cancel it.',
    },
    manual_due: {
        title: 'Publication due',
        body: '{post} on {channel} is due. Publish it by hand now.',
        genericBody: 'A manual publication is due. Publish it by hand now.',
    },
    client_review_decided: {
        approved: {
            title: 'Client approved the post',
            body: '{reviewer} approved {post}.',
            genericBody: 'A client approved a post.',
        },
        changesRequested: {
            title: 'Client requested changes',
            body: '{reviewer} asked for changes on {post}.',
            genericBody: 'A client asked for changes on a post.',
        },
    },
    post_comment_mention: {
        title: 'Mentioned in a comment',
        body: '{reviewer} mentioned you in a comment on {post}.',
        genericBody: 'Someone mentioned you in a comment.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Channel needs attention',
            body: '{channel} must be reconnected before the next post.',
            genericBody: 'A channel must be reconnected before the next post.',
        },
        failing: {
            title: 'Channel needs attention',
            body: '{channel} is failing calls.',
            genericBody: 'A channel is failing calls.',
        },
    },
    post_assigned: {
        title: 'Post assigned to you',
        body: '{post} was assigned to you.',
        genericBody: 'A post was assigned to you.',
    },
    actionLabel: 'Open publication',
    test: {
        title: 'Postdot test alert',
        body: 'This is a test alert from Postdot.',
    },
}
