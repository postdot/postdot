import type { PersonalNotificationEventKind } from '@postdot/core'

interface KindText {
    readonly title: string
    readonly body: string
    readonly genericBody: string
}

interface LocaleText {
    readonly approval_waiting: KindText
    readonly publication_failed: KindText
    readonly manual_due: KindText
    readonly test: { readonly title: string; readonly body: string }
}

const catalog: Readonly<Record<string, LocaleText>> = {
    en: {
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
        manual_due: {
            title: 'Publication due',
            body: '{post} on {channel} is due. Publish it by hand now.',
            genericBody: 'A manual publication is due. Publish it by hand now.',
        },
        test: { title: 'Postdot test alert', body: 'This is a test alert from Postdot.' },
    },
    de: {
        approval_waiting: {
            title: 'Freigabe angefordert',
            body: '{post} bei {channel} wartet auf Ihre Freigabe.',
            genericBody: 'Eine Veröffentlichung wartet auf Ihre Freigabe.',
        },
        publication_failed: {
            title: 'Veröffentlichung fehlgeschlagen',
            body: '{post} bei {channel} konnte nicht veröffentlicht werden.',
            genericBody: 'Eine Veröffentlichung konnte nicht veröffentlicht werden.',
        },
        manual_due: {
            title: 'Veröffentlichung fällig',
            body: '{post} bei {channel} ist fällig. Veröffentlichen Sie sie jetzt von Hand.',
            genericBody:
                'Eine manuelle Veröffentlichung ist fällig. Veröffentlichen Sie sie jetzt von Hand.',
        },
        test: {
            title: 'Postdot Testhinweis',
            body: 'Dies ist ein Testhinweis von Postdot.',
        },
    },
    fr: {
        approval_waiting: {
            title: 'Approbation demandée',
            body: '{post} sur {channel} attend votre approbation.',
            genericBody: 'Une publication attend votre approbation.',
        },
        publication_failed: {
            title: 'Publication échouée',
            body: '{post} sur {channel} n’a pas pu être publiée.',
            genericBody: 'Une publication n’a pas pu être publiée.',
        },
        manual_due: {
            title: 'Publication due',
            body: '{post} sur {channel} est due. Publiez-la à la main maintenant.',
            genericBody: 'Une publication manuelle est due. Publiez-la à la main maintenant.',
        },
        test: { title: 'Alerte test Postdot', body: 'Ceci est une alerte test de Postdot.' },
    },
    es: {
        approval_waiting: {
            title: 'Aprobación solicitada',
            body: '{post} en {channel} espera su aprobación.',
            genericBody: 'Una publicación espera su aprobación.',
        },
        publication_failed: {
            title: 'Publicación fallida',
            body: '{post} en {channel} no se pudo publicar.',
            genericBody: 'Una publicación no se pudo publicar.',
        },
        manual_due: {
            title: 'Publicación debida',
            body: '{post} en {channel} vence ahora. Publíquela a mano ahora.',
            genericBody: 'Una publicación manual vence ahora. Publíquela a mano ahora.',
        },
        test: {
            title: 'Alerta de prueba de Postdot',
            body: 'Esta es una alerta de prueba de Postdot.',
        },
    },
    it: {
        approval_waiting: {
            title: 'Approvazione richiesta',
            body: '{post} su {channel} attende la tua approvazione.',
            genericBody: 'Una pubblicazione attende la tua approvazione.',
        },
        publication_failed: {
            title: 'Pubblicazione non riuscita',
            body: '{post} su {channel} non è stata pubblicata.',
            genericBody: 'Una pubblicazione non è stata pubblicata.',
        },
        manual_due: {
            title: 'Pubblicazione dovuta',
            body: '{post} su {channel} è dovuta. Pubblicala a mano ora.',
            genericBody: 'Una pubblicazione manuale è dovuta. Pubblicala a mano ora.',
        },
        test: { title: 'Avviso di test Postdot', body: 'Questo è un avviso di test di Postdot.' },
    },
    pt: {
        approval_waiting: {
            title: 'Aprovação solicitada',
            body: '{post} em {channel} aguarda a sua aprovação.',
            genericBody: 'Uma publicação aguarda a sua aprovação.',
        },
        publication_failed: {
            title: 'Publicação com falha',
            body: '{post} em {channel} não pôde ser publicada.',
            genericBody: 'Uma publicação não pôde ser publicada.',
        },
        manual_due: {
            title: 'Publicação pronta',
            body: '{post} em {channel} está pronta. Publique-a à mão agora.',
            genericBody: 'Uma publicação manual está pronta. Publique-a à mão agora.',
        },
        test: {
            title: 'Alerta de teste do Postdot',
            body: 'Este é um alerta de teste do Postdot.',
        },
    },
    'pt-pt': {
        approval_waiting: {
            title: 'Aprovação solicitada',
            body: '{post} em {channel} aguarda a sua aprovação.',
            genericBody: 'Uma publicação aguarda a sua aprovação.',
        },
        publication_failed: {
            title: 'Publicação com falha',
            body: '{post} em {channel} não pôde ser publicada.',
            genericBody: 'Uma publicação não pôde ser publicada.',
        },
        manual_due: {
            title: 'Publicação pronta',
            body: '{post} em {channel} está pronta. Publique-a à mão agora.',
            genericBody: 'Uma publicação manual está pronta. Publique-a à mão agora.',
        },
        test: {
            title: 'Alerta de teste do Postdot',
            body: 'Este é um alerta de teste do Postdot.',
        },
    },
    nl: {
        approval_waiting: {
            title: 'Goedkeuring aangevraagd',
            body: '{post} bij {channel} wacht op je goedkeuring.',
            genericBody: 'Een publicatie wacht op je goedkeuring.',
        },
        publication_failed: {
            title: 'Publicatie mislukt',
            body: '{post} bij {channel} kon niet worden gepubliceerd.',
            genericBody: 'Een publicatie kon niet worden gepubliceerd.',
        },
        manual_due: {
            title: 'Publicatie verschuldigd',
            body: '{post} bij {channel} is verschuldigd. Publiceer het nu met de hand.',
            genericBody: 'Een handmatige publicatie is verschuldigd. Publiceer het nu met de hand.',
        },
        test: { title: 'Postdot testmelding', body: 'Dit is een testmelding van Postdot.' },
    },
    pl: {
        approval_waiting: {
            title: 'Poproszono o zatwierdzenie',
            body: '{post} w {channel} czeka na Twoje zatwierdzenie.',
            genericBody: 'Publikacja czeka na Twoje zatwierdzenie.',
        },
        publication_failed: {
            title: 'Publikacja nie powiodła się',
            body: '{post} w {channel} nie można było opublikować.',
            genericBody: 'Publikacji nie można było opublikować.',
        },
        manual_due: {
            title: 'Publikacja do zrobienia',
            body: '{post} w {channel} jest już do zrobienia. Opublikuj ją teraz ręcznie.',
            genericBody: 'Publikacja ręczna jest już do zrobienia. Opublikuj ją teraz ręcznie.',
        },
        test: { title: 'Testowy alert Postdot', body: 'To jest testowy alert z Postdot.' },
    },
    ru: {
        approval_waiting: {
            title: 'Запрошено подтверждение',
            body: '{post} в {channel} ждёт вашего подтверждения.',
            genericBody: 'Публикация ждёт вашего подтверждения.',
        },
        publication_failed: {
            title: 'Публикация не удалась',
            body: '{post} в {channel} не удалось опубликовать.',
            genericBody: 'Публикацию не удалось опубликовать.',
        },
        manual_due: {
            title: 'Пора публиковать',
            body: '{post} в {channel} пора публиковать. Опубликуйте её вручную сейчас.',
            genericBody: 'Ручную публикацию пора сделать сейчас.',
        },
        test: { title: 'Тестовый алерт Postdot', body: 'Это тестовый алерт от Postdot.' },
    },
    tr: {
        approval_waiting: {
            title: 'Onay istendi',
            body: '{post}, {channel} üzerinde onayını bekliyor.',
            genericBody: 'Bir yayın onayını bekliyor.',
        },
        publication_failed: {
            title: 'Yayın başarısız',
            body: '{post}, {channel} üzerinde yayımlanamadı.',
            genericBody: 'Bir yayın yayımlanamadı.',
        },
        manual_due: {
            title: 'Yayın zamanı geldi',
            body: '{post}, {channel} üzerinde zamanı geldi. Şimdi elle yayımlayın.',
            genericBody: 'Manuel bir yayının zamanı geldi. Şimdi elle yayımlayın.',
        },
        test: { title: 'Postdot test uyarısı', body: 'Bu, Postdot test uyarısıdır.' },
    },
    ja: {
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
        manual_due: {
            title: '手動公開の期限です',
            body: '{channel}の{post}が期限です。今すぐ手動で公開してください。',
            genericBody: '手動公開の期限です。今すぐ手動で公開してください。',
        },
        test: { title: 'Postdot テスト通知', body: 'これはPostdotからのテスト通知です。' },
    },
    zh: {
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
        manual_due: {
            title: '手动发布已到期',
            body: '{channel}上的{post}已到期。请立即手动发布。',
            genericBody: '手动发布已到期。请立即手动发布。',
        },
        test: { title: 'Postdot 测试提醒', body: '这是 Postdot 的测试提醒。' },
    },
    ko: {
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
        manual_due: {
            title: '수동 게시 예정',
            body: '{channel}의 {post} 게시 시간이 되었습니다. 지금 직접 게시하세요.',
            genericBody: '수동 게시 예정 시간이 되었습니다. 지금 직접 게시하세요.',
        },
        test: { title: 'Postdot 테스트 알림', body: 'Postdot 테스트 알림입니다.' },
    },
    id: {
        approval_waiting: {
            title: 'Persetujuan diminta',
            body: '{post} di {channel} menunggu persetujuanmu.',
            genericBody: 'Publikasi menunggu persetujuanmu.',
        },
        publication_failed: {
            title: 'Publikasi gagal',
            body: '{post} di {channel} tidak dapat diterbitkan.',
            genericBody: 'Publikasi tidak dapat diterbitkan.',
        },
        manual_due: {
            title: 'Publikasi manual jatuh tempo',
            body: '{post} di {channel} telah jatuh tempo. Terbitkan dengan tangan sekarang.',
            genericBody: 'Publikasi manual telah jatuh tempo. Terbitkan dengan tangan sekarang.',
        },
        test: { title: 'Peringatan uji Postdot', body: 'Ini peringatan uji dari Postdot.' },
    },
    vi: {
        approval_waiting: {
            title: 'Đã yêu cầu phê duyệt',
            body: '{post} trên {channel} đang chờ bạn phê duyệt.',
            genericBody: 'Một bài đăng đang chờ bạn phê duyệt.',
        },
        publication_failed: {
            title: 'Đăng thất bại',
            body: '{post} trên {channel} không đăng được.',
            genericBody: 'Một bài đăng không đăng được.',
        },
        manual_due: {
            title: 'Đến lúc đăng thủ công',
            body: '{post} trên {channel} đã đến lúc. Hãy đăng bằng tay ngay.',
            genericBody: 'Đến lúc đăng thủ công. Hãy đăng bằng tay ngay.',
        },
        test: { title: 'Cảnh báo thử Postdot', body: 'Đây là cảnh báo thử từ Postdot.' },
    },
    th: {
        approval_waiting: {
            title: 'ขออนุมัติแล้ว',
            body: '{post} ใน {channel} รออนุมัติจากคุณ',
            genericBody: 'การเผยแพร่รออนุมัติจากคุณ',
        },
        publication_failed: {
            title: 'เผยแพร่ไม่สำเร็จ',
            body: 'ไม่สามารถเผยแพร่ {post} ใน {channel} ได้',
            genericBody: 'ไม่สามารถเผยแพร่ได้',
        },
        manual_due: {
            title: 'ถึงเวลาเผยแพร่',
            body: '{post} ใน {channel} ถึงเวลาแล้ว โปรดเผยแพร่ด้วยตนเองตอนนี้',
            genericBody: 'ถึงเวลาเผยแพร่ด้วยตนเองแล้ว โปรดดำเนินการตอนนี้',
        },
        test: { title: 'การแจ้งเตือนทดสอบ Postdot', body: 'นี่คือการแจ้งเตือนทดสอบจาก Postdot' },
    },
    hi: {
        approval_waiting: {
            title: 'अनुमोदन का अनुरोध किया गया',
            body: '{channel} पर {post} आपके अनुमोदन की प्रतीक्षा कर रहा है।',
            genericBody: 'एक प्रकाशन आपके अनुमोदन की प्रतीक्षा कर रहा है।',
        },
        publication_failed: {
            title: 'प्रकाशन विफल रहा',
            body: '{channel} पर {post} प्रकाशित नहीं हो सका।',
            genericBody: 'एक प्रकाशन प्रकाशित नहीं हो सका।',
        },
        manual_due: {
            title: 'प्रकाशन देय है',
            body: '{channel} पर {post} देय है। इसे अभी हाथ से प्रकाशित करें।',
            genericBody: 'मैन्युअल प्रकाशन देय है। इसे अभी हाथ से प्रकाशित करें।',
        },
        test: { title: 'Postdot परीक्षण अलर्ट', body: 'यह Postdot का परीक्षण अलर्ट है।' },
    },
    ar: {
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
        manual_due: {
            title: 'حان وقت النشر',
            body: 'حان وقت {post} في {channel}. انشره يدويًا الآن.',
            genericBody: 'حان وقت النشر اليدوي. انشره يدويًا الآن.',
        },
        test: { title: 'تنبيه اختبار Postdot', body: 'هذا تنبيه اختبار من Postdot.' },
    },
    fa: {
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
        test: { title: 'هشدار آزمایشی Postdot', body: 'این هشدار آزمایشی از Postdot است.' },
    },
    ur: {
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
        test: { title: 'Postdot ٹیسٹ الرٹ', body: 'یہ Postdot کا ٹیسٹ الرٹ ہے۔' },
    },
}

export function personalNotificationText(input: {
    readonly locale: string | null
    readonly kind: PersonalNotificationEventKind
    readonly postTitle: string | null
    readonly channelName: string | null
}): { readonly title: string; readonly body: string } {
    const text = catalog[input.locale ?? 'en'] ?? catalog.en!
    const kind = text[input.kind]
    const body =
        input.postTitle !== null && input.channelName !== null
            ? kind.body.replace('{post}', input.postTitle).replace('{channel}', input.channelName)
            : kind.genericBody
    return { title: kind.title, body }
}

export function personalNotificationTestText(locale: string | null): {
    readonly title: string
    readonly body: string
} {
    return (catalog[locale ?? 'en'] ?? catalog.en!).test
}
