import type { LocaleText } from '../messages'

export const catalogFa: LocaleText = {
    approval_waiting: {
        title: 'تأیید درخواست شد',
        body: '{post} در {channel} در انتظار تأیید شماست.',
        genericBody: 'انتشار در انتظار تأیید شماست.',
    },
    publication_failed: {
        title: 'انتشار ناموفق',
        body: '{post} در {channel} منتشر نشد.',
        genericBody: 'انتشار منتشر نشد.',
    },
    manual_due: {
        title: 'نوبت انتشار',
        body: '{post} در {channel} آماده است. همین حالا دستی منتشرش کنید.',
        genericBody: 'انتشار دستی آماده است. همین حالا دستی منتشرش کنید.',
    },
    client_review_decided: {
        approved: {
            title: 'تأیید مشتری',
            body: 'تأیید {post} از سوی {reviewer}.',
            genericBody: 'مشتری یک انتشار را تأیید کرد.',
        },
        changesRequested: {
            title: 'درخواست تغییر',
            body: 'درخواست تغییر {post} از سوی {reviewer}.',
            genericBody: 'مشتری درخواست تغییر یک انتشار را داد.',
        },
    },
    post_comment_mention: {
        title: 'در یک دیدگاه به شما اشاره شد',
        body: '{reviewer} در دیدگاهی درباره {post} به شما اشاره کرد.',
        genericBody: 'کسی در دیدگاهی به شما اشاره کرد.',
    },
    post_assigned: {
        title: 'یک نوشته به شما محول شد',
        body: '«{post}» به شما محول شد.',
        genericBody: 'یک نوشته به شما محول شد.',
    },
    actionLabel: 'باز کردن پست',
    test: {
        title: 'هشدار آزمایشی Postdot',
        body: 'این هشدار آزمایشی از Postdot است.',
    },
}
