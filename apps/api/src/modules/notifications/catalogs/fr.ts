import type { LocaleText } from '../messages'

export const catalogFr: LocaleText = {
    approval_waiting: {
        title: 'Approbation demandée',
        body: '{post} sur {channel} attend votre approbation.',
        genericBody: 'Une publication attend votre approbation.',
    },
    publication_failed: {
        title: 'Publication échouée',
        body: '{post} sur {channel} n’a pas pu être publiée.',
        genericBody: 'Une publication n’a pas pu être publiée.',
    },
    publication_late: {
        title: 'Post non publié, trop tard',
        body: '{post} ({channel}): Son heure était passée depuis plus longtemps que ce projet ne l’accepte. Publiez-le maintenant, choisissez une autre heure ou annulez-le.',
        genericBody:
            'Son heure était passée depuis plus longtemps que ce projet ne l’accepte. Publiez-le maintenant, choisissez une autre heure ou annulez-le.',
    },
    manual_due: {
        title: 'Publication due',
        body: '{post} sur {channel} est due. Publiez-la à la main maintenant.',
        genericBody: 'Une publication manuelle est due. Publiez-la à la main maintenant.',
    },
    client_review_decided: {
        approved: {
            title: 'Approuvé par le client',
            body: '{reviewer} a approuvé {post}.',
            genericBody: 'Un client a approuvé une publication.',
        },
        changesRequested: {
            title: 'Modifications demandées',
            body: '{reviewer} demande des modifications sur {post}.',
            genericBody: 'Un client demande des modifications sur une publication.',
        },
    },
    post_comment_mention: {
        title: 'Mentionné dans un commentaire',
        body: '{reviewer} vous a mentionné dans un commentaire sur {post}.',
        genericBody: 'Quelqu’un vous a mentionné dans un commentaire.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Canal à reconnecter',
            body: '{channel} doit être reconnecté avant la prochaine publication.',
            genericBody: 'Un canal doit être reconnecté avant la prochaine publication.',
        },
        failing: {
            title: 'Canal en échec',
            body: 'Les appels vers {channel} échouent.',
            genericBody: 'Les appels vers un canal échouent.',
        },
    },
    post_assigned: {
        title: 'Publication assignée',
        body: '{post} vous a été assignée.',
        genericBody: 'Une publication vous a été assignée.',
    },
    actionLabel: 'Ouvrir la publication',
    test: {
        title: 'Alerte test Postdot',
        body: 'Ceci est une alerte test de Postdot.',
    },
}
