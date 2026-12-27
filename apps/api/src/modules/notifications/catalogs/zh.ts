import type { LocaleText } from '../messages'

export const catalogZh: LocaleText = {
    approval_waiting: {
        title: '请求批准',
        body: '{channel}上的{post}等待你批准。',
        genericBody: '有发布等待你批准。',
    },
    publication_failed: {
        title: '发布失败',
        body: '{channel}上的{post}未能发布。',
        genericBody: '一次发布未能成功。',
    },
    publication_late: {
        title: '帖子未发布，时间太迟',
        body: '{post} ({channel}): 预定时间已过去太久，超出此项目允许的范围。请立即发布、选择新时间或取消。',
        genericBody: '预定时间已过去太久，超出此项目允许的范围。请立即发布、选择新时间或取消。',
    },
    manual_due: {
        title: '手动发布已到期',
        body: '{channel}上的{post}已到期。请立即手动发布。',
        genericBody: '手动发布已到期。请立即手动发布。',
    },
    client_review_decided: {
        approved: {
            title: '客户已批准',
            body: '{reviewer} 批准了{post}。',
            genericBody: '客户批准了一篇帖子。',
        },
        changesRequested: {
            title: '客户要求修改',
            body: '{reviewer} 要求修改{post}。',
            genericBody: '客户要求修改一篇帖子。',
        },
    },
    post_comment_mention: {
        title: '在评论中被提及',
        body: '{reviewer} 在 {post} 的评论中提到了你。',
        genericBody: '有人在评论中提到了你。',
    },
    connection_needs_attention: {
        reconnect: {
            title: '渠道需要处理',
            body: '{channel} 需要在下次发布前重新连接。',
            genericBody: '有渠道需要在下次发布前重新连接。',
        },
        failing: {
            title: '渠道请求失败',
            body: '{channel} 的请求正在失败。',
            genericBody: '有渠道的请求正在失败。',
        },
    },
    post_assigned: {
        title: '帖子已分配给你',
        body: '《{post}》已分配给你。',
        genericBody: '一个帖子已分配给你。',
    },
    actionLabel: '打开帖子',
    test: {
        title: 'Postdot 测试提醒',
        body: '这是 Postdot 的测试提醒。',
    },
}
