import type { LocaleText } from '../messages'

export const catalogAr: LocaleText = {
    approval_waiting: {
        title: 'طُلبت الموافقة',
        body: '{post} في {channel} بانتظار موافقتك.',
        genericBody: 'منشور بانتظار موافقتك.',
    },
    publication_failed: {
        title: 'فشل النشر',
        body: 'تعذّر نشر {post} في {channel}.',
        genericBody: 'تعذّر نشر منشور.',
    },
    publication_late: {
        title: 'لم يُنشر المنشور، فات الأوان',
        body: '{post} ({channel}): مضى على موعده وقت أطول مما يسمح به هذا المشروع. انشره الآن أو اختر موعدًا جديدًا أو ألغه.',
        genericBody:
            'مضى على موعده وقت أطول مما يسمح به هذا المشروع. انشره الآن أو اختر موعدًا جديدًا أو ألغه.',
    },
    manual_due: {
        title: 'حان وقت النشر',
        body: 'حان وقت {post} في {channel}. انشره يدويًا الآن.',
        genericBody: 'حان وقت النشر اليدوي. انشره يدويًا الآن.',
    },
    client_review_decided: {
        approved: {
            title: 'موافقة العميل',
            body: 'موافقة على {post} من {reviewer}.',
            genericBody: 'وافق أحد العملاء على منشور.',
        },
        changesRequested: {
            title: 'طُلب تعديل',
            body: 'تعديلات مطلوبة على {post} من {reviewer}.',
            genericBody: 'طلب أحد العملاء تعديلات على منشور.',
        },
    },
    post_comment_mention: {
        title: 'تم ذكرك في تعليق',
        body: 'ذكرك {reviewer} في تعليق على {post}.',
        genericBody: 'ذكرك أحدهم في تعليق.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'قناة تحتاج إلى مراجعة',
            body: 'يلزم إعادة ربط {channel} قبل المنشور التالي.',
            genericBody: 'يلزم إعادة ربط إحدى القنوات قبل المنشور التالي.',
        },
        failing: {
            title: 'قناة تتعثر',
            body: 'تفشل الطلبات إلى {channel}.',
            genericBody: 'تفشل الطلبات إلى إحدى القنوات.',
        },
    },
    post_assigned: {
        title: 'تم تعيين منشور لك',
        body: 'تم تعيين «{post}» لك.',
        genericBody: 'تم تعيين منشور لك.',
    },
    actionLabel: 'افتح المنشور',
    test: {
        title: 'تنبيه اختبار Postdot',
        body: 'هذا تنبيه اختبار من Postdot.',
    },
}
