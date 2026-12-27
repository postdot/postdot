import type { LocaleText } from '../messages'

export const catalogRu: LocaleText = {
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
    publication_late: {
        title: 'Пост не опубликован, слишком поздно',
        body: '{post} ({channel}): Его время прошло раньше, чем допускает проект. Опубликуйте сейчас, выберите новое время или отмените.',
        genericBody:
            'Его время прошло раньше, чем допускает проект. Опубликуйте сейчас, выберите новое время или отмените.',
    },
    manual_due: {
        title: 'Пора публиковать',
        body: '{post} в {channel} пора публиковать. Опубликуйте её вручную сейчас.',
        genericBody: 'Ручную публикацию пора сделать сейчас.',
    },
    client_review_decided: {
        approved: {
            title: 'Одобрено клиентом',
            body: 'Одобрение от {reviewer}: {post}.',
            genericBody: 'Клиент одобрил публикацию.',
        },
        changesRequested: {
            title: 'Запрошены правки',
            body: 'Правки от {reviewer}: {post}.',
            genericBody: 'Клиент запросил правки.',
        },
    },
    post_comment_mention: {
        title: 'Упоминание в комментарии',
        body: 'Вас упомянули в комментарии к {post} ({reviewer}).',
        genericBody: 'Вас упомянули в комментарии.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Канал требует внимания',
            body: 'Канал {channel} нужно подключить заново до следующей публикации.',
            genericBody: 'Канал нужно подключить заново до следующей публикации.',
        },
        failing: {
            title: 'Канал возвращает ошибки',
            body: 'Запросы к {channel} завершаются ошибкой.',
            genericBody: 'Запросы к каналу завершаются ошибкой.',
        },
    },
    post_assigned: {
        title: 'Вам назначили публикацию',
        body: '{post} назначили вам.',
        genericBody: 'Вам назначили публикацию.',
    },
    actionLabel: 'Открыть публикацию',
    test: {
        title: 'Тестовый алерт Postdot',
        body: 'Это тестовый алерт от Postdot.',
    },
}
