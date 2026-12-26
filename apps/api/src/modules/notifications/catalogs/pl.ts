import type { LocaleText } from '../messages'

export const catalogPl: LocaleText = {
    approval_waiting: {
        title: 'Poproszono o zatwierdzenie',
        body: '{post} w {channel} czeka na Twoje zatwierdzenie.',
        genericBody: 'Publikacja czeka na Twoje zatwierdzenie.',
    },
    publication_failed: {
        title: 'Publikacja nie powiodła się',
        body: '{post} w {channel} nie można było opublikować.',
        genericBody: 'Publikacji nie można było opublikować.',
    },
    publication_late: {
        title: 'Post nieopublikowany, za późno',
        body: '{post} ({channel}): Jego godzina minęła dawniej, niż pozwala ten projekt. Opublikuj go teraz, wybierz nową godzinę albo anuluj.',
        genericBody:
            'Jego godzina minęła dawniej, niż pozwala ten projekt. Opublikuj go teraz, wybierz nową godzinę albo anuluj.',
    },
    manual_due: {
        title: 'Publikacja do zrobienia',
        body: '{post} w {channel} jest już do zrobienia. Opublikuj ją teraz ręcznie.',
        genericBody: 'Publikacja ręczna jest już do zrobienia. Opublikuj ją teraz ręcznie.',
    },
    client_review_decided: {
        approved: {
            title: 'Zatwierdzone przez klienta',
            body: 'Zatwierdzenie przez {reviewer}: {post}.',
            genericBody: 'Klient zatwierdził publikację.',
        },
        changesRequested: {
            title: 'Prośba o zmiany',
            body: 'Prośba o zmiany od {reviewer}: {post}.',
            genericBody: 'Klient poprosił o zmiany w publikacji.',
        },
    },
    post_comment_mention: {
        title: 'Wzmianka w komentarzu',
        body: 'W komentarzu do {post} pojawiła się wzmianka od {reviewer}.',
        genericBody: 'Pojawiła się wzmianka o Tobie w komentarzu.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Kanał wymaga połączenia',
            body: 'Kanał {channel} trzeba połączyć ponownie przed następną publikacją.',
            genericBody: 'Kanał trzeba połączyć ponownie przed następną publikacją.',
        },
        failing: {
            title: 'Kanał zgłasza błędy',
            body: 'Wywołania do {channel} kończą się błędem.',
            genericBody: 'Wywołania do kanału kończą się błędem.',
        },
    },
    post_assigned: {
        title: 'Przypisano ci post',
        body: '{post} został ci przypisany.',
        genericBody: 'Przypisano ci post.',
    },
    actionLabel: 'Otwórz publikację',
    test: {
        title: 'Testowy alert Postdot',
        body: 'To jest testowy alert z Postdot.',
    },
}
