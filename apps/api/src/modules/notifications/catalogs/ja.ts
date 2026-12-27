import type { LocaleText } from '../messages'

export const catalogJa: LocaleText = {
    approval_waiting: {
        title: '承認がリクエストされました',
        body: '{channel}の{post}が承認待ちです。',
        genericBody: '公開が承認待ちです。',
    },
    publication_failed: {
        title: '公開に失敗しました',
        body: '{channel}の{post}を公開できませんでした。',
        genericBody: '公開できませんでした。',
    },
    publication_late: {
        title: '投稿は公開されませんでした（遅延）',
        body: '{post} ({channel}): 予定時刻から、このプロジェクトで許可された時間を過ぎていました。今すぐ公開するか、新しい時刻を選ぶか、キャンセルしてください。',
        genericBody:
            '予定時刻から、このプロジェクトで許可された時間を過ぎていました。今すぐ公開するか、新しい時刻を選ぶか、キャンセルしてください。',
    },
    manual_due: {
        title: '手動公開の期限です',
        body: '{channel}の{post}が期限です。今すぐ手動で公開してください。',
        genericBody: '手動公開の期限です。今すぐ手動で公開してください。',
    },
    client_review_decided: {
        approved: {
            title: 'クライアントが承認',
            body: '{reviewer} さんが「{post}」を承認しました。',
            genericBody: 'クライアントが投稿を承認しました。',
        },
        changesRequested: {
            title: '修正の依頼',
            body: '{reviewer} さんが「{post}」の修正を依頼しました。',
            genericBody: 'クライアントが投稿の修正を依頼しました。',
        },
    },
    post_comment_mention: {
        title: 'コメントでメンションされました',
        body: '{reviewer} さんが {post} のコメントであなたをメンションしました。',
        genericBody: 'コメントであなたがメンションされました。',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'チャンネルの再接続が必要です',
            body: '{channel} は次の投稿の前に再接続が必要です。',
            genericBody: 'チャンネルは次の投稿の前に再接続が必要です。',
        },
        failing: {
            title: 'チャンネルでエラーが発生しています',
            body: '{channel} への接続が失敗しています。',
            genericBody: 'チャンネルへの接続が失敗しています。',
        },
    },
    post_assigned: {
        title: '投稿が割り当てられました',
        body: '{post} があなたに割り当てられました。',
        genericBody: '投稿があなたに割り当てられました。',
    },
    actionLabel: '投稿を開く',
    test: {
        title: 'Postdot テスト通知',
        body: 'これはPostdotからのテスト通知です。',
    },
}
