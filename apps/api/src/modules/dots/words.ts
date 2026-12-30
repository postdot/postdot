/* cspell:disable */
/**
 * What Postdot itself says in the conversation of a dot, in the languages of Postdot. `{name}` is
 * the dot.
 */
export type DotNotice = 'ceiling' | 'failed'

const words: Readonly<Record<string, Readonly<Record<DotNotice, string>>>> = {
    en: {
        ceiling:
            '{name} has used what it may spend by itself this month. It still answers you, and starts again by itself next month. You can change this limit.',
        failed: '{name} could not answer this time. Write to it again in a moment.',
    },
    fr: {
        ceiling:
            '{name} a utilisé ce qu’il peut dépenser de lui-même ce mois-ci. Il vous répond toujours, et reprendra ses initiatives le mois prochain. Vous pouvez changer cette limite.',
        failed: '{name} n’a pas pu répondre cette fois. Réécrivez-lui dans un instant.',
    },
    es: {
        ceiling:
            '{name} ha usado lo que puede gastar por su cuenta este mes. Te sigue respondiendo y retomará la iniciativa el mes que viene. Puedes cambiar este límite.',
        failed: '{name} no ha podido responder esta vez. Escríbele de nuevo en un momento.',
    },
    de: {
        ceiling:
            '{name} hat aufgebraucht, was diesen Monat für eigene Initiativen vorgesehen ist. Auf Ihre Nachrichten antwortet {name} weiterhin und wird nächsten Monat wieder von sich aus aktiv. Sie können diese Grenze ändern.',
        failed: '{name} konnte dieses Mal nicht antworten. Schreiben Sie gleich noch einmal.',
    },
    it: {
        ceiling:
            '{name} ha usato quanto può spendere di sua iniziativa questo mese. Continua a risponderti e riprenderà le sue iniziative il mese prossimo. Puoi cambiare questo limite.',
        failed: '{name} non è riuscito a rispondere questa volta. Riscrivigli tra un momento.',
    },
    pt: {
        ceiling:
            '{name} usou o que pode gastar por conta própria neste mês. Continua respondendo a você e volta a tomar iniciativas no mês que vem. Você pode mudar esse limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva de novo em instantes.',
    },
    'pt-pt': {
        ceiling:
            '{name} usou o que pode gastar por iniciativa própria este mês. Continua a responder-lhe e volta a tomar iniciativas no próximo mês. Pode alterar este limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva-lhe de novo dentro de momentos.',
    },
    nl: {
        ceiling:
            '{name} heeft gebruikt wat deze maand voor eigen initiatief beschikbaar is. {name} blijft je antwoorden en neemt volgende maand weer zelf initiatief. Je kunt deze limiet wijzigen.',
        failed: '{name} kon deze keer niet antwoorden. Schrijf over een moment opnieuw.',
    },
    pl: {
        ceiling:
            '{name}: wykorzystano limit na działania z własnej inicjatywy w tym miesiącu. Odpowiedzi na Pana/Pani wiadomości nadal działają, a własne inicjatywy wrócą w przyszłym miesiącu. Ten limit można zmienić.',
        failed: '{name}: tym razem nie udało się odpowiedzieć. Proszę napisać ponownie za chwilę.',
    },
    ru: {
        ceiling:
            '{name}: лимит на действия по собственной инициативе в этом месяце исчерпан. На ваши сообщения ответы приходят как прежде, а инициативы возобновятся в следующем месяце. Этот лимит можно изменить.',
        failed: '{name}: в этот раз ответить не удалось. Напишите ещё раз чуть позже.',
    },
    tr: {
        ceiling:
            '{name} bu ay kendi başına harcayabileceği miktarı kullandı. Size yanıt vermeye devam ediyor ve gelecek ay yeniden kendiliğinden harekete geçecek. Bu sınırı değiştirebilirsiniz.',
        failed: '{name} bu sefer yanıt veremedi. Birazdan yeniden yazın.',
    },
    ja: {
        ceiling:
            '{name}が今月、自分の判断で使える分を使い切りました。メッセージへの返信は続け、自発的な活動は来月に再開します。この上限は変更できます。',
        failed: '{name}は今回お返事できませんでした。少し待ってからもう一度お送りください。',
    },
    zh: {
        ceiling:
            '{name}本月可自主使用的额度已用完。它仍会回复你，并将在下个月重新主动工作。你可以更改此上限。',
        failed: '{name}这次未能回复。请稍后再发一次。',
    },
    ko: {
        ceiling:
            '{name}이(가) 이번 달에 스스로 사용할 수 있는 한도를 모두 썼습니다. 메시지에는 계속 답하며, 다음 달에 다시 스스로 활동합니다. 이 한도는 변경할 수 있습니다.',
        failed: '{name}이(가) 이번에는 답하지 못했습니다. 잠시 후 다시 보내 주세요.',
    },
    id: {
        ceiling:
            '{name} sudah memakai jatah yang boleh digunakannya atas inisiatif sendiri bulan ini. {name} tetap membalas Anda dan akan kembali berinisiatif bulan depan. Anda dapat mengubah batas ini.',
        failed: '{name} tidak dapat membalas kali ini. Tulis lagi sebentar lagi.',
    },
    vi: {
        ceiling:
            '{name} đã dùng hết phần được tự sử dụng trong tháng này. {name} vẫn trả lời bạn và sẽ tự hoạt động lại vào tháng sau. Bạn có thể thay đổi giới hạn này.',
        failed: '{name} không trả lời được lần này. Hãy viết lại sau giây lát.',
    },
    th: {
        ceiling:
            '{name} ใช้โควตาสำหรับการทำงานด้วยตัวเองของเดือนนี้หมดแล้ว แต่ยังตอบข้อความของคุณตามปกติ และจะเริ่มทำงานเองอีกครั้งในเดือนหน้า คุณเปลี่ยนขีดจำกัดนี้ได้',
        failed: '{name} ตอบไม่ได้ในครั้งนี้ โปรดเขียนมาอีกครั้งในอีกสักครู่',
    },
    hi: {
        ceiling:
            '{name} ने इस महीने अपनी पहल पर ख़र्च की सीमा पूरी कर ली है। वह आपको जवाब देता रहेगा और अगले महीने फिर अपनी पहल पर काम शुरू करेगा। आप यह सीमा बदल सकते हैं।',
        failed: '{name} इस बार जवाब नहीं दे सका। थोड़ी देर में फिर लिखें।',
    },
    ar: {
        ceiling:
            'استهلك {name} ما يحق له استخدامه من تلقاء نفسه هذا الشهر. سيظل يرد على رسائلكم، وسيعود إلى المبادرة في الشهر القادم. يمكنكم تغيير هذا الحد.',
        failed: 'تعذّر على {name} الرد هذه المرة. يُرجى الكتابة إليه مجددًا بعد قليل.',
    },
    fa: {
        ceiling:
            '{name} سهمی را که این ماه می‌تواند به ابتکار خود مصرف کند به پایان رسانده است. همچنان به شما پاسخ می‌دهد و ماه آینده دوباره خودش دست به کار می‌شود. می‌توانید این سقف را تغییر دهید.',
        failed: '{name} این بار نتوانست پاسخ دهد. لطفاً کمی بعد دوباره بنویسید.',
    },
    ur: {
        ceiling:
            '{name} اس مہینے اپنی مرضی سے استعمال کی حد پوری کر چکا ہے۔ وہ آپ کو جواب دیتا رہے گا اور اگلے مہینے دوبارہ خود سے کام شروع کرے گا۔ آپ یہ حد تبدیل کر سکتے ہیں۔',
        failed: '{name} اس بار جواب نہیں دے سکا۔ تھوڑی دیر میں دوبارہ لکھیں۔',
    },
}
/* cspell:enable */

export const dotNoticeLocales = Object.keys(words)

export function dotNotice(notice: string, name: string, locale: string | null): string {
    const text = (words[locale ?? 'en'] ?? words.en!)[notice as DotNotice]
    // The name goes in as a value: a dollar sign in it means nothing.
    return text === undefined ? '' : text.replaceAll('{name}', () => name)
}
