/* cspell:disable */
/**
 * What Postdot itself says in the conversation of a dot, in the languages of Postdot. `{name}` is
 * the dot.
 */
export type DotNotice =
    | 'ceiling'
    | 'failed'
    | 'stopped'
    | 'model_unreachable'
    | 'model_changed'
    | 'model_missing'

const words: Readonly<Record<string, Readonly<Record<DotNotice, string>>>> = {
    en: {
        ceiling:
            '{name} has used what it may spend by itself this month. It still answers you, and starts again by itself next month. You can change this limit.',
        failed: '{name} could not answer this time. Write to it again in a moment.',
        stopped: 'Stopped',
        model_unreachable:
            'The model has not answered for six hours. What {name} was doing waits, and it goes on by itself when the model answers again.',
        model_changed:
            'The model {name} was set to ({model}) is no longer available. {name} uses {used} now.',
        model_missing:
            'The model {name} was set to ({model}) is no longer available, and no other model is configured. What {name} was asked waits, and it is answered once somebody chooses a model again.',
    },
    fr: {
        ceiling:
            '{name} a utilisé ce qu’il peut dépenser de lui-même ce mois-ci. Il vous répond toujours, et reprendra ses initiatives le mois prochain. Vous pouvez changer cette limite.',
        failed: '{name} n’a pas pu répondre cette fois. Réécrivez-lui dans un instant.',
        stopped: 'Arrêté',
        model_unreachable:
            'Le modèle n’a pas répondu depuis six heures. Ce que {name} était en train de faire attend, et cela reprendra tout seul quand le modèle répondra de nouveau.',
        model_changed:
            'Le modèle choisi pour {name} ({model}) n’est plus disponible. {name} utilise maintenant {used}.',
        model_missing:
            'Le modèle choisi pour {name} ({model}) n’est plus disponible, et aucun autre modèle n’est configuré. Ce qui a été demandé à {name} attend, et sera répondu dès qu’un modèle sera choisi à nouveau.',
    },
    es: {
        ceiling:
            '{name} ha usado lo que puede gastar por su cuenta este mes. Te sigue respondiendo y retomará la iniciativa el mes que viene. Puedes cambiar este límite.',
        failed: '{name} no ha podido responder esta vez. Escríbele de nuevo en un momento.',
        stopped: 'Detenido',
        model_unreachable:
            'El modelo no ha respondido en seis horas. Lo que {name} estaba haciendo espera, y continuará solo cuando el modelo vuelva a responder.',
        model_changed:
            'El modelo elegido para {name} ({model}) ya no está disponible. {name} usa ahora {used}.',
        model_missing:
            'El modelo elegido para {name} ({model}) ya no está disponible y no hay otro modelo configurado. Lo que se pidió a {name} espera y se responderá en cuanto se elija un modelo de nuevo.',
    },
    de: {
        ceiling:
            '{name} hat aufgebraucht, was diesen Monat für eigene Initiativen vorgesehen ist. Auf Ihre Nachrichten antwortet {name} weiterhin und wird nächsten Monat wieder von sich aus aktiv. Sie können diese Grenze ändern.',
        failed: '{name} konnte dieses Mal nicht antworten. Schreiben Sie gleich noch einmal.',
        stopped: 'Angehalten',
        model_unreachable:
            'Das Modell hat seit sechs Stunden nicht geantwortet. Was {name} gerade tat, wartet, und es geht von selbst weiter, sobald das Modell wieder antwortet.',
        model_changed:
            'Das für {name} gewählte Modell ({model}) ist nicht mehr verfügbar. {name} nutzt jetzt {used}.',
        model_missing:
            'Das für {name} gewählte Modell ({model}) ist nicht mehr verfügbar, und kein anderes Modell ist eingerichtet. Was {name} gefragt wurde, wartet und wird beantwortet, sobald wieder ein Modell gewählt wird.',
    },
    it: {
        ceiling:
            '{name} ha usato quanto può spendere di sua iniziativa questo mese. Continua a risponderti e riprenderà le sue iniziative il mese prossimo. Puoi cambiare questo limite.',
        failed: '{name} non è riuscito a rispondere questa volta. Riscrivigli tra un momento.',
        stopped: 'Interrotto',
        model_unreachable:
            'Il modello non ha risposto per sei ore. Ciò che {name} stava facendo aspetta, e riprenderà da solo quando il modello risponderà di nuovo.',
        model_changed:
            'Il modello scelto per {name} ({model}) non è più disponibile. {name} usa ora {used}.',
        model_missing:
            'Il modello scelto per {name} ({model}) non è più disponibile e nessun altro modello è configurato. Ciò che è stato chiesto a {name} aspetta e avrà risposta quando si sceglierà di nuovo un modello.',
    },
    pt: {
        ceiling:
            '{name} usou o que pode gastar por conta própria neste mês. Continua respondendo a você e volta a tomar iniciativas no mês que vem. Você pode mudar esse limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva de novo em instantes.',
        stopped: 'Interrompido',
        model_unreachable:
            'O modelo não respondeu por seis horas. O que {name} estava fazendo espera, e continua sozinho quando o modelo voltar a responder.',
        model_changed:
            'O modelo escolhido para {name} ({model}) já não está disponível. {name} usa agora {used}.',
        model_missing:
            'O modelo escolhido para {name} ({model}) já não está disponível e nenhum outro modelo está configurado. O que foi pedido a {name} espera e será respondido quando um modelo for escolhido novamente.',
    },
    'pt-pt': {
        ceiling:
            '{name} usou o que pode gastar por iniciativa própria este mês. Continua a responder-lhe e volta a tomar iniciativas no próximo mês. Pode alterar este limite.',
        failed: '{name} não conseguiu responder desta vez. Escreva-lhe de novo dentro de momentos.',
        stopped: 'Interrompido',
        model_unreachable:
            'O modelo não respondeu há seis horas. O que {name} estava a fazer espera, e continua sozinho quando o modelo voltar a responder.',
        model_changed:
            'O modelo escolhido para {name} ({model}) já não está disponível. {name} usa agora {used}.',
        model_missing:
            'O modelo escolhido para {name} ({model}) já não está disponível e nenhum outro modelo está configurado. O que foi pedido a {name} espera e será respondido quando um modelo for escolhido novamente.',
    },
    nl: {
        ceiling:
            '{name} heeft gebruikt wat deze maand voor eigen initiatief beschikbaar is. {name} blijft je antwoorden en neemt volgende maand weer zelf initiatief. Je kunt deze limiet wijzigen.',
        failed: '{name} kon deze keer niet antwoorden. Schrijf over een moment opnieuw.',
        stopped: 'Gestopt',
        model_unreachable:
            'Het model heeft zes uur niet geantwoord. Wat {name} aan het doen was, wacht, en het gaat vanzelf weer verder zodra het model opnieuw antwoordt.',
        model_changed:
            'Het model dat voor {name} was gekozen ({model}) is niet meer beschikbaar. {name} gebruikt nu {used}.',
        model_missing:
            'Het model dat voor {name} was gekozen ({model}) is niet meer beschikbaar en er is geen ander model ingesteld. Wat aan {name} is gevraagd, wacht en wordt beantwoord zodra er weer een model is gekozen.',
    },
    pl: {
        ceiling:
            '{name}: wykorzystano limit na działania z własnej inicjatywy w tym miesiącu. Odpowiedzi na Pana/Pani wiadomości nadal działają, a własne inicjatywy wrócą w przyszłym miesiącu. Ten limit można zmienić.',
        failed: '{name}: tym razem nie udało się odpowiedzieć. Proszę napisać ponownie za chwilę.',
        stopped: 'Zatrzymano',
        model_unreachable:
            'Model nie odpowiada od sześciu godzin. To, co robił {name}, czeka i ruszy samo, gdy model znów odpowie.',
        model_changed:
            'Wybrany dla {name} model ({model}) nie jest już dostępny. {name} używa teraz {used}.',
        model_missing:
            'Wybrany dla {name} model ({model}) nie jest już dostępny i nie skonfigurowano innego modelu. To, o co poproszono {name}, czeka i zostanie obsłużone, gdy znów wybierze się model.',
    },
    ru: {
        ceiling:
            '{name}: лимит на действия по собственной инициативе в этом месяце исчерпан. На ваши сообщения ответы приходят как прежде, а инициативы возобновятся в следующем месяце. Этот лимит можно изменить.',
        failed: '{name}: в этот раз ответить не удалось. Напишите ещё раз чуть позже.',
        stopped: 'Остановлено',
        model_unreachable:
            'Модель не отвечает уже шесть часов. То, чем занимался {name}, ждёт и продолжится само, когда модель снова ответит.',
        model_changed:
            'Выбранная для {name} модель ({model}) больше недоступна. Теперь {name} использует {used}.',
        model_missing:
            'Выбранная для {name} модель ({model}) больше недоступна, а другой модели не настроено. То, о чём попросили {name}, ждёт и будет выполнено, как только снова выберут модель.',
    },
    tr: {
        ceiling:
            '{name} bu ay kendi başına harcayabileceği miktarı kullandı. Size yanıt vermeye devam ediyor ve gelecek ay yeniden kendiliğinden harekete geçecek. Bu sınırı değiştirebilirsiniz.',
        failed: '{name} bu sefer yanıt veremedi. Birazdan yeniden yazın.',
        stopped: 'Durduruldu',
        model_unreachable:
            'Model altı saattir yanıt vermiyor. {name} ne yapıyorsa bekliyor; model yeniden yanıt verince kendiliğinden devam edecek.',
        model_changed:
            '{name} için seçilen model ({model}) artık kullanılamıyor. {name} artık {used} kullanıyor.',
        model_missing:
            '{name} için seçilen model ({model}) artık kullanılamıyor ve başka bir model yapılandırılmadı. {name}den istenen şey bekliyor; bir model yeniden seçildiğinde yanıtlanacak.',
    },
    ja: {
        ceiling:
            '{name}が今月、自分の判断で使える分を使い切りました。メッセージへの返信は続け、自発的な活動は来月に再開します。この上限は変更できます。',
        failed: '{name}は今回お返事できませんでした。少し待ってからもう一度お送りください。',
        stopped: '停止しました',
        model_unreachable:
            'モデルが6時間応答していません。{name}がしていたことは待っていて、モデルが再び応答すれば自動的に続きます。',
        model_changed:
            '{name}向けに選ばれたモデル（{model}）は利用できなくなりました。{name}は現在{used}を使用しています。',
        model_missing:
            '{name}向けに選ばれたモデル（{model}）は利用できず、他のモデルも設定されていません。{name}への依頼は待っていて、モデルが再び選ばれれば回答されます。',
    },
    zh: {
        ceiling:
            '{name}本月可自主使用的额度已用完。它仍会回复你，并将在下个月重新主动工作。你可以更改此上限。',
        failed: '{name}这次未能回复。请稍后再发一次。',
        stopped: '已停止',
        model_unreachable:
            '模型已六小时没有回复。{name}正在做的事情正在等待，模型恢复回复后将自动继续。',
        model_changed: '为{name}选择的模型（{model}）不再可用。{name}现在使用{used}。',
        model_missing:
            '为{name}选择的模型（{model}）不再可用，也没有配置其他模型。向{name}提出的要求正在等待，选择模型后即可回复。',
    },
    ko: {
        ceiling:
            '{name}이(가) 이번 달에 스스로 사용할 수 있는 한도를 모두 썼습니다. 메시지에는 계속 답하며, 다음 달에 다시 스스로 활동합니다. 이 한도는 변경할 수 있습니다.',
        failed: '{name}이(가) 이번에는 답하지 못했습니다. 잠시 후 다시 보내 주세요.',
        stopped: '중지됨',
        model_unreachable:
            '모델이 여섯 시간 동안 답하지 않았습니다. {name}이(가) 하던 일은 기다리고 있으며, 모델이 다시 답하면 자동으로 계속됩니다.',
        model_changed:
            '{name}에 대해 선택한 모델({model})을 더 이상 사용할 수 없습니다. {name}은(는) 이제 {used}을(를) 사용합니다.',
        model_missing:
            '{name}에 대해 선택한 모델({model})을 더 이상 사용할 수 없고 다른 모델도 설정되어 있지 않습니다. {name}에게 요청한 내용은 모델을 다시 선택하면 답변됩니다.',
    },
    id: {
        ceiling:
            '{name} sudah memakai jatah yang boleh digunakannya atas inisiatif sendiri bulan ini. {name} tetap membalas Anda dan akan kembali berinisiatif bulan depan. Anda dapat mengubah batas ini.',
        failed: '{name} tidak dapat membalas kali ini. Tulis lagi sebentar lagi.',
        stopped: 'Dihentikan',
        model_unreachable:
            'Model belum membalas selama enam jam. Apa yang {name} sedang kerjakan menunggu, dan akan lanjut dengan sendirinya saat model membalas lagi.',
        model_changed:
            'Model yang dipilih untuk {name} ({model}) tidak lagi tersedia. {name} sekarang menggunakan {used}.',
        model_missing:
            'Model yang dipilih untuk {name} ({model}) tidak lagi tersedia, dan tidak ada model lain yang dikonfigurasi. Apa yang diminta kepada {name} menunggu, dan akan dijawab setelah model dipilih lagi.',
    },
    vi: {
        ceiling:
            '{name} đã dùng hết phần được tự sử dụng trong tháng này. {name} vẫn trả lời bạn và sẽ tự hoạt động lại vào tháng sau. Bạn có thể thay đổi giới hạn này.',
        failed: '{name} không trả lời được lần này. Hãy viết lại sau giây lát.',
        stopped: 'Đã dừng',
        model_unreachable:
            'Mô hình đã không trả lời trong sáu giờ. Việc {name} đang làm đang chờ và sẽ tiếp tục tự động khi mô hình trả lời lại.',
        model_changed:
            'Mô hình đã chọn cho {name} ({model}) không còn khả dụng. {name} hiện dùng {used}.',
        model_missing:
            'Mô hình đã chọn cho {name} ({model}) không còn khả dụng và không có mô hình nào khác được cấu hình. Điều đã yêu cầu {name} đang chờ và sẽ được trả lời khi chọn lại một mô hình.',
    },
    th: {
        ceiling:
            '{name} ใช้โควตาสำหรับการทำงานด้วยตัวเองของเดือนนี้หมดแล้ว แต่ยังตอบข้อความของคุณตามปกติ และจะเริ่มทำงานเองอีกครั้งในเดือนหน้า คุณเปลี่ยนขีดจำกัดนี้ได้',
        failed: '{name} ตอบไม่ได้ในครั้งนี้ โปรดเขียนมาอีกครั้งในอีกสักครู่',
        stopped: 'หยุดแล้ว',
        model_unreachable:
            'โมเดลไม่ตอบมาหกชั่วโมงแล้ว สิ่งที่ {name} กำลังทำอยู่กำลังรอ และจะดำเนินการต่อเองเมื่อโมเดลตอบอีกครั้ง',
        model_changed:
            'โมเดลที่เลือกไว้สำหรับ {name} ({model}) ไม่พร้อมใช้งานอีกต่อไป {name} ใช้ {used} ในขณะนี้',
        model_missing:
            'โมเดลที่เลือกไว้สำหรับ {name} ({model}) ไม่พร้อมใช้งานอีกต่อไป และไม่มีการกำหนดค่าโมเดลอื่น สิ่งที่ขอให้ {name} ทำไว้กำลังรอ และจะได้รับคำตอบเมื่อเลือกโมเดลอีกครั้ง',
    },
    hi: {
        ceiling:
            '{name} ने इस महीने अपनी पहल पर ख़र्च की सीमा पूरी कर ली है। वह आपको जवाब देता रहेगा और अगले महीने फिर अपनी पहल पर काम शुरू करेगा। आप यह सीमा बदल सकते हैं।',
        failed: '{name} इस बार जवाब नहीं दे सका। थोड़ी देर में फिर लिखें।',
        stopped: 'रोका गया',
        model_unreachable:
            'मॉडल ने छह घंटे से जवाब नहीं दिया है। {name} जो कर रहा था वह रुका हुआ है, और मॉडल के फिर जवाब देने पर अपने आप आगे बढ़ेगा।',
        model_changed:
            '{name} के लिए चुना मॉडल ({model}) अब उपलब्ध नहीं है। {name} अब {used} उपयोग करता है।',
        model_missing:
            '{name} के लिए चुना मॉडल ({model}) अब उपलब्ध नहीं है और कोई अन्य मॉडल कॉन्फ़िगर नहीं है। {name} से जो माँगा गया वह रुका हुआ है और मॉडल फिर चुने जाने पर जवाब मिलेगा।',
    },
    ar: {
        ceiling:
            'استهلك {name} ما يحق له استخدامه من تلقاء نفسه هذا الشهر. سيظل يرد على رسائلكم، وسيعود إلى المبادرة في الشهر القادم. يمكنكم تغيير هذا الحد.',
        failed: 'تعذّر على {name} الرد هذه المرة. يُرجى الكتابة إليه مجددًا بعد قليل.',
        stopped: 'توقّف',
        model_unreachable:
            'لم يرد النموذج منذ ست ساعات. ما كان {name} يفعله ينتظر، وسيستأنف تلقائيًا عندما يرد النموذج من جديد.',
        model_changed: 'النموذج المختار لـ{name} ({model}) لم يعد متاحًا. يستخدم {name} الآن {used}.',
        model_missing:
            'النموذج المختار لـ{name} ({model}) لم يعد متاحًا ولا يوجد نموذج آخر مُعدّ. ما طُلب من {name} ينتظر، وسيُجاب عنه عندما يُختار نموذج من جديد.',
    },
    fa: {
        ceiling:
            '{name} سهمی را که این ماه می‌تواند به ابتکار خود مصرف کند به پایان رسانده است. همچنان به شما پاسخ می‌دهد و ماه آینده دوباره خودش دست به کار می‌شود. می‌توانید این سقف را تغییر دهید.',
        failed: '{name} این بار نتوانست پاسخ دهد. لطفاً کمی بعد دوباره بنویسید.',
        stopped: 'متوقف شد',
        model_unreachable:
            'مدل به مدت شش ساعت پاسخ نداده است. کاری که {name} در حال انجامش بود منتظر است و وقتی مدل دوباره پاسخ دهد خود به خود ادامه می‌یابد.',
        model_changed:
            'مدل انتخاب‌شده برای {name} ({model}) دیگر در دسترس نیست. {name} اکنون از {used} استفاده می‌کند.',
        model_missing:
            'مدل انتخاب‌شده برای {name} ({model}) دیگر در دسترس نیست و مدل دیگری پیکربندی نشده است. آنچه از {name} خواسته شده منتظر است و پس از انتخاب دوباره یک مدل پاسخ داده می‌شود.',
    },
    ur: {
        ceiling:
            '{name} اس مہینے اپنی مرضی سے استعمال کی حد پوری کر چکا ہے۔ وہ آپ کو جواب دیتا رہے گا اور اگلے مہینے دوبارہ خود سے کام شروع کرے گا۔ آپ یہ حد تبدیل کر سکتے ہیں۔',
        failed: '{name} اس بار جواب نہیں دے سکا۔ تھوڑی دیر میں دوبارہ لکھیں۔',
        stopped: 'روک دیا گیا',
        model_unreachable:
            'ماڈل نے چھ گھنٹے سے جواب نہیں دیا۔ جو کچھ {name} کر رہا تھا وہ انتظار میں ہے، اور ماڈل کے دوبارہ جواب دینے پر خود بخود آگے بڑھے گا۔',
        model_changed:
            '{name} کے لیے منتخب ماڈل ({model}) اب دستیاب نہیں ہے۔ {name} اب {used} استعمال کرتا ہے۔',
        model_missing:
            '{name} کے لیے منتخب ماڈل ({model}) اب دستیاب نہیں ہے اور کوئی دوسرا ماڈل ترتیب نہیں دیا گیا۔ جو کچھ {name} سے مانگا گیا تھا وہ انتظار میں ہے اور ماڈل دوبارہ منتخب ہونے پر جواب ملے گا۔',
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
/** When a late reminder was due, said in the language of the person. `{when}` is its date. */
const dueLabels: Readonly<Record<string, string>> = {
    en: '(due {when})',
    fr: '(prévu le {when})',
    es: '(previsto para el {when})',
    de: '(fällig am {when})',
    it: '(previsto per il {when})',
    pt: '(previsto para {when})',
    'pt-pt': '(previsto para {when})',
    nl: '(gepland voor {when})',
    pl: '(termin: {when})',
    ru: '(срок: {when})',
    tr: '(vadesi: {when})',
    ja: '（期限: {when}）',
    zh: '（到期时间：{when}）',
    ko: '(예정: {when})',
    id: '(jatuh tempo {when})',
    vi: '(hạn: {when})',
    th: '(ครบกำหนด {when})',
    hi: '(देय: {when})',
    ar: '(الموعد: {when})',
    fa: '(سررسید: {when})',
    ur: '(مقررہ وقت: {when})',
}

/* cspell:enable */

export const proposesLess = (locale: string | null): string =>
    lessWords[locale ?? 'en'] ?? lessWords.en!

export const dotNoticeLocales = Object.keys(words)

export function dotNotice(
    notice: string,
    name: string,
    locale: string | null,
    vars: { readonly model?: string | null; readonly used?: string | null } = {}
): string {
    const text = (words[locale ?? 'en'] ?? words.en!)[notice as DotNotice]
    if (text === undefined) return ''
    // The values go in as replacements: a dollar sign in them means nothing.
    return text
        .replaceAll('{name}', () => name)
        .replaceAll('{model}', () => vars.model ?? '')
        .replaceAll('{used}', () => vars.used ?? '')
}

export const reminderText = (what: string, locale: string | null): string =>
    (reminders[locale ?? 'en'] ?? reminders.en!).replaceAll('{what}', () => what)

export const dueReminder = (when: string, locale: string | null): string =>
    (dueLabels[locale ?? 'en'] ?? dueLabels.en!).replaceAll('{when}', () => when)

/** What the bot must call the screens of Postdot; empty when tools already say it. */
export function screenWords(locale: string | null): string {
    const names = locale === null ? undefined : screens[locale]
    if (names === undefined) return ''
    const changed = screenNames.flatMap((name, index) =>
        names[index] === name ? [] : [`${name} is “${names[index]}”`]
    )
    return `They read Postdot in “${locale}”. The screens tools name in English have other names there: ${changed.join(', ')}. Write those.`
}
