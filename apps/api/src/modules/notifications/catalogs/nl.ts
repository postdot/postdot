import type { LocaleText } from '../messages'

export const catalogNl: LocaleText = {
    approval_waiting: {
        title: 'Goedkeuring aangevraagd',
        body: '{post} bij {channel} wacht op je goedkeuring.',
        genericBody: 'Een publicatie wacht op je goedkeuring.',
    },
    publication_failed: {
        title: 'Publicatie mislukt',
        body: '{post} bij {channel} kon niet worden gepubliceerd.',
        genericBody: 'Een publicatie kon niet worden gepubliceerd.',
    },
    publication_late: {
        title: 'Bericht niet gepubliceerd, te laat',
        body: '{post} ({channel}): De tijd was langer voorbij dan dit project toestaat. Publiceer het nu, kies een nieuwe tijd of annuleer het.',
        genericBody:
            'De tijd was langer voorbij dan dit project toestaat. Publiceer het nu, kies een nieuwe tijd of annuleer het.',
    },
    manual_due: {
        title: 'Publicatie verschuldigd',
        body: '{post} bij {channel} is verschuldigd. Publiceer het nu met de hand.',
        genericBody: 'Een handmatige publicatie is verschuldigd. Publiceer het nu met de hand.',
    },
    client_review_decided: {
        approved: {
            title: 'Goedgekeurd door de klant',
            body: '{reviewer} heeft {post} goedgekeurd.',
            genericBody: 'Een klant heeft een publicatie goedgekeurd.',
        },
        changesRequested: {
            title: 'Wijzigingen gevraagd',
            body: '{reviewer} vraagt om wijzigingen in {post}.',
            genericBody: 'Een klant vraagt om wijzigingen in een publicatie.',
        },
    },
    post_comment_mention: {
        title: 'Vermeld in een reactie',
        body: '{reviewer} heeft je vermeld in een reactie op {post}.',
        genericBody: 'Iemand heeft je vermeld in een reactie.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Kanaal heeft aandacht nodig',
            body: '{channel} moet opnieuw worden verbonden voor de volgende publicatie.',
            genericBody: 'Een kanaal moet opnieuw worden verbonden voor de volgende publicatie.',
        },
        failing: {
            title: 'Kanaal met fouten',
            body: 'Oproepen naar {channel} mislukken.',
            genericBody: 'Oproepen naar een kanaal mislukken.',
        },
    },
    post_assigned: {
        title: 'Post aan jou toegewezen',
        body: '{post} is aan jou toegewezen.',
        genericBody: 'Een post is aan jou toegewezen.',
    },
    actionLabel: 'Publicatie openen',
    test: {
        title: 'Postdot testmelding',
        body: 'Dit is een testmelding van Postdot.',
    },
}
