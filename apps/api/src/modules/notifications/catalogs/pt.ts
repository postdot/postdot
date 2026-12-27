import type { LocaleText } from '../messages'

export const catalogPt: LocaleText = {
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
    publication_late: {
        title: 'Post não publicado, tarde demais',
        body: '{post} ({channel}): O horário passou há mais tempo do que este projeto permite. Publique agora, escolha outro horário ou cancele.',
        genericBody:
            'O horário passou há mais tempo do que este projeto permite. Publique agora, escolha outro horário ou cancele.',
    },
    manual_due: {
        title: 'Publicação pronta',
        body: '{post} em {channel} está pronta. Publique-a à mão agora.',
        genericBody: 'Uma publicação manual está pronta. Publique-a à mão agora.',
    },
    client_review_decided: {
        approved: {
            title: 'Aprovado pelo cliente',
            body: '{reviewer} aprovou {post}.',
            genericBody: 'Um cliente aprovou uma publicação.',
        },
        changesRequested: {
            title: 'Alterações solicitadas',
            body: '{reviewer} pediu alterações em {post}.',
            genericBody: 'Um cliente pediu alterações em uma publicação.',
        },
    },
    post_comment_mention: {
        title: 'Mencionado num comentário',
        body: '{reviewer} mencionou você em um comentário em {post}.',
        genericBody: 'Alguém mencionou você em um comentário.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Canal precisa de atenção',
            body: '{channel} precisa ser reconectado antes da próxima publicação.',
            genericBody: 'Um canal precisa ser reconectado antes da próxima publicação.',
        },
        failing: {
            title: 'Canal com falhas',
            body: 'As chamadas para {channel} estão falhando.',
            genericBody: 'As chamadas para um canal estão falhando.',
        },
    },
    post_assigned: {
        title: 'Publicação atribuída a si',
        body: '{post} foi atribuída a si.',
        genericBody: 'Uma publicação foi atribuída a si.',
    },
    actionLabel: 'Abrir a publicação',
    test: {
        title: 'Alerta de teste do Postdot',
        body: 'Este é um alerta de teste do Postdot.',
    },
}
