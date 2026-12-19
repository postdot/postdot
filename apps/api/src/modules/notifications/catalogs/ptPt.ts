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
