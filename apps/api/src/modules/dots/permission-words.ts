/* cspell:disable */
// The same hints as the level picker, included on cards for clients that only show summary lines.
const hints: Readonly<Record<string, readonly [string, string]>> = {
    en: [
        'It can publish and reply without asking, even if a page or comment misleads it.',
        'It writes freely and asks before publishing.',
    ],
    fr: [
        'Il peut publier et répondre sans demander, même si une page ou un commentaire le trompe.',
        'Il écrit librement et demande avant de publier.',
    ],
    es: [
        'Puede publicar y responder sin preguntar, aunque una página o un comentario lo engañe.',
        'Escribe libremente y pregunta antes de publicar.',
    ],
    de: [
        'Er kann ohne Rückfrage posten und antworten, auch wenn ihn eine Seite oder ein Kommentar täuscht.',
        'Er schreibt frei und fragt vor dem Veröffentlichen.',
    ],
    it: [
        'Può pubblicare e rispondere senza chiedere, anche se una pagina o un commento lo inganna.',
        'Scrive liberamente e chiede prima di pubblicare.',
    ],
    pt: [
        'Pode publicar e responder sem perguntar, mesmo se uma página ou um comentário o enganar.',
        'Ele escreve livremente e pergunta antes de publicar.',
    ],
    'pt-pt': [
        'Pode publicar e responder sem perguntar, mesmo que uma página ou um comentário o engane.',
        'Escreve livremente e pergunta antes de publicar.',
    ],
    nl: [
        'Hij kan zonder te vragen plaatsen en reageren, ook als een pagina of reactie hem misleidt.',
        'Schrijft vrij en vraagt het vóór het publiceren.',
    ],
    pl: [
        'Może publikować i odpowiadać bez pytania, nawet gdy strona lub komentarz wprowadzi go w błąd.',
        'Pisze swobodnie i pyta przed publikacją.',
    ],
    ja: [
        'ページやコメントに惑わされても、確認せずに投稿や返信ができます。',
        '自由に書き、公開の前に確認します。',
    ],
    zh: ['即使受到网页或评论误导，它也能直接发帖和回复，无需询问。', '自由撰写，发布前询问。'],
    ko: [
        '페이지나 댓글에 속아도 묻지 않고 게시하거나 답글을 달 수 있습니다.',
        '자유롭게 쓰고 게시하기 전에 확인합니다.',
    ],
    id: [
        'Bot bisa menerbitkan dan membalas tanpa bertanya, meski tertipu halaman atau komentar.',
        'Menulis dengan bebas dan bertanya sebelum menerbitkan.',
    ],
    ru: [
        'Может публиковать и отвечать без спроса, даже если страница или комментарий введут его в заблуждение.',
        'Пишет свободно и спрашивает перед публикацией.',
    ],
    tr: [
        'Bir sayfa veya yorum onu yanıltırsa bile sormadan paylaşım yapabilir ve yanıt verebilir.',
        'Serbestçe yazar, yayınlamadan önce sorar.',
    ],
    vi: [
        'Bot có thể đăng và trả lời mà không hỏi, kể cả khi bị một trang hoặc bình luận đánh lừa.',
        'Tự do viết và hỏi trước khi đăng.',
    ],
    th: [
        'บอตอาจโพสต์และตอบโดยไม่ถาม แม้หน้าเว็บหรือความคิดเห็นจะทำให้เข้าใจผิด',
        'เขียนได้อย่างอิสระและถามก่อนเผยแพร่',
    ],
    hi: [
        'किसी पेज या टिप्पणी से गुमराह होने पर भी यह बिना पूछे पोस्ट और जवाब दे सकता है।',
        'खुलकर लिखता है और प्रकाशित करने से पहले पूछता है।',
    ],
    ar: ['يمكنه النشر والرد دون سؤالك حتى لو خدعته صفحة أو تعليق.', 'يكتب بحرية ويسأل قبل النشر.'],
    fa: [
        'حتی اگر صفحه یا نظری آن را گمراه کند، می‌تواند بدون پرسیدن پست بگذارد و پاسخ دهد.',
        'آزادانه می‌نویسد و پیش از انتشار می‌پرسد.',
    ],
    ur: [
        'کوئی صفحہ یا تبصرہ اسے گمراہ کر دے تب بھی یہ پوچھے بغیر پوسٹ اور جواب دے سکتا ہے۔',
        'آزادی سے لکھتا ہے اور شائع کرنے سے پہلے پوچھتا ہے۔',
    ],
}
export function permissionHint(locale: string | null, level: 'alone' | 'essential') {
    return (hints[locale ?? 'en'] ?? hints.en!)[level === 'alone' ? 0 : 1]
}
