/**
 * The public review page's words, in every supported locale.
 *
 * This page is served by the API, outside the Studio, so it carries its own
 * catalog rather than the Studio's Paraglide messages. The sentences are short on
 * purpose: a person opened a link from someone they work with, and only needs to
 * know what they are looking at and what their two choices do. No counts appear,
 * so no plural rules are needed; dates are formatted by `Intl` in the reader's own
 * calendar, and German addresses the reader with "Sie".
 */

export interface ReviewPageText {
    /** The browser tab, with the project's name. */
    readonly documentTitle: string
    readonly heading: string
    readonly greeting: string
    readonly scheduled: string
    readonly expires: string
    readonly approve: string
    readonly requestChanges: string
    readonly commentLabel: string
    readonly commentRequired: string
    readonly approvedTitle: string
    readonly approvedBody: string
    readonly changesTitle: string
    readonly changesBody: string
    readonly expired: string
    readonly revoked: string
    readonly closed: string
    readonly changed: string
    readonly changedHint: string
    readonly notFound: string
    readonly rateLimited: string
    readonly attachment: string
    readonly formError: string
}

export const reviewPageLocales = [
    'en',
    'fr',
    'de',
    'es',
    'it',
    'pt',
    'pt-pt',
    'nl',
    'pl',
    'ru',
    'tr',
    'ja',
    'zh',
    'ko',
    'id',
    'vi',
    'th',
    'hi',
    'ar',
    'fa',
    'ur',
] as const

export type ReviewPageLocale = (typeof reviewPageLocales)[number]

export const reviewPageText: Readonly<Record<ReviewPageLocale, ReviewPageText>> = {
    en: {
        documentTitle: 'Review: {project}',
        heading: 'Review this post',
        greeting: '{reviewer}, this post is waiting for your decision.',
        scheduled: 'Scheduled for {date}',
        expires: 'This link stops working on {date}.',
        approve: 'Approve',
        requestChanges: 'Request changes',
        commentLabel: 'What should change?',
        commentRequired: 'Add a comment so the author knows what to change.',
        approvedTitle: 'Approved',
        approvedBody: 'The author knows you approved this post.',
        changesTitle: 'Changes requested',
        changesBody: 'The author receives your comment and can send a new link.',
        expired: 'This link has expired.',
        revoked: 'This link was turned off.',
        closed: 'This review is closed.',
        changed: 'This post changed since the link was sent.',
        changedHint: 'Ask the author for a new link.',
        notFound: 'This link does not lead to a post.',
        rateLimited: 'Too many tries. Wait a minute and open the link again.',
        attachment: 'Attachment',
        formError: 'The decision did not go through. Try again.',
    },
    fr: {
        documentTitle: 'Relecture : {project}',
        heading: 'Relire ce post',
        greeting: '{reviewer}, ce post attend votre décision.',
        scheduled: 'Programmé pour le {date}',
        expires: 'Ce lien expire le {date}.',
        approve: 'Approuver',
        requestChanges: 'Demander des modifications',
        commentLabel: 'Que faut-il changer ?',
        commentRequired: 'Ajoutez un commentaire pour indiquer ce qu’il faut changer.',
        approvedTitle: 'Approuvé',
        approvedBody: 'L’auteur sait que vous avez approuvé ce post.',
        changesTitle: 'Modifications demandées',
        changesBody: 'L’auteur reçoit votre commentaire et peut envoyer un nouveau lien.',
        expired: 'Ce lien a expiré.',
        revoked: 'Ce lien a été désactivé.',
        closed: 'Cette relecture est terminée.',
        changed: 'Ce post a changé depuis l’envoi du lien.',
        changedHint: 'Demandez un nouveau lien à l’auteur.',
        notFound: 'Ce lien ne mène à aucun post.',
        rateLimited: 'Trop de tentatives. Patientez une minute et rouvrez le lien.',
        attachment: 'Pièce jointe',
        formError: 'La décision n’a pas été enregistrée. Réessayez.',
    },
    de: {
        documentTitle: 'Prüfung: {project}',
        heading: 'Diesen Beitrag prüfen',
        greeting: '{reviewer}, dieser Beitrag wartet auf Ihre Entscheidung.',
        scheduled: 'Geplant für {date}',
        expires: 'Dieser Link läuft am {date} ab.',
        approve: 'Freigeben',
        requestChanges: 'Änderungen anfragen',
        commentLabel: 'Was soll geändert werden?',
        commentRequired:
            'Schreiben Sie einen Kommentar, damit die Autorin weiß, was zu ändern ist.',
        approvedTitle: 'Freigegeben',
        approvedBody: 'Die Autorin weiß, dass Sie diesen Beitrag freigegeben haben.',
        changesTitle: 'Änderungen angefragt',
        changesBody: 'Die Autorin erhält Ihren Kommentar und kann einen neuen Link senden.',
        expired: 'Dieser Link ist abgelaufen.',
        revoked: 'Dieser Link wurde deaktiviert.',
        closed: 'Diese Prüfung ist abgeschlossen.',
        changed: 'Dieser Beitrag hat sich seit dem Versand des Links geändert.',
        changedHint: 'Bitten Sie die Autorin um einen neuen Link.',
        notFound: 'Dieser Link führt zu keinem Beitrag.',
        rateLimited: 'Zu viele Versuche. Warten Sie eine Minute und öffnen Sie den Link erneut.',
        attachment: 'Anhang',
        formError: 'Die Entscheidung wurde nicht gespeichert. Versuchen Sie es erneut.',
    },
    es: {
        documentTitle: 'Revisión: {project}',
        heading: 'Revisa esta publicación',
        greeting: '{reviewer}, esta publicación espera tu decisión.',
        scheduled: 'Programada para {date}',
        expires: 'Este enlace deja de funcionar el {date}.',
        approve: 'Aprobar',
        requestChanges: 'Pedir cambios',
        commentLabel: '¿Qué hay que cambiar?',
        commentRequired: 'Añade un comentario para que el autor sepa qué cambiar.',
        approvedTitle: 'Aprobada',
        approvedBody: 'El autor sabe que has aprobado esta publicación.',
        changesTitle: 'Cambios pedidos',
        changesBody: 'El autor recibe tu comentario y puede enviar un nuevo enlace.',
        expired: 'Este enlace ha caducado.',
        revoked: 'Este enlace se ha desactivado.',
        closed: 'Esta revisión está cerrada.',
        changed: 'Esta publicación cambió desde que se envió el enlace.',
        changedHint: 'Pide un enlace nuevo al autor.',
        notFound: 'Este enlace no lleva a ninguna publicación.',
        rateLimited: 'Demasiados intentos. Espera un minuto y abre el enlace de nuevo.',
        attachment: 'Adjunto',
        formError: 'La decisión no se guardó. Inténtalo de nuevo.',
    },
    it: {
        documentTitle: 'Revisione: {project}',
        heading: 'Rivedi questo post',
        greeting: '{reviewer}, questo post attende la tua decisione.',
        scheduled: 'Programmato per {date}',
        expires: 'Questo link smette di funzionare il {date}.',
        approve: 'Approva',
        requestChanges: 'Chiedi modifiche',
        commentLabel: 'Cosa va cambiato?',
        commentRequired: 'Aggiungi un commento per dire all’autore cosa cambiare.',
        approvedTitle: 'Approvato',
        approvedBody: 'L’autore sa che hai approvato questo post.',
        changesTitle: 'Modifiche richieste',
        changesBody: 'L’autore riceve il tuo commento e può inviare un nuovo link.',
        expired: 'Questo link è scaduto.',
        revoked: 'Questo link è stato disattivato.',
        closed: 'Questa revisione è chiusa.',
        changed: 'Questo post è cambiato dopo l’invio del link.',
        changedHint: 'Chiedi un nuovo link all’autore.',
        notFound: 'Questo link non porta a nessun post.',
        rateLimited: 'Troppi tentativi. Attendi un minuto e riapri il link.',
        attachment: 'Allegato',
        formError: 'La decisione non è stata salvata. Riprova.',
    },
    pt: {
        documentTitle: 'Revisão: {project}',
        heading: 'Revisar esta publicação',
        greeting: '{reviewer}, esta publicação espera a sua decisão.',
        scheduled: 'Programada para {date}',
        expires: 'Este link para de funcionar em {date}.',
        approve: 'Aprovar',
        requestChanges: 'Pedir alterações',
        commentLabel: 'O que deve mudar?',
        commentRequired: 'Escreva um comentário para o autor saber o que mudar.',
        approvedTitle: 'Aprovada',
        approvedBody: 'O autor sabe que você aprovou esta publicação.',
        changesTitle: 'Alterações pedidas',
        changesBody: 'O autor recebe o seu comentário e pode enviar um novo link.',
        expired: 'Este link expirou.',
        revoked: 'Este link foi desativado.',
        closed: 'Esta revisão está encerrada.',
        changed: 'Esta publicação mudou desde o envio do link.',
        changedHint: 'Peça um novo link ao autor.',
        notFound: 'Este link não leva a nenhuma publicação.',
        rateLimited: 'Tentativas demais. Aguarde um minuto e abra o link de novo.',
        attachment: 'Anexo',
        formError: 'A decisão não foi registrada. Tente de novo.',
    },
    'pt-pt': {
        documentTitle: 'Revisão: {project}',
        heading: 'Rever esta publicação',
        greeting: '{reviewer}, esta publicação aguarda a sua decisão.',
        scheduled: 'Programada para {date}',
        expires: 'Esta ligação deixa de funcionar a {date}.',
        approve: 'Aprovar',
        requestChanges: 'Pedir alterações',
        commentLabel: 'O que deve mudar?',
        commentRequired: 'Escreva um comentário para o autor saber o que mudar.',
        approvedTitle: 'Aprovada',
        approvedBody: 'O autor sabe que aprovou esta publicação.',
        changesTitle: 'Alterações pedidas',
        changesBody: 'O autor recebe o seu comentário e pode enviar uma nova ligação.',
        expired: 'Esta ligação expirou.',
        revoked: 'Esta ligação foi desativada.',
        closed: 'Esta revisão está encerrada.',
        changed: 'Esta publicação mudou depois do envio da ligação.',
        changedHint: 'Peça uma nova ligação ao autor.',
        notFound: 'Esta ligação não leva a nenhuma publicação.',
        rateLimited: 'Demasiadas tentativas. Aguarde um minuto e abra a ligação de novo.',
        attachment: 'Anexo',
        formError: 'A decisão não foi registada. Tente novamente.',
    },
    nl: {
        documentTitle: 'Beoordeling: {project}',
        heading: 'Beoordeel dit bericht',
        greeting: '{reviewer}, dit bericht wacht op uw beslissing.',
        scheduled: 'Gepland voor {date}',
        expires: 'Deze link werkt tot {date}.',
        approve: 'Goedkeuren',
        requestChanges: 'Wijzigingen vragen',
        commentLabel: 'Wat moet er anders?',
        commentRequired: 'Schrijf een opmerking zodat de auteur weet wat er anders moet.',
        approvedTitle: 'Goedgekeurd',
        approvedBody: 'De auteur weet dat u dit bericht hebt goedgekeurd.',
        changesTitle: 'Wijzigingen gevraagd',
        changesBody: 'De auteur ontvangt uw opmerking en kan een nieuwe link sturen.',
        expired: 'Deze link is verlopen.',
        revoked: 'Deze link is uitgezet.',
        closed: 'Deze beoordeling is gesloten.',
        changed: 'Dit bericht is gewijzigd sinds de link werd verstuurd.',
        changedHint: 'Vraag de auteur om een nieuwe link.',
        notFound: 'Deze link leidt naar geen bericht.',
        rateLimited: 'Te veel pogingen. Wacht een minuut en open de link opnieuw.',
        attachment: 'Bijlage',
        formError: 'De beslissing is niet opgeslagen. Probeer het opnieuw.',
    },
    pl: {
        documentTitle: 'Przegląd: {project}',
        heading: 'Przejrzyj ten wpis',
        greeting: '{reviewer}, ten wpis czeka na Twoją decyzję.',
        scheduled: 'Zaplanowany na {date}',
        expires: 'Ten link przestanie działać {date}.',
        approve: 'Zatwierdź',
        requestChanges: 'Poproś o zmiany',
        commentLabel: 'Co należy zmienić?',
        commentRequired: 'Dodaj komentarz, aby autor wiedział, co zmienić.',
        approvedTitle: 'Zatwierdzony',
        approvedBody: 'Autor wie, że zatwierdziłeś ten wpis.',
        changesTitle: 'Poproszono o zmiany',
        changesBody: 'Autor otrzyma Twój komentarz i może wysłać nowy link.',
        expired: 'Ten link wygasł.',
        revoked: 'Ten link został wyłączony.',
        closed: 'Ten przegląd jest zamknięty.',
        changed: 'Ten wpis zmienił się od wysłania linku.',
        changedHint: 'Poproś autora o nowy link.',
        notFound: 'Ten link nie prowadzi do żadnego wpisu.',
        rateLimited: 'Zbyt wiele prób. Odczekaj minutę i otwórz link ponownie.',
        attachment: 'Załącznik',
        formError: 'Decyzja nie została zapisana. Spróbuj ponownie.',
    },
    ru: {
        documentTitle: 'Проверка: {project}',
        heading: 'Проверьте этот пост',
        greeting: '{reviewer}, этот пост ждёт вашего решения.',
        scheduled: 'Запланирован на {date}',
        expires: 'Эта ссылка перестанет работать {date}.',
        approve: 'Одобрить',
        requestChanges: 'Запросить правки',
        commentLabel: 'Что изменить?',
        commentRequired: 'Добавьте комментарий, чтобы автор знал, что изменить.',
        approvedTitle: 'Одобрено',
        approvedBody: 'Автор знает, что вы одобрили этот пост.',
        changesTitle: 'Запрошены правки',
        changesBody: 'Автор получит ваш комментарий и сможет отправить новую ссылку.',
        expired: 'Срок действия ссылки истёк.',
        revoked: 'Ссылка отключена.',
        closed: 'Эта проверка закрыта.',
        changed: 'Пост изменился после отправки ссылки.',
        changedHint: 'Попросите автора отправить новую ссылку.',
        notFound: 'Эта ссылка не ведёт к посту.',
        rateLimited: 'Слишком много попыток. Подождите минуту и откройте ссылку снова.',
        attachment: 'Вложение',
        formError: 'Решение не сохранено. Попробуйте снова.',
    },
    tr: {
        documentTitle: 'İnceleme: {project}',
        heading: 'Bu gönderiyi incele',
        greeting: '{reviewer}, bu gönderi kararınızı bekliyor.',
        scheduled: '{date} için planlandı',
        expires: 'Bu bağlantı {date} tarihinde çalışmayı durdurur.',
        approve: 'Onayla',
        requestChanges: 'Değişiklik iste',
        commentLabel: 'Ne değişmeli?',
        commentRequired: 'Yazarın neyi değiştireceğini bilmesi için bir yorum ekleyin.',
        approvedTitle: 'Onaylandı',
        approvedBody: 'Yazar bu gönderiyi onayladığınızı biliyor.',
        changesTitle: 'Değişiklik istendi',
        changesBody: 'Yazar yorumunuzu alır ve yeni bir bağlantı gönderebilir.',
        expired: 'Bu bağlantının süresi doldu.',
        revoked: 'Bu bağlantı kapatıldı.',
        closed: 'Bu inceleme kapandı.',
        changed: 'Bağlantı gönderildikten sonra bu gönderi değişti.',
        changedHint: 'Yazardan yeni bir bağlantı isteyin.',
        notFound: 'Bu bağlantı bir gönderiye gitmiyor.',
        rateLimited: 'Çok fazla deneme. Bir dakika bekleyip bağlantıyı yeniden açın.',
        attachment: 'Ek',
        formError: 'Karar kaydedilmedi. Tekrar deneyin.',
    },
    ja: {
        documentTitle: '確認: {project}',
        heading: 'この投稿を確認',
        greeting: '{reviewer} さん、この投稿はあなたの判断を待っています。',
        scheduled: '{date} に予定',
        expires: 'このリンクは {date} に使えなくなります。',
        approve: '承認する',
        requestChanges: '変更を依頼',
        commentLabel: 'どこを変えますか。',
        commentRequired: '何を変えるか、作成者に伝わるようコメントを書いてください。',
        approvedTitle: '承認しました',
        approvedBody: 'この投稿を承認したことが作成者に伝わります。',
        changesTitle: '変更を依頼しました',
        changesBody: 'コメントは作成者に届き、新しいリンクを送ることができます。',
        expired: 'このリンクは期限切れです。',
        revoked: 'このリンクは無効にされました。',
        closed: 'この確認は終了しました。',
        changed: 'リンクを送ったあとで、この投稿は変更されました。',
        changedHint: '作成者に新しいリンクを頼んでください。',
        notFound: 'このリンクはどの投稿にもつながりません。',
        rateLimited: '試行が多すぎます。1 分待ってからリンクを開き直してください。',
        attachment: '添付ファイル',
        formError: '判断を保存できませんでした。もう一度お試しください。',
    },
    zh: {
        documentTitle: '审阅：{project}',
        heading: '审阅这篇帖子',
        greeting: '{reviewer}，这篇帖子正在等待你的决定。',
        scheduled: '计划于 {date}',
        expires: '此链接将于 {date} 失效。',
        approve: '批准',
        requestChanges: '请求修改',
        commentLabel: '需要改什么？',
        commentRequired: '写一条评论，让作者知道该改什么。',
        approvedTitle: '已批准',
        approvedBody: '作者知道你批准了这篇帖子。',
        changesTitle: '已请求修改',
        changesBody: '作者会收到你的评论，并且可以发送新链接。',
        expired: '此链接已过期。',
        revoked: '此链接已停用。',
        closed: '此审阅已结束。',
        changed: '链接发出后，这篇帖子已经改变。',
        changedHint: '请向作者索取新链接。',
        notFound: '此链接没有对应的帖子。',
        rateLimited: '尝试次数过多。请等一分钟再打开链接。',
        attachment: '附件',
        formError: '决定没有保存。请重试。',
    },
    ko: {
        documentTitle: '검토: {project}',
        heading: '이 게시물 검토',
        greeting: '{reviewer}님, 이 게시물이 결정을 기다리고 있습니다.',
        scheduled: '{date}에 예정',
        expires: '이 링크는 {date}에 작동을 멈춥니다.',
        approve: '승인',
        requestChanges: '수정 요청',
        commentLabel: '무엇을 바꿀까요?',
        commentRequired: '작성자가 무엇을 바꿀지 알 수 있게 댓글을 남겨 주세요.',
        approvedTitle: '승인했습니다',
        approvedBody: '이 게시물을 승인한 것이 작성자에게 전달됩니다.',
        changesTitle: '수정을 요청했습니다',
        changesBody: '댓글이 작성자에게 전달되고, 작성자는 새 링크를 보낼 수 있습니다.',
        expired: '이 링크는 만료되었습니다.',
        revoked: '이 링크는 꺼졌습니다.',
        closed: '이 검토는 끝났습니다.',
        changed: '링크를 보낸 뒤 이 게시물이 바뀌었습니다.',
        changedHint: '작성자에게 새 링크를 요청하세요.',
        notFound: '이 링크는 어떤 게시물로도 이어지지 않습니다.',
        rateLimited: '시도가 너무 많습니다. 1분 뒤에 링크를 다시 여세요.',
        attachment: '첨부 파일',
        formError: '결정이 저장되지 않았습니다. 다시 시도해 주세요.',
    },
    id: {
        documentTitle: 'Tinjau: {project}',
        heading: 'Tinjau pos ini',
        greeting: '{reviewer}, pos ini menunggu keputusan Anda.',
        scheduled: 'Dijadwalkan pada {date}',
        expires: 'Tautan ini berhenti berfungsi pada {date}.',
        approve: 'Setujui',
        requestChanges: 'Minta perubahan',
        commentLabel: 'Apa yang perlu diubah?',
        commentRequired: 'Tambahkan komentar agar penulis tahu apa yang perlu diubah.',
        approvedTitle: 'Disetujui',
        approvedBody: 'Penulis tahu Anda menyetujui pos ini.',
        changesTitle: 'Perubahan diminta',
        changesBody: 'Penulis menerima komentar Anda dan dapat mengirim tautan baru.',
        expired: 'Tautan ini sudah kedaluwarsa.',
        revoked: 'Tautan ini telah dimatikan.',
        closed: 'Tinjauan ini sudah ditutup.',
        changed: 'Pos ini berubah setelah tautan dikirim.',
        changedHint: 'Minta tautan baru kepada penulis.',
        notFound: 'Tautan ini tidak menuju pos mana pun.',
        rateLimited: 'Terlalu banyak percobaan. Tunggu satu menit lalu buka tautannya lagi.',
        attachment: 'Lampiran',
        formError: 'Keputusan tidak tersimpan. Coba lagi.',
    },
    vi: {
        documentTitle: 'Xem xét: {project}',
        heading: 'Xem xét bài đăng này',
        greeting: '{reviewer}, bài đăng này đang chờ quyết định của bạn.',
        scheduled: 'Lên lịch vào {date}',
        expires: 'Liên kết này ngừng hoạt động vào {date}.',
        approve: 'Phê duyệt',
        requestChanges: 'Yêu cầu chỉnh sửa',
        commentLabel: 'Cần thay đổi gì?',
        commentRequired: 'Thêm nhận xét để tác giả biết cần thay đổi điều gì.',
        approvedTitle: 'Đã phê duyệt',
        approvedBody: 'Tác giả biết bạn đã phê duyệt bài đăng này.',
        changesTitle: 'Đã yêu cầu chỉnh sửa',
        changesBody: 'Tác giả nhận được nhận xét của bạn và có thể gửi liên kết mới.',
        expired: 'Liên kết này đã hết hạn.',
        revoked: 'Liên kết này đã bị tắt.',
        closed: 'Lần xem xét này đã kết thúc.',
        changed: 'Bài đăng đã thay đổi sau khi liên kết được gửi.',
        changedHint: 'Hãy xin tác giả một liên kết mới.',
        notFound: 'Liên kết này không dẫn đến bài đăng nào.',
        rateLimited: 'Quá nhiều lần thử. Chờ một phút rồi mở lại liên kết.',
        attachment: 'Tệp đính kèm',
        formError: 'Quyết định chưa được lưu. Hãy thử lại.',
    },
    th: {
        documentTitle: 'ตรวจทาน: {project}',
        heading: 'ตรวจทานโพสต์นี้',
        greeting: '{reviewer} โพสต์นี้รอการตัดสินใจของคุณ',
        scheduled: 'กำหนดไว้ {date}',
        expires: 'ลิงก์นี้ใช้ได้ถึง {date}',
        approve: 'อนุมัติ',
        requestChanges: 'ขอให้แก้ไข',
        commentLabel: 'ควรแก้อะไร',
        commentRequired: 'เขียนความคิดเห็นเพื่อให้ผู้เขียนรู้ว่าควรแก้อะไร',
        approvedTitle: 'อนุมัติแล้ว',
        approvedBody: 'ผู้เขียนรู้ว่าคุณอนุมัติโพสต์นี้แล้ว',
        changesTitle: 'ขอให้แก้ไขแล้ว',
        changesBody: 'ผู้เขียนจะได้รับความคิดเห็นของคุณและส่งลิงก์ใหม่ได้',
        expired: 'ลิงก์นี้หมดอายุแล้ว',
        revoked: 'ลิงก์นี้ถูกปิดแล้ว',
        closed: 'การตรวจทานนี้ปิดแล้ว',
        changed: 'โพสต์นี้เปลี่ยนไปหลังจากส่งลิงก์',
        changedHint: 'ขอลิงก์ใหม่จากผู้เขียน',
        notFound: 'ลิงก์นี้ไม่ได้ไปยังโพสต์ใด',
        rateLimited: 'พยายามหลายครั้งเกินไป รอสักครู่แล้วเปิดลิงก์อีกครั้ง',
        attachment: 'ไฟล์แนบ',
        formError: 'บันทึกการตัดสินใจไม่สำเร็จ ลองอีกครั้ง',
    },
    hi: {
        documentTitle: 'समीक्षा: {project}',
        heading: 'इस पोस्ट की समीक्षा करें',
        greeting: '{reviewer}, यह पोस्ट आपके निर्णय की प्रतीक्षा कर रही है।',
        scheduled: '{date} के लिए निर्धारित',
        expires: 'यह लिंक {date} को काम करना बंद कर देगा।',
        approve: 'स्वीकृत करें',
        requestChanges: 'बदलाव का अनुरोध करें',
        commentLabel: 'क्या बदलना चाहिए?',
        commentRequired: 'टिप्पणी लिखें ताकि लेखक को पता चले कि क्या बदलना है।',
        approvedTitle: 'स्वीकृत',
        approvedBody: 'लेखक को पता है कि आपने यह पोस्ट स्वीकृत की है।',
        changesTitle: 'बदलाव का अनुरोध किया गया',
        changesBody: 'लेखक को आपकी टिप्पणी मिलती है और वह नया लिंक भेज सकता है।',
        expired: 'यह लिंक समाप्त हो गया है।',
        revoked: 'यह लिंक बंद कर दिया गया है।',
        closed: 'यह समीक्षा पूरी हो चुकी है।',
        changed: 'लिंक भेजने के बाद यह पोस्ट बदल गई है।',
        changedHint: 'लेखक से नया लिंक माँगें।',
        notFound: 'यह लिंक किसी पोस्ट तक नहीं जाता।',
        rateLimited: 'बहुत अधिक प्रयास। एक मिनट रुककर लिंक फिर खोलें।',
        attachment: 'संलग्नक',
        formError: 'निर्णय सहेजा नहीं गया। फिर से कोशिश करें।',
    },
    ar: {
        documentTitle: 'مراجعة: {project}',
        heading: 'راجِع هذا المنشور',
        greeting: '{reviewer}، هذا المنشور ينتظر قرارك.',
        scheduled: 'مجدول في {date}',
        expires: 'يتوقف هذا الرابط عن العمل في {date}.',
        approve: 'موافقة',
        requestChanges: 'طلب تعديلات',
        commentLabel: 'ما الذي يجب تغييره؟',
        commentRequired: 'اكتب تعليقاً ليعرف الكاتب ما يجب تغييره.',
        approvedTitle: 'تمت الموافقة',
        approvedBody: 'يعرف الكاتب أنك وافقت على هذا المنشور.',
        changesTitle: 'طُلب تعديل',
        changesBody: 'يصل تعليقك إلى الكاتب ويمكنه إرسال رابط جديد.',
        expired: 'انتهت صلاحية هذا الرابط.',
        revoked: 'أُوقف هذا الرابط.',
        closed: 'أُغلقت هذه المراجعة.',
        changed: 'تغيّر هذا المنشور بعد إرسال الرابط.',
        changedHint: 'اطلب من الكاتب رابطاً جديداً.',
        notFound: 'هذا الرابط لا يؤدي إلى أي منشور.',
        rateLimited: 'محاولات كثيرة. انتظر دقيقة ثم افتح الرابط مرة أخرى.',
        attachment: 'مرفق',
        formError: 'لم يُحفظ القرار. حاول مرة أخرى.',
    },
    fa: {
        documentTitle: 'بررسی: {project}',
        heading: 'این نوشته را بررسی کنید',
        greeting: '{reviewer}، این نوشته منتظر تصمیم شماست.',
        scheduled: 'زمان‌بندی برای {date}',
        expires: 'این پیوند در {date} از کار می‌افتد.',
        approve: 'تأیید',
        requestChanges: 'درخواست تغییر',
        commentLabel: 'چه چیزی باید تغییر کند؟',
        commentRequired: 'یک نظر بنویسید تا نویسنده بداند چه چیزی را تغییر دهد.',
        approvedTitle: 'تأیید شد',
        approvedBody: 'نویسنده می‌داند که این نوشته را تأیید کرده‌اید.',
        changesTitle: 'تغییر درخواست شد',
        changesBody: 'نظر شما به نویسنده می‌رسد و او می‌تواند پیوند تازه بفرستد.',
        expired: 'این پیوند منقضی شده است.',
        revoked: 'این پیوند غیرفعال شده است.',
        closed: 'این بررسی بسته شده است.',
        changed: 'این نوشته پس از فرستادن پیوند تغییر کرده است.',
        changedHint: 'از نویسنده پیوند تازه بخواهید.',
        notFound: 'این پیوند به هیچ نوشته‌ای نمی‌رسد.',
        rateLimited: 'تلاش‌های زیاد. یک دقیقه صبر کنید و پیوند را دوباره باز کنید.',
        attachment: 'پیوست',
        formError: 'تصمیم ذخیره نشد. دوباره تلاش کنید.',
    },
    ur: {
        documentTitle: 'جائزہ: {project}',
        heading: 'اس پوسٹ کا جائزہ لیں',
        greeting: '{reviewer}، یہ پوسٹ آپ کے فیصلے کا انتظار کر رہی ہے۔',
        scheduled: '{date} کے لیے مقرر',
        expires: 'یہ لنک {date} کو کام کرنا بند کر دے گا۔',
        approve: 'منظور کریں',
        requestChanges: 'تبدیلی کی درخواست',
        commentLabel: 'کیا تبدیل ہونا چاہیے؟',
        commentRequired: 'تبصرہ لکھیں تاکہ مصنف کو معلوم ہو کہ کیا تبدیل کرنا ہے۔',
        approvedTitle: 'منظور شدہ',
        approvedBody: 'مصنف جانتا ہے کہ آپ نے یہ پوسٹ منظور کر لی ہے۔',
        changesTitle: 'تبدیلی کی درخواست ہو گئی',
        changesBody: 'مصنف کو آپ کا تبصرہ ملتا ہے اور وہ نیا لنک بھیج سکتا ہے۔',
        expired: 'یہ لنک میعاد ختم ہو گیا ہے۔',
        revoked: 'یہ لنک بند کر دیا گیا ہے۔',
        closed: 'یہ جائزہ مکمل ہو گیا ہے۔',
        changed: 'لنک بھیجنے کے بعد یہ پوسٹ تبدیل ہو گئی ہے۔',
        changedHint: 'مصنف سے نیا لنک مانگیں۔',
        notFound: 'یہ لنک کسی پوسٹ تک نہیں پہنچتا۔',
        rateLimited: 'بہت زیادہ کوششیں۔ ایک منٹ انتظار کریں اور لنک دوبارہ کھولیں۔',
        attachment: 'منسلکہ',
        formError: 'فیصلہ محفوظ نہیں ہوا۔ دوبارہ کوشش کریں۔',
    },
}

/** The locale a review page renders in, from the reader's own language header. */
export function reviewPageLocale(languages: readonly string[]): ReviewPageLocale {
    for (const language of languages) {
        const normalized = language.trim().toLowerCase().replace('_', '-')
        if (normalized === 'pt-pt') return 'pt-pt'
        const base = normalized.split('-')[0] ?? ''
        if ((reviewPageLocales as readonly string[]).includes(base)) {
            return base as ReviewPageLocale
        }
    }
    return 'en'
}

/** Parse `Accept-Language` into the ordered tags the reader prefers. */
export function acceptLanguageTags(header: string | null): readonly string[] {
    if (header === null) return []
    return header
        .split(',')
        .flatMap(part => {
            const [tag, ...parameters] = part.trim().split(';')
            if (tag === undefined || tag === '') return []
            const quality = parameters
                .map(parameter => parameter.trim())
                .find(parameter => parameter.startsWith('q='))
            const parsed = quality === undefined ? 1 : Number.parseFloat(quality.slice(2))
            return Number.isNaN(parsed) || parsed <= 0 ? [] : [{ quality: parsed, tag }]
        })
        .toSorted((left, right) => right.quality - left.quality)
        .map(entry => entry.tag)
}

export function isRightToLeftLocale(locale: ReviewPageLocale): boolean {
    return locale === 'ar' || locale === 'fa' || locale === 'ur'
}

/**
 * The digits a language writes dates in, as a browser resolves them from CLDR.
 *
 * Arabic writes Arabic-Indic digits (١٨) and Persian writes the extended form
 * (۱۸); every other supported language writes Latin digits. The server's ICU
 * defaults both to Latin, so the page names the system instead of trusting it.
 */
export function reviewPageNumberingSystem(locale: ReviewPageLocale): 'arab' | 'arabext' | 'latn' {
    if (locale === 'ar') return 'arab'
    if (locale === 'fa') return 'arabext'
    return 'latn'
}

/** The `Intl` tag for a review page locale. */
export function reviewPageIntlLocale(locale: ReviewPageLocale): string {
    return locale === 'pt-pt' ? 'pt-PT' : locale
}

/**
 * The date a reviewer reads: the project's own zone, in the reader's language
 * and in the digits that language writes dates in.
 *
 * Browsers pick the digits from CLDR, where Arabic is `arab` and Persian is
 * `arabext`; the server's ICU answers `latn` for both, so the page would print
 * "18 December" where the Studio prints "١٨ ديسمبر". Naming the system keeps
 * the page and the Studio on the same digits.
 */
export function formatReviewDate(
    instant: number,
    locale: ReviewPageLocale,
    timeZone: string,
    withTime: boolean
): string {
    const formatter = new Intl.DateTimeFormat(reviewPageIntlLocale(locale), {
        dateStyle: 'long',
        ...(withTime ? { timeStyle: 'short' } : {}),
        numberingSystem: reviewPageNumberingSystem(locale),
        timeZone,
    })
    return formatter.format(instant)
}
