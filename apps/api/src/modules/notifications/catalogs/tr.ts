import type { LocaleText } from '../messages'

export const catalogTr: LocaleText = {
    approval_waiting: {
        title: 'Onay istendi',
        body: '{post}, {channel} üzerinde onayını bekliyor.',
        genericBody: 'Bir yayın onayını bekliyor.',
    },
    publication_failed: {
        title: 'Yayın başarısız',
        body: '{post}, {channel} üzerinde yayımlanamadı.',
        genericBody: 'Bir yayın yayımlanamadı.',
    },
    publication_late: {
        title: 'Gönderi yayınlanmadı, çok geç',
        body: '{post} ({channel}): Saati, bu projenin izin verdiğinden daha uzun süre önce geçmişti. Şimdi yayınlayın, yeni bir saat seçin veya iptal edin.',
        genericBody:
            'Saati, bu projenin izin verdiğinden daha uzun süre önce geçmişti. Şimdi yayınlayın, yeni bir saat seçin veya iptal edin.',
    },
    manual_due: {
        title: 'Yayın zamanı geldi',
        body: '{post}, {channel} üzerinde zamanı geldi. Şimdi elle yayımlayın.',
        genericBody: 'Manuel bir yayının zamanı geldi. Şimdi elle yayımlayın.',
    },
    client_review_decided: {
        approved: {
            title: 'Müşteri onayladı',
            body: '{reviewer}, {post} yayınını onayladı.',
            genericBody: 'Bir müşteri bir yayını onayladı.',
        },
        changesRequested: {
            title: 'Değişiklik istendi',
            body: '{reviewer}, {post} için değişiklik istedi.',
            genericBody: 'Bir müşteri bir yayın için değişiklik istedi.',
        },
    },
    post_comment_mention: {
        title: 'Bir yorumda bahsedildiniz',
        body: '{reviewer}, {post} hakkındaki bir yorumda sizden bahsetti.',
        genericBody: 'Bir yorumda sizden bahsedildi.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Kanal dikkat istiyor',
            body: '{channel} sonraki paylaşımdan önce yeniden bağlanmalı.',
            genericBody: 'Bir kanal sonraki paylaşımdan önce yeniden bağlanmalı.',
        },
        failing: {
            title: 'Kanal hata veriyor',
            body: '{channel} çağrıları başarısız oluyor.',
            genericBody: 'Bir kanal çağrıları başarısız oluyor.',
        },
    },
    post_assigned: {
        title: 'Size bir gönderi atandı',
        body: '{post} size atandı.',
        genericBody: 'Size bir gönderi atandı.',
    },
    actionLabel: 'Yayını aç',
    test: {
        title: 'Postdot test uyarısı',
        body: 'Bu, Postdot test uyarısıdır.',
    },
}
