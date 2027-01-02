// cspell:disable
/**
 * What the person asked for in their own words (SPEC-031), read without a model: nothing a page says
 * can change the answer. It knows the ordinary ways to ask, in the languages of Studio. When it does
 * not recognise a request, the person gets a card, so a missing word costs one press and no more.
 */

export type PersonRequest = 'publish' | 'plan' | 'repeat' | 'remove' | 'change' | 'reply'

const letter = '\\p{L}\\p{M}\\p{N}'
const whole = (words: string) => new RegExp(`(?<![${letter}])(?:${words})(?![${letter}])`, 'giu')

/** Verbs as people write them to somebody. The past and the nouns are left out on purpose. */
const verbs: Readonly<Record<PersonRequest, string>> = {
    publish: [
        'publish|tweet|send|put (?:it|this|that|them) online',
        'publie|publies|publiez|publier|envoie|envoies|envoyez|envoyer|partage|partages|partagez|partager|poster|postez|mets-? ?(?:le|la|les) en ligne',
        'veröffentliche|veröffentlichen|publiziere|publizieren|poste|posten|sende|senden|schick|schicke|schicken|teile|teilen',
        'publica|publícalo|publícala|publícalos|publique|publicar|publicarlo|envía|envíalo|envíala|envíe|enviar|enviarlo|comparte|compártelo|compartir|postea|postear',
        'pubblica|pubblicalo|pubblicala|pubblicare|pubblicarlo|pubblichi|invia|invialo|inviare|manda|mandalo|mandare|condividi|condividilo|condividere|posta|postare',
        'publicá-lo|publicá-la|publicar|envie|envia|enviar|compartilhe|compartilha|compartilhar|partilha|partilhar|poste|postar',
        'publiceer|publiceren|plaats|plaatsen|verstuur|versturen|stuur|deel|delen',
        'opublikuj|opublikować|publikuj|wyślij|wysłać|udostępnij|udostępnić|wrzuć',
        'опубликуй|опубликуйте|опубликовать|выложи|выложить|отправь|отправьте|отправить|запости|запостить|поделись',
        'yayınla|yayınlar mısın|yayınlayın|yayımla|paylaş|paylaşın|paylaşır mısın|gönder|gönderin',
        'terbitkan|publikasikan|posting|kirim|kirimkan|bagikan|unggah',
        'đăng|hãy đăng|xuất bản|gửi|chia sẻ',
    ].join('|'),
    plan: [
        'reschedule|postpone',
        '(?:put|set) (?:it|them|this|that) (?:to|for|at|on)|make (?:it|them) (?:for|at|on)',
        '(?:mets|mettez|passe|passez|cale|calez)-(?:le|la|les) (?:à|au|pour|en|le|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain)',
        'planifie|planifies|planifiez|planifier|programmer|programmez|replanifie|replanifier|déplace|déplaces|déplacez|déplacer|décale|décaler|décalez|reporte|reporter|avance-(?:le|la|les)',
        'plane|planen|einplanen|terminiere|terminieren|verschiebe|verschieben|verschieb',
        'prográmalo|prográmala|programe|programar|programarlo|planifica|planificar|mueve|muévelo|muévela|mover|moverlo|aplaza|aplazar|agendar',
        'programmalo|programmala|programmare|programmarlo|pianifica|pianificalo|pianificare|sposta|spostalo|spostala|spostare|rimanda|rimandare',
        'programe|programar|agende|agendar|agendá-lo|planeie|planejar|mova|mover|adie|adiar',
        'inplannen|plannen|verplaats|verplaatsen|verzet|verzetten',
        'zaplanuj|zaplanować|przenieś|przenieść|przesuń|przesunąć|przełóż',
        'запланируй|запланируйте|запланировать|перенеси|перенесите|перенести|отложи|отложить',
        'planla|planlayın|planlar mısın|zamanla|ertele|taşı',
        'jadwalkan|jadwal ulang|pindahkan|undur',
        'lên lịch|đặt lịch|hẹn giờ|dời|chuyển lịch',
    ].join('|'),
    repeat: [
        'repeat|every (?:day|week|weekday|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\\d+)|daily|weekly|monthly',
        'répète|répéter|répétez|chaque (?:jour|semaine|mois|année|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)|tous les|toutes les',
        'wiederhole|wiederholen|jeden|jede|täglich|wöchentlich|monatlich',
        'repite|repetir|cada (?:día|semana|mes|año|lunes|martes|miércoles|jueves|viernes|sábado|domingo)|todos los|todas las|ripeti|ripetere|ogni|repita|todos os|todas as|toda',
        'herhaal|herhalen|elke|dagelijks|wekelijks|powtarzaj|codziennie|co tydzień|каждый|каждую|каждое|повторяй|her gün|her hafta|tekrarla|setiap|ulangi|mỗi|hằng tuần|hàng tuần',
    ].join('|'),
    remove: [
        'delete|remove|erase|trash|cancel|unschedule|archive|revoke',
        'supprime|supprimes|supprimez|supprimer|efface|effacez|effacer|retire|retirez|retirer|enlève|enlèves|enlevez|enlever|annule|annules|annulez|annuler|archive-(?:le|la|les)|archiver|archivez|déprogramme|déprogrammer',
        'lösche|löschen|lösch|entferne|entfernen|storniere|stornieren|abbrechen|archiviere|archivieren',
        'elimina|elimínalo|eliminar|borra|bórralo|borrar|quita|quitar|cancela|cancélalo|cancelar|archiva|archivar',
        'eliminalo|eliminare|cancella|cancellalo|cancellare|rimuovi|rimuovere|annulla|annullare|archivia|archiviare',
        'exclua|exclui|excluir|apague|apaga|apagar|remova|remover|cancele|arquive|arquivar',
        'verwijder|verwijderen|wis|annuleer|annuleren|archiveer|archiveren',
        'usuń|usunąć|skasuj|anuluj|anulować|zarchiwizuj',
        'удали|удалите|удалить|отмени|отмените|отменить|архивируй',
        'sil|silin|kaldır|iptal et|arşivle|hapus|batalkan|arsipkan|xóa|xoá|hủy|huỷ|lưu trữ',
    ].join('|'),
    change: [
        'create|add|write|edit|modify|update|rename|replace|shorten|rewrite|correct|fix|translate|attach|duplicate|restore|assign|put|turn|refresh|re-?read|prepare|draft (?:a|an|the|it|this)|make (?:a|an|it|this|the|me|them)|change (?:it|this|the|my|its)|copy (?:it|this|the)|tag (?:it|this|the|them)',
        "crée|crées|créez|créer|ajoute|ajoutes|ajoutez|ajouter|écris|écrivez|écrire|modifie|modifiez|modifier|change|changez|changer|renomme|renommer|remplace|remplacez|remplacer|raccourcis|raccourcir|réécris|réécrire|corrige|corrigez|corriger|traduis|traduire|joins|joindre|duplique|dupliquer|restaure|restaurer|relis|relire|relisez|rafraîchis|rafraîchir|rafraîchissez|actualise|actualiser|utilise|utiliser|utilisez|sers-?toi|sers-?t['’]en|servir|prends|prenez|prendre|prépare|préparer|fais|faites|mets|mettre|rédige|rédiger",
        'erstelle|erstellen|füge|hinzufügen|schreibe|schreib|schreiben|ändere|ändern|bearbeite|bearbeiten|benenne|umbenennen|ersetze|ersetzen|kürze|kürzen|korrigiere|korrigieren|übersetze|übersetzen|dupliziere|duplizieren|mach|mache',
        'crea|crear|añade|añadir|agrega|agregar|escribe|escribir|edita|editar|cambia|cambiar|renombra|reemplaza|acorta|acortar|corrige|corregir|traduce|traducir|adjunta|duplica|duplicar|restaura|haz',
        'creare|aggiungi|aggiungere|scrivi|scrivere|modifica|modificare|cambiare|rinomina|sostituisci|accorcia|accorciare|correggi|correggere|traduci|tradurre|allega|duplicare|ripristina|fai|prepara',
        'crie|cria|criar|adicione|adiciona|adicionar|escreva|escreve|escrever|edite|altere|alterar|mude|mudar|renomeie|substitua|encurte|encurtar|corrija|corrigir|traduza|traduzir|anexe|duplique|restaure|faça|faz',
        'maak|maken|voeg|toevoegen|schrijf|schrijven|bewerk|wijzig|wijzigen|verander|hernoem|vervang|inkorten|verbeter|vertaal|dupliceer|herstel',
        'utwórz|stwórz|dodaj|napisz|edytuj|zmień|zastąp|skróć|popraw|przetłumacz|dołącz|zduplikuj|przywróć|zrób',
        'создай|создайте|создать|добавь|добавить|напиши|напишите|написать|измени|изменить|отредактируй|переименуй|замени|сократи|исправь|переведи|прикрепи|дублируй|восстанови|сделай',
        'oluştur|ekle|yaz|düzenle|değiştir|yeniden adlandır|kısalt|düzelt|çevir|kopyala|geri yükle|yap|hazırla',
        'buat|buatkan|tambahkan|tulis|edit|ubah|ganti|persingkat|perbaiki|terjemahkan|lampirkan|gandakan|pulihkan',
        'tạo|thêm|viết|sửa|chỉnh sửa|đổi|thay|rút ngắn|dịch|đính kèm|nhân bản|khôi phục|làm',
    ].join('|'),
    reply: [
        'answer (?:it|this|that|him|her|them|the|all|every|each|people|to)|write back',
        'réponds|répondez|répondre|réponds-(?:lui|leur|y)|répondez-(?:lui|leur|y)',
        'antworte|antworten|beantworte|beantworten',
        'responde|respóndele|respóndeles|respondan|responder|contesta|contéstale|contestar',
        'rispondi|rispondigli|rispondile|rispondere|rispondete',
        'responda|respondam|responde-lhe',
        'beantwoord|beantwoorden|antwoord|antwoorden|reageer|reageren',
        'odpowiedz|odpowiedzieć|odpisz|odpisać',
        'ответь|ответьте|ответить|отвечай',
        'yanıtla|yanıtlayın|cevapla|cevaplayın|cevap ver|yanıt ver',
        'balas|balaskan|jawab|tanggapi',
        'trả lời|phản hồi',
    ].join('|'),
}

/** These are nouns as well, so they count only where an order can stand: first, or after a link. */
const alsoNouns: Partial<Record<PersonRequest, string>> = {
    publish: 'post|share|envoi|publique|publica',
    reply: 'reply|respond',
    plan: 'schedule|plan|move|programme|programa|programma|agenda|planea|verplan',
}
/** Where an order can stand. */
const linkBefore =
    /(?:^|[,:]|(?<![\p{L}\p{M}\p{N}])(?:and|then|please|you|now|just|also|to|et|puis|ensuite|tu|vous|stp|svp|und|dann|bitte|y|luego|por favor|e|poi|per favore|depois|en|dan|graag))\s*$/iu

const spelled = Object.entries(verbs).map(([kind, words]) => ({
    kind: kind as PersonRequest,
    verb: whole(words),
    noun: whole(alsoNouns[kind as PersonRequest] ?? '(?!)'),
}))

/** Written without spaces, or with endings: the forms that ask, and no other. */
const forms: Readonly<Record<PersonRequest, RegExp>> = {
    publish:
        /(?:公開|投稿|配信|送信|シェア|ツイート)して(?![いるきあ])|送って(?![いるき])|(?:게시|발행|공유|전송|포스팅)해(?!진|졌|야)|(?:올려|보내)\s?(?:줘|주세요|라)|(?<![已刚未])(?:发布|發布|发送|分享|发出去|发出)(?![的了于於时日会過过])|(?<!ที่)(?:เผยแพร่|แชร์|ส่ง|ลงโพสต์|โพสต์เลย)(?!เมื่อ|แล้ว)|(?:प्रकाशित|पोस्ट|शेयर) कर(?:ो|ें|िए|िये| दो| दें| दीजिए)|भेज(?:ो|ें| दो| दें)|(?<![\p{L}\p{M}])(?:انشر|انشري|انشره|انشرها|أرسل|ارسل|أرسله|شارك|قم بنشر)(?![\p{L}\p{M}])|(?:منتشر|ارسال|پست) کن(?![\p{L}\p{M}])|(?:منتشر|ارسال|پست) کنید|بفرست|(?:شائع|پوسٹ|شیئر) کر(?:و|یں| دو| دیں)|بھیج(?:و|یں| دو| دیں)/u,
    plan: /(?:予約|スケジュール|延期|移動)して(?![いるき])|(?:予定に入れ|ずらし)て|(?:예약|연기)해(?!진|졌|야)|옮겨|미뤄|(?<![已刚])(?:安排|排期|定时|改到|推迟|移到|排程)(?![的了])|ตั้งเวลา|กำหนดเวลา|เลื่อน|(?:शेड्यूल|निर्धारित|स्थगित) कर(?:ो|ें|िए|िये| दो| दें| दीजिए)|(?<![\p{L}\p{M}])(?:جدول هذا|جدول هذه|جدوله|جدولها|قم بجدولة|انقل|انقله|أجّل|أجل هذا)(?![\p{L}\p{M}])|(?:زمان.?بندی|برنامه.?ریزی|منتقل|جابه.?جا) کن(?:ید)?(?![\p{L}\p{M}])|(?:شیڈول|منتقل|ملتوی) کر(?:و|یں| دو| دیں)/u,
    repeat: /毎日|毎週|毎月|繰り返|매일|매주|매월|반복|每天|每周|每週|每月|重复|ทุกวัน|ทุกสัปดาห์|ทุกเดือน|हर (?:दिन|हफ़्ते|हफ्ते|महीने)|रोज़|كل (?:يوم|أسبوع|شهر)|كرر|هر (?:روز|هفته|ماه)|تکرار کن|ہر (?:روز|ہفتے|مہینے)/u,
    remove: /(?:削除|消去|キャンセル|取り消|アーカイブ)し?て(?![いるき])|消して(?![いるき])|(?:삭제|취소|제거|보관)해(?!진|졌|야)|지워|(?<![已被])(?:删除|刪除|取消|移除|归档)(?![的了])|ลบ|ยกเลิก|(?:डिलीट|रद्द) कर(?:ो|ें|िए| दो| दें)|(?:हटा|मिटा)(?:ओ|एँ|एं| दो| दें)|(?<![\p{L}\p{M}])(?:احذف|احذفه|احذفها|ألغ|ألغِ|الغ|امسح|أزل)(?![\p{L}\p{M}])|(?:پاک|حذف|لغو) کن(?:ید)?(?![\p{L}\p{M}])|(?:حذف|منسوخ|ڈیلیٹ) کر(?:و|یں| دو| دیں)|مٹا(?:ؤ| دو| دیں)/u,
    change: /(?:作成|追加|編集|変更|修正|翻訳|複製|復元|短く)して(?![いるき])|(?:書い|作っ|直し)て(?![いるき])|(?:작성|추가|수정|변경|편집|번역|복제|복원)해(?!진|졌|야)|만들어|써\s?줘|바꿔|줄여|(?<![已])(?:创建|添加|写|编辑|修改|更改|缩短|翻译|复制|恢复|替换)(?![的了])|สร้าง|เพิ่ม|เขียน|แก้ไข|เปลี่ยน|ย่อ|แปล|(?:लिख|बना|बदल|जोड़)(?:ो|ें|ओ|एँ|एं| दो| दें)|(?:संपादित|छोटा|अनुवाद) कर(?:ो|ें| दो| दें)|(?<![\p{L}\p{M}])(?:أنشئ|اكتب|أضف|عدّل|عدل|غيّر|غير هذا|اختصر|ترجم|صحح|انسخ|استبدل)(?![\p{L}\p{M}])|(?:ویرایش|اضافه|کوتاه|ترجمه|عوض|اصلاح) کن(?:ید)?(?![\p{L}\p{M}])|بنویس|بساز|(?:تبدیل|شامل|مختصر|درست) کر(?:و|یں| دو| دیں)|لکھ(?:و|یں| دو| دیں)|بنا(?:ؤ|ئیں| دو| دیں)/u,
    reply: /(?:返信|返答|回答)して(?![いるき])|返事(?:を)?して(?![いるき])|(?:답장|답변|응답)해(?!진|졌|야)|답글\s?(?:달아|남겨)|(?<![已刚未])(?:回复|回覆|答复|答覆)(?![的了])|(?<!ที่)(?:ตอบกลับ|ตอบ)(?!แล้ว)|(?:जवाब|उत्तर) (?:दो|दें|दीजिए|दे दो|दे दें)|(?<![\p{L}\p{M}])(?:رد على|ردّ على|ردي على|أجب|أجيبي|جاوب)(?![\p{L}\p{M}])|(?:پاسخ|جواب) (?:بده|بدهید)(?![\p{L}\p{M}])|جواب (?:دو|دیں|دے دو|دے دیں)/u,
}

/** A sentence that forbids, puts off or asks about something is no order to do it. */
const negation = new RegExp(
    `${
        whole(
            "not|don['’]?t|do not|never|without|avoid|no need|stop|pas|jamais|sans|ne|nicht|nie|niemals|ohne|kein|keine|no|nunca|sin|jamás|non|senza|não|nem|sem|niet|nooit|zonder|geen|nie|bez|nigdy|не|никогда|без|sakın|hayır|jangan|tidak|tanpa|không|đừng|chưa"
        ).source
    }|ないで|しない|せずに|禁止|(?:하|지)\\s?마|말고|말아|않|不要|不用|别|別|不想|勿|อย่า|ไม่|मत|नहीं|बिना|(?<![\\p{L}\\p{M}])(?:لا|لن|بدون|دون|نکن|نکنید|نہ|مت|نہیں)(?![\\p{L}\\p{M}])`,
    'iu'
)
const question = new RegExp(
    `${
        whole(
            'how|what|when|why|who|which|whether|where|if|explain|comment|quand|pourquoi|qui|quoi|quel|quelle|quels|quelles|où|si|explique|wie|was|wann|warum|wer|welche|welcher|welches|wo|ob|wenn|cómo|qué|cuándo|por qué|quién|cuál|dónde|come|che cosa|cosa|quando|perché|chi|quale|dove|se|como|o que|por que|quem|qual|onde|hoe|wat|wanneer|waarom|wie|welke|waar|als|jak|co|kiedy|dlaczego|kto|który|gdzie|czy|jeśli|как|что|когда|почему|кто|какой|где|если|nasıl|ne zaman|neden|kim|hangi|nerede|eğer|bagaimana|apa|kapan|mengapa|siapa|mana|jika|thế nào|cái gì|khi nào|tại sao|nào|nếu'
        ).source
    }|方法|どう|なぜ|いつ|誰|어떻게|언제|왜|누가|방법|如何|怎么|怎樣|什么|什麼|为什么|谁|方法|วิธี|อย่างไร|เมื่อไร|ทำไม|ใคร|कैसे|क्या|कब|क्यों|कौन|(?<![\\p{L}\\p{M}])(?:كيف|ماذا|متى|لماذا|من الذي|چطور|چگونه|چه|چرا|کیسے|کیا|کب|کیوں|کون)(?![\\p{L}\\p{M}])`,
    'iu'
)
/** What makes a name of the word that follows: "the post", "sa publication", "how to publish". */
const namesNext =
    /(?<![\p{L}\p{M}\p{N}])(?:the|this|that|these|those|an?|my|your|his|her|its|our|their|of|before|after|by|le|la|les|un|une|des|du|de|ce|cette|ces|mon|ma|mes|ton|ta|tes|son|sa|ses|avant de|pour|der|die|das|den|dem|des|ein|eine|mein|meine|dein|deine|el|los|las|una|unos|del|mi|tu|su|il|lo|gli|uno|di|mio|mia|suo|sua|os?|as|um|uma|do|da|meu|minha|het|een|mijn|voor|aan) $/iu
/** The person who wants it done, before an infinitive. */
const wanted =
    /(?:(?:want|like|need|ask|asking|have|going|love|time|ready)(?: you)? to|te (?:demande|prie) de|(?:il faut|peux-tu|tu peux|pouvez-vous|vous pouvez|veux|voudrais|merci de)) $/iu

const later =
    /\d{1,2}\s?[:hH時点點시]\s?\d{0,2}|\d\s?(?:am|pm|uhr)|(?<![\p{L}\p{M}])(?:tomorrow|tonight|later|next|monday|tuesday|wednesday|thursday|friday|saturday|sunday|demain|ce soir|plus tard|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|morgen|später|heute abend|mañana|más tarde|domani|stasera|più tardi|amanhã|mais tarde|later|jutro|później|завтра|позже|yarın|sonra|besok|nanti|ngày mai)(?![\p{L}\p{M}])|明日|明天|내일|พรุ่งนี้|कल|غدا|غدًا|فردا|(?<![\p{L}\p{M}])کل(?![\p{L}\p{M}])/iu

/** A message this long holds more than what the person has to say. */
const longestRequest = 1_500

/**
 * Leaves the words of the person: not a quotation, which holds what a page said, nor an address or
 * the title of something they pointed at.
 */
export function personWords(message: string): string {
    return message
        .replace(/^[ \t]*>.*$/gmu, ' ')
        .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/gu, ' ')
        .replace(/@\[[^\]\n]*\]\([^)\n]*\)/gu, ' … ')
        .replace(/!?\[[^\]]*\]\([^)\s]*(?:\s+["'][^"']*["'])?\)/gu, ' … ')
        .replace(/\[[^\]]*\]\[[^\]]*\]/gu, ' … ')
        .replace(/\bhttps?:\/\/\S+/giu, ' … ')
        .replace(/“[^”]*”|«[^»]*»|„[^“”]*[“”]|"[^"\n]*"|「[^」]*」|『[^』]*』/gu, ' … ')
}

/**
 * What a question of the Assistant offers to do ("Je le publie ?"), and whether it gives a time.
 * Nobody gives an order there, so the word may stand anywhere.
 */
export function offeredActions(question: string): {
    readonly offers: ReadonlySet<PersonRequest>
    readonly later: boolean
    readonly forbids: boolean
} {
    const words = personWords(question).normalize('NFC').replaceAll('\u200c', ' ')
    const offers = new Set<PersonRequest>()
    for (const { kind, verb, noun } of spelled)
        if (
            words.search(verb) >= 0 ||
            forms[kind].test(words) ||
            // "Shall I post it", and not "I wrote a post".
            [...words.matchAll(noun)].some(({ index }) => {
                const before = words.slice(0, index)
                return linkBefore.test(before) || /(?<![\p{L}\p{N}])(?:i|we) $/iu.test(before)
            })
        )
            offers.add(kind)
    return { offers, later: later.test(words), forbids: negation.test(words) }
}

/** "Finally no, Friday": the no answers what came before, and forbids nothing in what follows. */
const answersNo =
    /^\s*(?:(?:actually|finally|finalement|en fait|oh|ah|euh)[\s,]+)*(?:no|non|nein|não|nee|nie|нет|hayır|tidak|không|لا|نه|نہیں)\s*[,،]\s*/iu

/**
 * A sentence up to the colon that introduces what follows. A colon inside a time
 * ("at 9:05") or an address ("example.com:8080", "https://...") introduces nothing.
 */
const sentenceHead = (sentence: string): string => {
    const digit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9'
    for (let index = 0; index < sentence.length; index++) {
        const char = sentence[index]
        if (char !== ':' && char !== '：') continue
        if (digit(sentence[index + 1])) {
            let end = index + 1
            while (digit(sentence[end])) end++
            // A time ("9:05") or the port of an address ("example.com:8080/page").
            if (digit(sentence[index - 1]) || sentence[end] === '/' || sentence[end] === undefined)
                continue
        }
        if (sentence[index + 1] === '/' && sentence[index + 2] === '/') continue
        if (sentence[index - 1] === '/') continue
        return sentence.slice(0, index)
    }
    return sentence
}

/**
 * The person's own words with what follows a colon in each sentence blanked, for publish,
 * remove and reply: what follows a colon says what a page or a comment said.
 */
export function ownRequestWords(message: string): string {
    return personWords(message)
        .split(/([.!?;\n。！？؟।]+)/u)
        .map(part => (/^[.!?;\n。！？؟।]+$/u.test(part) ? part : sentenceHead(part)))
        .join('')
}

/** What the person asks for in this message, and whether they gave a later time for it. */
export function personRequests(message: string): {
    readonly asks: ReadonlySet<PersonRequest>
    readonly later: boolean
} {
    // A text they give between quotes ends their sentence when another one follows.
    const words = personWords(message.replace(/(?<=[»”"])\s+(?=\p{Lu})/gu, '. '))
        .normalize('NFC')
        .replaceAll('\u200c', ' ')
    const asks = new Set<PersonRequest>()
    if (words.trim().length > longestRequest) return { asks, later: false }
    for (const written of words.split(/[!?;\n。！？؟।]|\.(?=\s|$)/u)) {
        const sentence = written.replace(answersNo, '')
        if (negation.test(sentence)) continue
        const placed = (text: string, found: RegExp, may: (before: string) => boolean) =>
            [...text.matchAll(found)].some(({ index }) => {
                const before = text.slice(0, index)
                if (question.test(before)) return false
                return may(before) && (wanted.test(before) || !/ to $/iu.test(before))
            })
        for (const { kind, verb, noun } of spelled) {
            // What follows a colon in a sentence says what a page or a comment said; publish,
            // remove and reply are read before it. "Publish this: ..." keeps its ask.
            const text =
                kind === 'publish' || kind === 'remove' || kind === 'reply'
                    ? sentenceHead(sentence)
                    : sentence
            if (
                placed(text, verb, before => wanted.test(before) || !namesNext.test(before)) ||
                placed(text, noun, before => linkBefore.test(before)) ||
                (forms[kind].test(text) && !question.test(text))
            )
                asks.add(kind)
        }
    }
    return { asks, later: later.test(words) }
}
