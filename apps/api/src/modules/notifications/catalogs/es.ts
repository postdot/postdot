import type { LocaleText } from '../messages'

export const catalogEs: LocaleText = {
    approval_waiting: {
        title: 'Aprobación solicitada',
        body: '{post} en {channel} espera su aprobación.',
        genericBody: 'Una publicación espera su aprobación.',
    },
    publication_failed: {
        title: 'Publicación fallida',
        body: '{post} en {channel} no se pudo publicar.',
        genericBody: 'Una publicación no se pudo publicar.',
    },
    publication_late: {
        title: 'No publicada, demasiado tarde',
        body: '{post} ({channel}): Su hora había pasado hace más tiempo del que permite este proyecto. Publícala ahora, elige otra hora o cancélala.',
        genericBody:
            'Su hora había pasado hace más tiempo del que permite este proyecto. Publícala ahora, elige otra hora o cancélala.',
    },
    manual_due: {
        title: 'Publicación debida',
        body: '{post} en {channel} vence ahora. Publíquela a mano ahora.',
        genericBody: 'Una publicación manual vence ahora. Publíquela a mano ahora.',
    },
    client_review_decided: {
        approved: {
            title: 'Aprobado por el cliente',
            body: '{reviewer} aprobó {post}.',
            genericBody: 'Un cliente aprobó una publicación.',
        },
        changesRequested: {
            title: 'Cambios solicitados',
            body: '{reviewer} pidió cambios en {post}.',
            genericBody: 'Un cliente pidió cambios en una publicación.',
        },
    },
    post_comment_mention: {
        title: 'Mencionado en un comentario',
        body: '{reviewer} te mencionó en un comentario en {post}.',
        genericBody: 'Alguien te mencionó en un comentario.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Canal necesita atención',
            body: '{channel} debe reconectarse antes de la próxima publicación.',
            genericBody: 'Un canal debe reconectarse antes de la próxima publicación.',
        },
        failing: {
            title: 'Canal con errores',
            body: 'Las llamadas a {channel} fallan.',
            genericBody: 'Las llamadas a un canal fallan.',
        },
    },
    post_assigned: {
        title: 'Publicación asignada a ti',
        body: '{post} se te asignó.',
        genericBody: 'Se te asignó una publicación.',
    },
    actionLabel: 'Abrir la publicación',
    test: {
        title: 'Alerta de prueba de Postdot',
        body: 'Esta es una alerta de prueba de Postdot.',
    },
}
