import type { LocaleText } from '../messages'

export const catalogPortugalPortuguese: LocaleText = {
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
        title: 'Não publicada, demasiado tarde',
        body: '{post} ({channel}): A hora passou há mais tempo do que este projeto permite. Publique agora, escolha outra hora ou cancele.',
        genericBody:
            'A hora passou há mais tempo do que este projeto permite. Publique agora, escolha outra hora ou cancele.',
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
            title: 'Alterações pedidas',
            body: '{reviewer} pediu alterações em {post}.',
            genericBody: 'Um cliente pediu alterações numa publicação.',
        },
    },
    post_comment_mention: {
        title: 'Mencionado num comentário',
        body: '{reviewer} mencionou-o num comentário em {post}.',
        genericBody: 'Alguém o mencionou num comentário.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Canal precisa de atenção',
            body: '{channel} precisa de ser reconectado antes da próxima publicação.',
            genericBody: 'Um canal precisa de ser reconectado antes da próxima publicação.',
        },
        failing: {
            title: 'Canal com falhas',
            body: 'As chamadas para {channel} estão a falhar.',
            genericBody: 'As chamadas para um canal estão a falhar.',
        },
    },
    post_assigned: {
        title: 'Publicação atribuída a si',
        body: '{post} foi-lhe atribuída.',
        genericBody: 'Uma publicação foi-lhe atribuída.',
    },
    actionLabel: 'Abrir a publicação',
    test: {
        title: 'Alerta de teste do Postdot',
        body: 'Este é um alerta de teste do Postdot.',
    },
}
