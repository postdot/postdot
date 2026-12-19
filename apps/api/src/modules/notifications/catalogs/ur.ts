import type { LocaleText } from '../messages'

export const catalogUr: LocaleText = {
    approval_waiting: {
        title: 'منظوری مانگی گئی',
        body: '{channel} میں {post} آپ کی منظوری کے منتظر ہے۔',
        genericBody: 'ایک اشاعت آپ کی منظوری کے منتظر ہے۔',
    },
    publication_failed: {
        title: 'اشاعت ناکام رہی',
        body: '{channel} میں {post} شائع نہیں ہو سکی۔',
        genericBody: 'ایک اشاعت شائع نہیں ہو سکی۔',
    },
    manual_due: {
        title: 'اشاعت کا وقت آ گیا',
        body: '{channel} میں {post} کا وقت آ گیا ہے۔ اسے ابھی ہاتھ سے شائع کریں۔',
        genericBody: 'دستی اشاعت کا وقت آ گیا ہے۔ اسے ابھی ہاتھ سے شائع کریں۔',
    },
    client_review_decided: {
        approved: {
            title: 'کلائنٹ کی منظوری',
            body: '{post} کی منظوری {reviewer} کی طرف سے۔',
            genericBody: 'کلائنٹ نے ایک اشاعت منظور کی۔',
        },
        changesRequested: {
            title: 'تبدیلیوں کی درخواست',
            body: '{post} میں تبدیلیوں کی درخواست {reviewer} کی طرف سے۔',
            genericBody: 'کلائنٹ نے اشاعت میں تبدیلیوں کی درخواست کی۔',
        },
    },
    post_comment_mention: {
        title: 'تبصرے میں ذکر کیا گیا',
        body: '{reviewer} نے {post} پر تبصرے میں آپ کا ذکر کیا۔',
        genericBody: 'کسی نے تبصرے میں آپ کا ذکر کیا۔',
    },
    post_assigned: {
        title: 'ایک پوسٹ آپ کو تفویض کی گئی',
        body: '«{post}» آپ کو تفویض کی گئی۔',
        genericBody: 'ایک پوسٹ آپ کو تفویض کی گئی۔',
    },
    actionLabel: 'اشاعت کھولیں',
    test: {
        title: 'Postdot ٹیسٹ الرٹ',
        body: 'یہ Postdot کا ٹیسٹ الرٹ ہے۔',
    },
}
