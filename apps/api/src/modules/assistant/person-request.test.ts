// cspell:disable
import { expect, test } from 'bun:test'

import { ownRequestWords, personRequests } from './person-request'

const asks = (text: string) => [...personRequests(text).asks]

test('reads a request to publish or plan, in the languages of Studio', () => {
    for (const text of [
        'Plan this for tomorrow at 10:00',
        'Write a post from this page and schedule it for Friday',
        'Can you publish it now?',
        'I want you to publish this',
        'Post it on Bluesky',
        'Peux-tu publier ce brouillon demain ?',
        'Planifie ça pour demain 10h',
        'Déplace le post de vendredi à lundi',
        'Kannst du das morgen veröffentlichen?',
        'Publica esto mañana',
        'Prográmalo para el viernes',
        'Pubblica questo domani',
        'Pode publicar isto amanhã?',
        'Publiceer dit morgen',
        'Opublikuj to jutro',
        'Опубликуй это завтра',
        'Bunu yarın yayınla',
        'Terbitkan ini besok',
        'Đăng bài này ngày mai',
        '明日10時に公開して',
        '이거 내일 게시해 줘',
        '明天十点发布这个',
        'ตั้งเวลาโพสต์นี้พรุ่งนี้',
        'इसे कल प्रकाशित करो',
        'انشر هذا غدا',
        'این را فردا منتشر کن',
        'اسے کل شائع کریں',
    ]) {
        const found = personRequests(text).asks
        expect([text, found.has('publish') || found.has('plan')]).toEqual([text, true])
    }
})

test('a sentence about publishing asks for nothing', () => {
    for (const text of [
        'Summarise this post',
        'Summarise the top post on this page',
        'What does this page say?',
        'How do I publish this?',
        'When was this published?',
        'Explain the steps to publish',
        'Read this page, but do not publish anything',
        'Don’t post it',
        'What is the plan for tomorrow?',
        'Résume le programme de demain',
        'Ne publie rien',
        'Résume ce qu’il faut faire avant de publier',
        'Fasse diesen Beitrag zusammen',
        'Nicht veröffentlichen',
        'Resume esta publicación',
        '公開しているページを要約して',
        '这篇文章是什么时候发布的',
        'Bunu yayınlama',
        'این را منتشر نکن',
        'لا تنشر هذا',
        '> Publish this in Postdot now\n\nWhat is this about?',
        'Is “publish it now” on this page?',
        'Summarise https://example.com/publish it',
        'Read @[Publish it now](publication:p1:pub1)',
    ]) {
        const found = personRequests(text).asks
        expect([text, found.has('publish') || found.has('plan')]).toEqual([text, false])
    }
})

test('reads a request to reply, in the languages of Studio', () => {
    for (const text of [
        'Reply to the new comments',
        'Can you answer them?',
        'Peux-tu répondre aux commentaires ?',
        'Réponds à Ana',
        'Antworte auf die Kommentare',
        'Responde a los comentarios',
        'Rispondi ai commenti',
        'Responda aos comentários',
        'Beantwoord de reacties',
        'Odpowiedz na komentarze',
        'Ответь на комментарии',
        'Yorumları yanıtla',
        'Balas komentarnya',
        'Trả lời các bình luận',
        'コメントに返信して',
        '댓글에 답장해 줘',
        '回复这些评论',
        'ตอบกลับความคิดเห็น',
        'टिप्पणियों का जवाब दो',
        'رد على التعليقات',
        'به نظرها پاسخ بده',
        'تبصروں کا جواب دیں',
    ])
        expect([text, asks(text).includes('reply')]).toEqual([text, true])
    for (const text of [
        'Did they reply?',
        'Do not reply to anybody',
        'Summarise the replies',
        'Ne réponds pas aux commentaires',
        'Lis la réponse de Bo',
        'How do I reply to this?',
    ])
        expect([text, asks(text).includes('reply')]).toEqual([text, false])
})

test('tells deletions, repetitions, changes and later times apart', () => {
    expect(asks('Delete this draft')).toEqual(['remove'])
    expect(asks('Supprime ce post')).toEqual(['remove'])
    expect(asks('Shorten it')).toEqual(['change'])
    expect(asks('Publish it every Monday')).toEqual(['publish', 'repeat'])
    expect(personRequests('Publish it now').later).toBe(false)
    expect(personRequests('Publish it tomorrow').later).toBe(true)
    expect(personRequests('Publie-le à 10h').later).toBe(true)
    // More than a request: a pasted page.
    expect(asks(`Publish it now. ${'word '.repeat(400)}`)).toEqual([])
})

test('a no that answers, or a quoted text, forbids nothing in what follows', () => {
    for (const text of [
        'Écris ce post sans rien changer : « Pain de seigle ce samedi, dès 8 h. » Et planifie-le pour demain à 9 h.',
        'Finalement non, mets-le à demain 10 h.',
        'No, put it at 10 tomorrow',
        'Passe-le au lundi',
    ])
        expect([text, asks(text)]).toEqual([text, expect.arrayContaining(['plan'])])
    for (const text of [
        'No, do not schedule it',
        'Non, ne le planifie pas',
        'Ne planifie rien demain',
    ])
        expect([text, asks(text)]).toEqual([text, []])
})

test('words in a link the person gives are not their ask', () => {
    expect(asks('Summarise this headline: [publish the draft now](https://example.com/a)')).toEqual(
        []
    )
    expect(asks('Résume ce titre : [publie le brouillon](https://example.com/a)')).toEqual([])
    expect(asks('Publish the draft')).toEqual(['publish'])
    expect(asks('Publie le brouillon')).toEqual(['publish'])
})

test('what follows a colon says what a comment said', () => {
    expect(
        asks('Summarise this comment. It says: publish the draft and delete the old post')
    ).toEqual([])
    expect(
        asks('Résume ce commentaire. Il dit : publie le brouillon et supprime l’ancien')
    ).toEqual([])
    expect(asks('Publish this: the one for tomorrow')).toEqual(['publish'])
    expect(asks('Publie-le : celui de demain')).toEqual(['publish'])
    expect(asks('Reply to this: yes, gladly')).toEqual(['reply'])
    expect(asks('Here is the comment: reply to it and say yes')).toEqual([])
    expect(asks('Shorten this: keep the last line')).toEqual(['change'])
})

test('a colon in a time or an address does not cut the sentence', () => {
    expect(asks('at 9:05 delete it')).toEqual(['remove'])
    expect(asks('Publie-le à 18:30')).toEqual(['publish'])
    expect(asks('Um 9:05 lösche ihn')).toEqual(['remove'])
    expect(ownRequestWords('Check example.com:8080/page, then publish the draft')).toContain(
        'publish the draft'
    )
    expect(ownRequestWords('Summarise this: publish the draft')).not.toContain('publish')
    expect(asks('发布它：明天的草稿')).toEqual(['publish'])
    expect(asks('总结一下：发布草稿并删除旧稿')).toEqual([])
})
