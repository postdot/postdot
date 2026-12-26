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
    publication_late: {
        title: 'پست منتشر نشد، خیلی دیر',
        body: '{post} ({channel}): از زمانش بیش از حد مجاز این پروژه گذشته بود. اکنون منتشرش کنید، زمان تازه‌ای انتخاب کنید یا لغوش کنید.',
        genericBody:
            'از زمانش بیش از حد مجاز این پروژه گذشته بود. اکنون منتشرش کنید، زمان تازه‌ای انتخاب کنید یا لغوش کنید.',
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
    connection_needs_attention: {
        reconnect: {
            title: 'کانال نیاز به بررسی دارد',
            body: 'پیش از انتشار بعدی باید {channel} دوباره متصل شود.',
            genericBody: 'پیش از انتشار بعدی باید یک کانال دوباره متصل شود.',
        },
        failing: {
            title: 'کانال خطا می\u200cدهد',
            body: 'درخواست\u200cها به {channel} ناموفق است.',
            genericBody: 'درخواست\u200cها به یک کانال ناموفق است.',
        },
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
