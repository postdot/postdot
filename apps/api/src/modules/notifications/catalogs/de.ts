import type { LocaleText } from '../messages'

export const catalogDe: LocaleText = {
    approval_waiting: {
        title: 'Freigabe angefordert',
        body: '{post} bei {channel} wartet auf Ihre Freigabe.',
        genericBody: 'Eine Veröffentlichung wartet auf Ihre Freigabe.',
    },
    publication_failed: {
        title: 'Veröffentlichung fehlgeschlagen',
        body: '{post} bei {channel} konnte nicht veröffentlicht werden.',
        genericBody: 'Eine Veröffentlichung konnte nicht veröffentlicht werden.',
    },
    publication_late: {
        title: 'Beitrag nicht veröffentlicht, zu spät',
        body: '{post} ({channel}): Seine Zeit war länger vorbei, als dieses Projekt erlaubt. Veröffentlichen Sie ihn jetzt, wählen Sie eine neue Zeit oder brechen Sie ihn ab.',
        genericBody:
            'Seine Zeit war länger vorbei, als dieses Projekt erlaubt. Veröffentlichen Sie ihn jetzt, wählen Sie eine neue Zeit oder brechen Sie ihn ab.',
    },
    manual_due: {
        title: 'Veröffentlichung fällig',
        body: '{post} bei {channel} ist fällig. Veröffentlichen Sie sie jetzt von Hand.',
        genericBody:
            'Eine manuelle Veröffentlichung ist fällig. Veröffentlichen Sie sie jetzt von Hand.',
    },
    client_review_decided: {
        approved: {
            title: 'Freigabe durch den Kunden',
            body: '{reviewer} hat {post} freigegeben.',
            genericBody: 'Ein Kunde hat einen Beitrag freigegeben.',
        },
        changesRequested: {
            title: 'Änderungen angefordert',
            body: '{reviewer} bittet um Änderungen an {post}.',
            genericBody: 'Ein Kunde bittet um Änderungen an einem Beitrag.',
        },
    },
    post_comment_mention: {
        title: 'In einem Kommentar erwähnt',
        body: '{reviewer} hat Sie in einem Kommentar zu {post} erwähnt.',
        genericBody: 'Jemand hat Sie in einem Kommentar erwähnt.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Kanal braucht Aufmerksamkeit',
            body: '{channel} muss vor der nächsten Veröffentlichung neu verbunden werden.',
            genericBody: 'Ein Kanal muss vor der nächsten Veröffentlichung neu verbunden werden.',
        },
        failing: {
            title: 'Kanal meldet Fehler',
            body: 'Aufrufe an {channel} schlagen fehl.',
            genericBody: 'Aufrufe an einen Kanal schlagen fehl.',
        },
    },
    post_assigned: {
        title: 'Beitrag Ihnen zugewiesen',
        body: '{post} wurde Ihnen zugewiesen.',
        genericBody: 'Ein Beitrag wurde Ihnen zugewiesen.',
    },
    actionLabel: 'Veröffentlichung öffnen',
    test: {
        title: 'Postdot Testhinweis',
        body: 'Dies ist ein Testhinweis von Postdot.',
    },
}
