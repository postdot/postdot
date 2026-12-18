import type { LocaleText } from '../messages'

export const catalogId: LocaleText = {
    approval_waiting: {
        title: 'Persetujuan diminta',
        body: '{post} di {channel} menunggu persetujuanmu.',
        genericBody: 'Publikasi menunggu persetujuanmu.',
    },
    publication_failed: {
        title: 'Publikasi gagal',
        body: '{post} di {channel} tidak dapat diterbitkan.',
        genericBody: 'Publikasi tidak dapat diterbitkan.',
    },
    manual_due: {
        title: 'Publikasi manual jatuh tempo',
        body: '{post} di {channel} telah jatuh tempo. Terbitkan dengan tangan sekarang.',
        genericBody: 'Publikasi manual telah jatuh tempo. Terbitkan dengan tangan sekarang.',
    },
    client_review_decided: {
        approved: {
            title: 'Klien menyetujui',
            body: '{reviewer} menyetujui {post}.',
            genericBody: 'Klien menyetujui sebuah publikasi.',
        },
        changesRequested: {
            title: 'Perubahan diminta',
            body: '{reviewer} meminta perubahan pada {post}.',
            genericBody: 'Klien meminta perubahan pada sebuah publikasi.',
        },
    },
    post_comment_mention: {
        title: 'Disebutkan dalam komentar',
        body: '{reviewer} menyebut Anda dalam komentar di {post}.',
        genericBody: 'Seseorang menyebut Anda dalam komentar.',
    },
    post_assigned: {
        title: 'Post ditugaskan kepada Anda',
        body: '{post} ditugaskan kepada Anda.',
        genericBody: 'Sebuah post ditugaskan kepada Anda.',
    },
    actionLabel: 'Buka publikasi',
    test: {
        title: 'Peringatan uji Postdot',
        body: 'Ini peringatan uji dari Postdot.',
    },
}
