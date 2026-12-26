import type { LocaleText } from '../messages'

export const catalogIt: LocaleText = {
    approval_waiting: {
        title: 'Approvazione richiesta',
        body: '{post} su {channel} attende la tua approvazione.',
        genericBody: 'Una pubblicazione attende la tua approvazione.',
    },
    publication_failed: {
        title: 'Pubblicazione non riuscita',
        body: '{post} su {channel} non è stata pubblicata.',
        genericBody: 'Una pubblicazione non è stata pubblicata.',
    },
    publication_late: {
        title: 'Post non pubblicato, troppo tardi',
        body: '{post} ({channel}): La sua ora era passata da più tempo di quanto il progetto consenta. Pubblicalo ora, scegli un altro orario o annullalo.',
        genericBody:
            'La sua ora era passata da più tempo di quanto il progetto consenta. Pubblicalo ora, scegli un altro orario o annullalo.',
    },
    manual_due: {
        title: 'Pubblicazione dovuta',
        body: '{post} su {channel} è dovuta. Pubblicala a mano ora.',
        genericBody: 'Una pubblicazione manuale è dovuta. Pubblicala a mano ora.',
    },
    client_review_decided: {
        approved: {
            title: 'Approvato dal cliente',
            body: '{reviewer} ha approvato {post}.',
            genericBody: 'Un cliente ha approvato una pubblicazione.',
        },
        changesRequested: {
            title: 'Modifiche richieste',
            body: '{reviewer} ha chiesto modifiche su {post}.',
            genericBody: 'Un cliente ha chiesto modifiche su una pubblicazione.',
        },
    },
    post_comment_mention: {
        title: 'Menzionato in un commento',
        body: '{reviewer} ti ha menzionato in un commento su {post}.',
        genericBody: 'Qualcuno ti ha menzionato in un commento.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Canale da riconnettere',
            body: '{channel} va riconnesso prima della prossima pubblicazione.',
            genericBody: 'Un canale va riconnesso prima della prossima pubblicazione.',
        },
        failing: {
            title: 'Canale in errore',
            body: 'Le chiamate a {channel} falliscono.',
            genericBody: 'Le chiamate a un canale falliscono.',
        },
    },
    post_assigned: {
        title: 'Post assegnato a te',
        body: '{post} ti è stato assegnato.',
        genericBody: 'Ti è stato assegnato un post.',
    },
    actionLabel: 'Apri la pubblicazione',
    test: {
        title: 'Avviso di test Postdot',
        body: 'Questo è un avviso di test di Postdot.',
    },
}
