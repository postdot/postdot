import type { LocaleText } from '../messages'

export const catalogKo: LocaleText = {
    approval_waiting: {
        title: '승인 요청됨',
        body: '{channel}의 {post} 승인을 기다리고 있습니다.',
        genericBody: '게시물이 승인을 기다리고 있습니다.',
    },
    publication_failed: {
        title: '게시 실패',
        body: '{channel}의 {post}를 게시하지 못했습니다.',
        genericBody: '게시물을 게시하지 못했습니다.',
    },
    publication_late: {
        title: '게시되지 않음, 너무 늦음',
        body: '{post} ({channel}): 예정 시각이 이 프로젝트에서 허용하는 시간보다 더 지났습니다. 지금 게시하거나 새 시각을 고르거나 취소하세요.',
        genericBody:
            '예정 시각이 이 프로젝트에서 허용하는 시간보다 더 지났습니다. 지금 게시하거나 새 시각을 고르거나 취소하세요.',
    },
    manual_due: {
        title: '수동 게시 예정',
        body: '{channel}의 {post} 게시 시간이 되었습니다. 지금 직접 게시하세요.',
        genericBody: '수동 게시 예정 시간이 되었습니다. 지금 직접 게시하세요.',
    },
    client_review_decided: {
        approved: {
            title: '클라이언트가 승인함',
            body: '{post}: {reviewer} 님이 승인했습니다.',
            genericBody: '클라이언트가 게시물을 승인했습니다.',
        },
        changesRequested: {
            title: '수정 요청됨',
            body: '{post}: {reviewer} 님이 수정을 요청했습니다.',
            genericBody: '클라이언트가 게시물 수정을 요청했습니다.',
        },
    },
    post_comment_mention: {
        title: '댓글에서 멘션됨',
        body: '{reviewer}님이 {post} 댓글에서 당신을 멘션했습니다.',
        genericBody: '댓글에서 당신을 멘션했습니다.',
    },
    connection_needs_attention: {
        reconnect: {
            title: '채널 확인 필요',
            body: '{channel}은(는) 다음 게시 전에 다시 연결해야 합니다.',
            genericBody: '채널을 다음 게시 전에 다시 연결해야 합니다.',
        },
        failing: {
            title: '채널 오류',
            body: '{channel} 호출이 실패하고 있습니다.',
            genericBody: '채널 호출이 실패하고 있습니다.',
        },
    },
    post_assigned: {
        title: '게시물이 할당되었습니다',
        body: '{post}이(가) 회원님에게 할당되었습니다.',
        genericBody: '게시물이 회원님에게 할당되었습니다.',
    },
    actionLabel: '게시물 열기',
    test: {
        title: 'Postdot 테스트 알림',
        body: 'Postdot 테스트 알림입니다.',
    },
}
