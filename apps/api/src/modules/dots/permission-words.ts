/* cspell:disable */
// What each increase allows, on cards that clients display as summary lines.
const hints: Readonly<Record<string, readonly [string, string]>> = {
    en: [
        'It can publish and reply without asking, even if a page or comment misleads it.',
        'It can write drafts and publish what you ask for without another check.',
    ],
    fr: [
        'Il peut publier et répondre sans demander, même si une page ou un commentaire le trompe.',
        'Il peut rédiger des brouillons et publier ce que vous demandez sans autre confirmation.',
    ],
    es: [
        'Puede publicar y responder sin preguntar, aunque una página o un comentario lo engañe.',
        'Puede escribir borradores y publicar lo que pidas sin volver a preguntar.',
    ],
    de: [
        'Er kann ohne Rückfrage posten und antworten, auch wenn ihn eine Seite oder ein Kommentar täuscht.',
        'Er kann Entwürfe schreiben und auf Wunsch ohne weitere Rückfrage veröffentlichen.',
    ],
    it: [
        'Può pubblicare e rispondere senza chiedere, anche se una pagina o un commento lo inganna.',
        'Può scrivere bozze e pubblicare ciò che chiedi senza altre conferme.',
    ],
    pt: [
        'Pode publicar e responder sem perguntar, mesmo se uma página ou um comentário o enganar.',
        'Pode criar rascunhos e publicar o que você pedir sem nova confirmação.',
    ],
    'pt-pt': [
        'Pode publicar e responder sem perguntar, mesmo que uma página ou um comentário o engane.',
        'Pode criar rascunhos e publicar o que pedir sem nova confirmação.',
    ],
    nl: [
        'Hij kan zonder te vragen plaatsen en reageren, ook als een pagina of reactie hem misleidt.',
        'Hij kan concepten maken en op verzoek publiceren zonder opnieuw te vragen.',
    ],
    pl: [
        'Może publikować i odpowiadać bez pytania, nawet gdy strona lub komentarz wprowadzi go w błąd.',
        'Może tworzyć szkice i publikować na Twoją prośbę bez ponownego pytania.',
    ],
    ja: [
        'ページやコメントに惑わされても、確認せずに投稿や返信ができます。',
        '下書きを作成し、依頼された内容を再確認せずに公開できます。',
    ],
    zh: [
        '即使受到网页或评论误导，它也能直接发帖和回复，无需询问。',
        '可以撰写草稿并按你的要求发布，无需再次确认。',
    ],
    ko: [
        '페이지나 댓글에 속아도 묻지 않고 게시하거나 답글을 달 수 있습니다.',
        '초안을 작성하고 요청한 내용을 다시 묻지 않고 게시할 수 있습니다.',
    ],
    id: [
        'Bot bisa menerbitkan dan membalas tanpa bertanya, meski tertipu halaman atau komentar.',
        'Bot dapat menulis draf dan menerbitkan yang Anda minta tanpa bertanya lagi.',
    ],
    ru: [
        'Может публиковать и отвечать без спроса, даже если страница или комментарий введут его в заблуждение.',
        'Может писать черновики и публиковать по вашей просьбе без повторного подтверждения.',
    ],
    tr: [
        'Bir sayfa veya yorum onu yanıltırsa bile sormadan paylaşım yapabilir ve yanıt verebilir.',
        'Taslak yazabilir ve istediğiniz içeriği tekrar sormadan yayımlayabilir.',
    ],
    vi: [
        'Bot có thể đăng và trả lời mà không hỏi, kể cả khi bị một trang hoặc bình luận đánh lừa.',
        'Bot có thể viết bản nháp và đăng theo yêu cầu mà không hỏi lại.',
    ],
    th: [
        'บอตอาจโพสต์และตอบโดยไม่ถาม แม้หน้าเว็บหรือความคิดเห็นจะทำให้เข้าใจผิด',
        'บอตเขียนฉบับร่างและโพสต์ตามที่คุณขอได้โดยไม่ถามซ้ำ',
    ],
    hi: [
        'किसी पेज या टिप्पणी से गुमराह होने पर भी यह बिना पूछे पोस्ट और जवाब दे सकता है।',
        'यह ड्राफ़्ट लिख सकता है और आपके कहने पर दोबारा पूछे बिना पोस्ट कर सकता है।',
    ],
    ar: [
        'يمكنه النشر والرد دون سؤالك حتى لو خدعته صفحة أو تعليق.',
        'يمكنه كتابة المسودات ونشر ما تطلبه دون سؤالك مجددًا.',
    ],
    fa: [
        'حتی اگر صفحه یا نظری آن را گمراه کند، می‌تواند بدون پرسیدن پست بگذارد و پاسخ دهد.',
        'می‌تواند پیش‌نویس بنویسد و آنچه را می‌خواهید بدون پرسش دوباره منتشر کند.',
    ],
    ur: [
        'کوئی صفحہ یا تبصرہ اسے گمراہ کر دے تب بھی یہ پوچھے بغیر پوسٹ اور جواب دے سکتا ہے۔',
        'یہ مسودے لکھ سکتا ہے اور آپ کے کہنے پر دوبارہ پوچھے بغیر پوسٹ کر سکتا ہے۔',
    ],
}
export function permissionHint(locale: string | null, level: 'alone' | 'essential') {
    return (hints[locale ?? 'en'] ?? hints.en!)[level === 'alone' ? 0 : 1]
}
