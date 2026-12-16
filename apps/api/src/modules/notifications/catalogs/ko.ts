import type { LocaleText } from '../messages'

export const catalogKo: LocaleText = {
    "approval_waiting": {
        "title": "승인 요청됨",
        "body": "{channel}의 {post} 승인을 기다리고 있습니다.",
        "genericBody": "게시물이 승인을 기다리고 있습니다."
    },
    "publication_failed": {
        "title": "게시 실패",
        "body": "{channel}의 {post}를 게시하지 못했습니다.",
        "genericBody": "게시물을 게시하지 못했습니다."
    },
    "manual_due": {
        "title": "수동 게시 예정",
        "body": "{channel}의 {post} 게시 시간이 되었습니다. 지금 직접 게시하세요.",
        "genericBody": "수동 게시 예정 시간이 되었습니다. 지금 직접 게시하세요."
    },
    "test": {
        "title": "Postdot 테스트 알림",
        "body": "Postdot 테스트 알림입니다."
    }
}
