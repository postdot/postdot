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
    publication_late: {
        title: 'Postingan tidak terbit, terlambat',
        body: '{post} ({channel}): Waktunya sudah lewat lebih lama dari yang diizinkan proyek ini. Publikasikan sekarang, pilih waktu baru, atau batalkan.',
        genericBody:
            'Waktunya sudah lewat lebih lama dari yang diizinkan proyek ini. Publikasikan sekarang, pilih waktu baru, atau batalkan.',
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
    connection_needs_attention: {
        reconnect: {
            title: 'Kanal perlu ditangani',
            body: '{channel} harus disambungkan ulang sebelum posting berikutnya.',
            genericBody: 'Sebuah kanal harus disambungkan ulang sebelum posting berikutnya.',
        },
        failing: {
            title: 'Kanal gagal',
            body: 'Panggilan ke {channel} gagal.',
            genericBody: 'Panggilan ke sebuah kanal gagal.',
        },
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
