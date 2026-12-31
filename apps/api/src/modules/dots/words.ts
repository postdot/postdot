/* cspell:disable */
/**
 * What Postdot itself says in the conversation of a dot, in the languages of Postdot. `{name}` is
 * the dot.
 */
export type DotNotice = 'ceiling' | 'failed' | 'stopped'

const words: Readonly<Record<string, Readonly<Record<DotNotice, string>>>> = {
    en: {
        ceiling:
            '{name} has used what it may spend by itself this month. It still answers you, and starts again by itself next month. You can change this limit.',
        failed: '{name} could not answer this time. Write to it again in a moment.',
        stopped: 'Stopped',
    },
    fr: {
        ceiling:
            '{name} a utilisé ce qu’il peut dépenser de lui-même ce mois-ci. Il vous répond toujours, et reprendra ses initiatives le mois prochain. Vous pouvez changer cette limite.',
        failed: '{name} n’a pas pu répondre cette fois. Réécrivez-lui dans un instant.',
        stopped: 'Arrêté',
    },
    es: {
        ceiling:
            '{name} ha usado lo que puede gastar por su cuenta este mes. Te sigue respondiendo y retomará la iniciativa el mes que viene. Puedes cambiar este límite.',
        failed: '{name} no ha podido responder esta vez. Escríbele de nuevo en un momento.',
        stopped: 'Detenido',
    },
    de: {
        ceiling:
            '{name} hat aufgebraucht, was diesen Monat für eigene Initiativen vorgesehen ist. Auf Ihre Nachrichten antwortet {name} weiterhin und wird nächsten Monat wieder von sich aus aktiv. Sie können diese Grenze ändern.',
        failed: '{name} konnte dieses Mal nicht antworten. Schreiben Sie gleich noch einmal.',
        stopped: 'Angehalten',
    },
    it: {
        ceiling:
            '{name} ha usato quanto può spendere di sua iniziativa questo mese. Continua a risponderti e riprenderà le sue iniziative il mese prossimo. Puoi cambiare questo limite.',
        failed: '{name} non è riuscito a rispondere questa volta. Riscrivigli tra un momento.',
        stopped: 'Interrotto',
    },
    pt: {
        ceiling:
            '{name} usou o que pode gastar por conta própria neste mês. Continua respondendo a você e volta a tomar iniciativas no mês que vem. Você pode mudar esse limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva de novo em instantes.',
        stopped: 'Interrompido',
    },
    'pt-pt': {
        ceiling:
            '{name} usou o que pode gastar por iniciativa própria este mês. Continua a responder-lhe e volta a tomar iniciativas no próximo mês. Pode alterar este limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva-lhe de novo dentro de momentos.',
        stopped: 'Interrompido',
    },
    nl: {
        ceiling:
            '{name} heeft gebruikt wat deze maand voor eigen initiatief beschikbaar is. {name} blijft je antwoorden en neemt volgende maand weer zelf initiatief. Je kunt deze limiet wijzigen.',
        failed: '{name} kon deze keer niet antwoorden. Schrijf over een moment opnieuw.',
        stopped: 'Gestopt',
    },
    pl: {
        ceiling:
            '{name}: wykorzystano limit na działania z własnej inicjatywy w tym miesiącu. Odpowiedzi na Pana/Pani wiadomości nadal działają, a własne inicjatywy wrócą w przyszłym miesiącu. Ten limit można zmienić.',
        failed: '{name}: tym razem nie udało się odpowiedzieć. Proszę napisać ponownie za chwilę.',
        stopped: 'Zatrzymano',
    },
    ru: {
        ceiling:
            '{name}: лимит на действия по собственной инициативе в этом месяце исчерпан. На ваши сообщения ответы приходят как прежде, а инициативы возобновятся в следующем месяце. Этот лимит можно изменить.',
        failed: '{name}: в этот раз ответить не удалось. Напишите ещё раз чуть позже.',
        stopped: 'Остановлено',
    },
    tr: {
        ceiling:
            '{name} bu ay kendi başına harcayabileceği miktarı kullandı. Size yanıt vermeye devam ediyor ve gelecek ay yeniden kendiliğinden harekete geçecek. Bu sınırı değiştirebilirsiniz.',
        failed: '{name} bu sefer yanıt veremedi. Birazdan yeniden yazın.',
        stopped: 'Durduruldu',
    },
    ja: {
        ceiling:
            '{name}が今月、自分の判断で使える分を使い切りました。メッセージへの返信は続け、自発的な活動は来月に再開します。この上限は変更できます。',
        failed: '{name}は今回お返事できませんでした。少し待ってからもう一度お送りください。',
        stopped: '停止しました',
    },
    zh: {
        ceiling:
            '{name}本月可自主使用的额度已用完。它仍会回复你，并将在下个月重新主动工作。你可以更改此上限。',
        failed: '{name}这次未能回复。请稍后再发一次。',
        stopped: '已停止',
    },
    ko: {
        ceiling:
            '{name}이(가) 이번 달에 스스로 사용할 수 있는 한도를 모두 썼습니다. 메시지에는 계속 답하며, 다음 달에 다시 스스로 활동합니다. 이 한도는 변경할 수 있습니다.',
        failed: '{name}이(가) 이번에는 답하지 못했습니다. 잠시 후 다시 보내 주세요.',
        stopped: '중지됨',
    },
    id: {
        ceiling:
            '{name} sudah memakai jatah yang boleh digunakannya atas inisiatif sendiri bulan ini. {name} tetap membalas Anda dan akan kembali berinisiatif bulan depan. Anda dapat mengubah batas ini.',
        failed: '{name} tidak dapat membalas kali ini. Tulis lagi sebentar lagi.',
        stopped: 'Dihentikan',
    },
    vi: {
        ceiling:
            '{name} đã dùng hết phần được tự sử dụng trong tháng này. {name} vẫn trả lời bạn và sẽ tự hoạt động lại vào tháng sau. Bạn có thể thay đổi giới hạn này.',
        failed: '{name} không trả lời được lần này. Hãy viết lại sau giây lát.',
        stopped: 'Đã dừng',
    },
    th: {
        ceiling:
            '{name} ใช้โควตาสำหรับการทำงานด้วยตัวเองของเดือนนี้หมดแล้ว แต่ยังตอบข้อความของคุณตามปกติ และจะเริ่มทำงานเองอีกครั้งในเดือนหน้า คุณเปลี่ยนขีดจำกัดนี้ได้',
        failed: '{name} ตอบไม่ได้ในครั้งนี้ โปรดเขียนมาอีกครั้งในอีกสักครู่',
        stopped: 'หยุดแล้ว',
    },
    hi: {
        ceiling:
            '{name} ने इस महीने अपनी पहल पर ख़र्च की सीमा पूरी कर ली है। वह आपको जवाब देता रहेगा और अगले महीने फिर अपनी पहल पर काम शुरू करेगा। आप यह सीमा बदल सकते हैं।',
        failed: '{name} इस बार जवाब नहीं दे सका। थोड़ी देर में फिर लिखें।',
        stopped: 'रोका गया',
    },
    ar: {
        ceiling:
            'استهلك {name} ما يحق له استخدامه من تلقاء نفسه هذا الشهر. سيظل يرد على رسائلكم، وسيعود إلى المبادرة في الشهر القادم. يمكنكم تغيير هذا الحد.',
        failed: 'تعذّر على {name} الرد هذه المرة. يُرجى الكتابة إليه مجددًا بعد قليل.',
        stopped: 'توقّف',
    },
    fa: {
        ceiling:
            '{name} سهمی را که این ماه می‌تواند به ابتکار خود مصرف کند به پایان رسانده است. همچنان به شما پاسخ می‌دهد و ماه آینده دوباره خودش دست به کار می‌شود. می‌توانید این سقف را تغییر دهید.',
        failed: '{name} این بار نتوانست پاسخ دهد. لطفاً کمی بعد دوباره بنویسید.',
        stopped: 'متوقف شد',
    },
    ur: {
        ceiling:
            '{name} اس مہینے اپنی مرضی سے استعمال کی حد پوری کر چکا ہے۔ وہ آپ کو جواب دیتا رہے گا اور اگلے مہینے دوبارہ خود سے کام شروع کرے گا۔ آپ یہ حد تبدیل کر سکتے ہیں۔',
        failed: '{name} اس بار جواب نہیں دے سکا۔ تھوڑی دیر میں دوبارہ لکھیں۔',
        stopped: 'روک دیا گیا',
    },
}
/** A reminder outside the conversation, where nothing around it says what it is. */
const reminders: Readonly<Record<string, string>> = {
    en: 'Reminder: {what}',
    fr: 'Rappel : {what}',
    es: 'Recordatorio: {what}',
    de: 'Erinnerung: {what}',
    it: 'Promemoria: {what}',
    pt: 'Lembrete: {what}',
    'pt-pt': 'Lembrete: {what}',
    nl: 'Herinnering: {what}',
    pl: 'Przypomnienie: {what}',
    ru: 'Напоминание: {what}',
    tr: 'Hatırlatma: {what}',
    ja: 'リマインダー：{what}',
    zh: '提醒：{what}',
    ko: '알림: {what}',
    id: 'Pengingat: {what}',
    vi: 'Lời nhắc: {what}',
    th: 'เตือนความจำ: {what}',
    hi: 'याद दिलाना: {what}',
    ar: 'تذكير: {what}',
    fa: 'یادآوری: {what}',
    ur: 'یاد دہانی: {what}',
}

/** The screens a tool may name, in English there, and what each is called in Studio. */
const screenNames = ['Settings', 'General', 'Assistant', 'Labs', 'Web search', 'Feeds'] as const
export const screens: Readonly<Record<string, readonly string[]>> = {
    fr: ['Réglages', 'Général', 'Assistant', 'Labs', 'Recherche web', 'Flux'],
    es: ['Configuración', 'General', 'Asistente', 'Labs', 'Búsqueda web', 'Feeds RSS'],
    de: ['Einstellungen', 'Allgemein', 'Assistent', 'Labs', 'Websuche', 'RSS-Feeds'],
    it: ['Impostazioni', 'Generali', 'Assistente', 'Labs', 'Ricerca web', 'Feed'],
    pt: ['Configurações', 'Geral', 'Assistente', 'Labs', 'Pesquisa na web', 'Feeds RSS'],
    'pt-pt': ['Definições', 'Geral', 'Assistente', 'Labs', 'Pesquisa na Web', 'Feeds RSS'],
    nl: ['Instellingen', 'Algemeen', 'Assistent', 'Labs', 'Webzoeken', 'RSS-feeds'],
    pl: ['Ustawienia', 'Ogólne', 'Asystent', 'Laboratorium', 'Wyszukiwanie w sieci', 'Kanały'],
    ru: ['Настройки', 'Общие', 'Assistant', 'Лаборатория', 'Веб-поиск', 'Ленты'],
    tr: ['Ayarlar', 'Genel', 'Assistant', 'Laboratuvar', 'Web araması', 'Akışlar'],
    ja: ['設定', '一般', 'アシスタント', 'ラボ', 'ウェブ検索', 'フィード'],
    zh: ['设置', '通用', '助手', '实验', '网络搜索', '订阅源'],
    ko: ['설정', '일반', '어시스턴트', '랩', '웹 검색', '피드'],
    id: ['Pengaturan', 'Umum', 'Asisten', 'Labs', 'Pencarian web', 'Feed'],
    vi: ['Cài đặt', 'Chung', 'Assistant', 'Phòng thí nghiệm', 'Tìm kiếm web', 'Feed'],
    th: ['การตั้งค่า', 'ทั่วไป', 'Assistant', 'แล็บ', 'การค้นเว็บ', 'ฟีด'],
    hi: ['सेटिंग्स', 'सामान्य', 'Assistant', 'लैब', 'वेब खोज', 'फ़ीड'],
    ar: ['الإعدادات', 'عام', 'المساعد', 'المختبر', 'البحث على الويب', 'الخلاصات'],
    fa: ['تنظیمات', 'عمومی', 'دستیار', 'آزمایشگاه', 'جستجوی وب', 'فیدها'],
    ur: ['ترتیبات', 'عمومی', 'معاون', 'لیبز', 'ویب تلاش', 'فیڈز'],
}
/** What a bot says when it lowers by itself how much it proposes, with the way back (ADR-120). */
const lessWords: Readonly<Record<string, string>> = {
    en: 'I’ll suggest less from now on. Just say so if you want more again.',
    fr: 'Je propose moins de choses à partir de maintenant. Un mot suffit pour que j’en propose davantage.',
    es: 'A partir de ahora propongo menos cosas. Basta una palabra para que vuelva a proponer más.',
    de: 'Ich schlage ab jetzt weniger vor. Ein Wort genügt, und ich schlage wieder mehr vor.',
    it: 'D’ora in poi propongo meno cose. Basta una parola perché ne proponga di più.',
    pt: 'A partir de agora proponho menos coisas. Basta uma palavra para eu voltar a propor mais.',
    'pt-pt':
        'A partir de agora proponho menos coisas. Basta uma palavra para eu voltar a propor mais.',
    nl: 'Ik stel vanaf nu minder voor. Eén woord is genoeg om me weer meer te laten voorstellen.',
    pl: 'Od teraz proponuję mniej. Wystarczy jedno słowo, a znów będę proponować więcej.',
    ru: 'Теперь буду предлагать меньше. Одного слова достаточно, чтобы идей снова стало больше.',
    tr: 'Bundan sonra daha az öneride bulunacağım. Yeniden daha fazlası için bir söz yeter.',
    ja: 'これからは提案を減らします。もっと必要になったら、ひと言ください。',
    zh: '从现在起我会少提些建议。想多要一些时，说一声就行。',
    ko: '이제부터는 제안을 줄일게요. 더 필요하면 한마디만 해 주세요.',
    id: 'Mulai sekarang saya lebih jarang mengusulkan sesuatu. Cukup bilang kalau ingin lebih banyak lagi.',
    vi: 'Từ giờ tôi sẽ đề xuất ít hơn. Chỉ cần nói một tiếng khi bạn muốn nhiều hơn.',
    th: 'จากนี้ไปจะเสนอไอเดียน้อยลง หากอยากได้มากขึ้นอีก บอกได้เลย',
    hi: 'अब से सुझाव कम मिलेंगे। फिर से ज़्यादा चाहिए हों, तो बस कह दें।',
    ar: 'سأقلّل اقتراحاتي من الآن فصاعدًا. تكفي كلمة واحدة لأقترح المزيد من جديد.',
    fa: 'از این پس کمتر پیشنهاد می‌دهم. برای پیشنهادهای بیشتر، یک کلمه کافی است.',
    ur: 'اب سے تجاویز کم ہوں گی۔ دوبارہ زیادہ چاہییں تو بس ایک لفظ کافی ہے۔',
}
/* cspell:enable */

export const proposesLess = (locale: string | null): string =>
    lessWords[locale ?? 'en'] ?? lessWords.en!

export const dotNoticeLocales = Object.keys(words)

export function dotNotice(notice: string, name: string, locale: string | null): string {
    const text = (words[locale ?? 'en'] ?? words.en!)[notice as DotNotice]
    // The name goes in as a value: a dollar sign in it means nothing.
    return text === undefined ? '' : text.replaceAll('{name}', () => name)
}

export const reminderText = (what: string, locale: string | null): string =>
    (reminders[locale ?? 'en'] ?? reminders.en!).replaceAll('{what}', () => what)

/** What the bot must call the screens of Postdot; empty when tools already say it. */
export function screenWords(locale: string | null): string {
    const names = locale === null ? undefined : screens[locale]
    if (names === undefined) return ''
    const changed = screenNames.flatMap((name, index) =>
        names[index] === name ? [] : [`${name} is “${names[index]}”`]
    )
    return `They read Postdot in “${locale}”. The screens tools name in English have other names there: ${changed.join(', ')}. Write those.`
}
