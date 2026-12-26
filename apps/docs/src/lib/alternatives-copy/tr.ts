import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planlama ve işbirliği', 'Bağlantılar ve otomasyon', 'Sahiplik ve işletim'],
    dimensions: {
        organization: 'Projeler ve çalışma alanları',
        sharing: 'Hedef paylaşımı',
        manual: 'Elle yönetilen hedefler',
        people: 'Kullanıcılar ve izinler',
        review: 'Gözden geçirme ve onay',
        editor: 'Görsel düzenleyici',
        apps: 'Telefon uygulaması',
        networks: 'Ağlar ve biçimler',
        languages: 'Arayüz dilleri',
        agents: 'Ajanlar ve API',
        n8n: 'n8n entegrasyonu',
        insights: 'Analitik ve etkileşim',
        model: 'Yazılım ve ticari model',
        hosting: 'Dağıtım',
    },
    postdotTexts: {
        organization: 'Projeleri, grupları ve proje kapsamlı erişimi içeren çalışma alanları.',
        sharing:
            'Birden çok projede yeniden kullanılan tek kanal ve bağlantı; paylaşılan yayın sıklığı ve dolu zamanlarla.',
        manual: 'Kendiniz yayınladığınız gönderileri hazırlayın, zamanlayın ve kaydedin.',
        people: 'Çalışma alanında sahip, yönetici veya üye; projede sahip, editör veya görüntüleyici; gruplar ve davetler.',
        review: 'Yetkili bir üye karar verene kadar yayını bekleten onay ve hesabı olmayan müşteriler için süreli inceleme bağlantıları.',
        editor: 'Katmanlar, kayıtlı tasarımlar, şablonlar ve çizim araçları içeren düzenleyici; ajanlar da API, CLI ve MCP üzerinden kullanabilir.',
        apps: 'Kendi kurulumunuza bağlanan Android uygulaması, her sürümle APK olarak gelir; henüz uygulama mağazalarında değil.',
        networks:
            'Bluesky, Mastodon ve X’ten bloglara, forumlara, akışlara ve sohbete kadar 26 yerleşik ağ, ayrıca elle yönetilen ve özel HTTP hedefleri; biçimler sağlayıcıya göre değişir.',
        languages: 'Studio’da 21 arayüz dili; Arapça, Farsça ve Urduca sağdan sola düzenlerle.',
        agents: 'CLI, HTTP API, MCP ve ajan becerileri, ayrıca bağladığınız modeli kullanan Studio içi asistan.',
        n8n: 'Kendi sunucunuzdaki n8n için topluluk düğümü: projeleri ve kanalları listeler, metin taslakları oluşturur, yayınları okur.',
        insights:
            'Her yayın için gönderim geçmişi, saklanan etkileşimler ve platform paylaştığında yorum gelen kutusu; örneğin Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram ve DEV.to.',
        model: 'AGPL-3.0-only uygulama; ücretli özellik sürümü veya kullanıcı başına lisans yok.',
        hosting:
            'Tek uygulama hizmeti. SQLite veya PostgreSQL; medya için bağımsız olarak seçilen yerel depolama ya da S3 uyumlu depolama. SQLite ile yedekler Studio’dan alınır ve geri yüklenir.',
    },
    alternatives: {
        postiz: {
            angle: 'Aynı hedefler etrafında ayrı projeler planlayın',
            summary:
                'İki açık kaynak zamanlayıcıyı proje erişimi, kanal yeniden kullanımı, elle yayınlama, raporlama ve otomasyon açısından karşılaştırın.',
            postdotFit: [
                'Bir hedefi bağlantısını çoğaltmadan birkaç projede yeniden kullanın.',
                'Elle yapılan gönderileri otomatik yayınların yanında planlayın.',
                'Biri onaylayana kadar bir yayını bekletin ve her şeyi tek konteynerde çalıştırın.',
            ],
            otherFit: [
                'Postdot’un ulaşmadığı Google Business Profile, Twitch, Tumblr ve VK gibi hedeflere yayınlayın.',
                'Daha fazla ağda hesap düzeyi analitikleri takip edin.',
                'Bir kurulumu işletmek yerine yönetilen bir Cloud hizmetini seçin.',
            ],
            values: {
                organization: ['Kanalları müşteri gruplarına göre düzenleyen organizasyonlar.'],
                sharing: ['Her kanal en fazla bir müşteri grubuna aittir.'],
                manual: ['Doğrulanmadı.'],
                people: [
                    'User, Admin ve Super Admin rolleri. Kendi sunucunuzdaki kurulumlar ekip üyelerini içerir.',
                ],
                review: [
                    'Yorumlarla herkese açık önizleme bağlantıları. Zamanlama ayrı bir işlem olarak kalır; onay, engelleyici bir durum değildir.',
                ],
                editor: [
                    'Yerleşik tasarım düzenleyici; kendi sunucunuzdaki kurulumlar için kendi Polotno anahtarınız gerekir.',
                ],
                apps: ['Doğrulanmadı.'],
                networks: [
                    'Google Business Profile, Twitch, Kick, Tumblr ve VK dahil 30’dan fazla hedefi belgeliyor.',
                ],
                languages: [
                    'İngilizce, Fransızca, İspanyolca, Almanca ve etkin yerel ayar yapılandırmasındaki ek diller.',
                ],
                agents: ['CLI, REST API ve MCP; ajan kurulum kılavuzlarıyla.'],
                n8n: ['n8n iş akışlarından gönderi zamanlamak için topluluk düğümü.'],
                insights: [
                    'Desteklenen ağlar ve hesap türleri için hesap düzeyinde ve gönderi başına analitikler.',
                ],
                model: ['AGPL kendi sunucunuzda çalışan uygulama ve ücretli Cloud planları.'],
                hosting: [
                    'Kendi sunucunuzda barındırma için PostgreSQL, Redis ve Temporal gerekir; en az 2 GB bellek, 8 GB önerilir; Cloud da mevcut.',
                ],
            },
        },
        mixpost: {
            angle: 'Ücretsiz uygulamadaki çalışma alanları, diller ve entegrasyonlar',
            summary:
                'Hangi yeteneklerin Mixpost Lite’ta olduğunu, hangilerinin Pro gerektirdiğini ve Postdot’un ekipleri, sağlayıcıları ve entegrasyonları nasıl ele aldığını görün.',
            postdotFit: [
                'Belgelenmiş 26 sağlayıcı bağlantısının tümünü aynı ücretsiz uygulamada kullanın.',
                'Projeleri, paylaşılan hedefleri ve elle yönetilen kanalları bir arada tutun.',
                'Özellik sürümü satın almadan 21 dilde Studio’yu ve CLI, API ve MCP erişimini kullanın.',
            ],
            otherFit: [
                'Pro’nun çok adımlı onay zincirlerini ve gelişmiş raporlamasını kullanın.',
                'Postdot’un ulaşmadığı Google Business Profile’a yayınlayın.',
                'Ticari desteğini, Cloud hizmetini veya Enterprise SaaS özelliklerini seçin.',
            ],
            values: {
                organization: [
                    'Temel zamanlama ve medya yönetimi özellikleri.',
                    'Müşteriler ve markalar için çok kiracılı çalışma alanları.',
                ],
                sharing: [
                    'Doğrulanmadı.',
                    'Yalıtılmış çalışma alanları; projeler arası kanal yeniden kullanımı doğrulanmadı.',
                ],
                manual: ['Doğrulanmadı.', 'Doğrulanmadı.'],
                people: [
                    'Fiyatlandırma sayfası ekip işbirliğini Pro içinde konumlandırıyor.',
                    'Çalışma alanı kullanıcıları, rolleri ve onay izinleri.',
                ],
                review: [
                    'Onay akışı Pro içinde listeleniyor.',
                    'İnceleme yorumları ve etkinlik geçmişiyle onay iş akışları.',
                ],
                editor: ['Doğrulanmadı.', 'Doğrulanmadı.'],
                apps: ['Doğrulanmadı.', 'Doğrulanmadı.'],
                networks: [
                    'Facebook Sayfaları, X, Mastodon, Bluesky ve Pixelfed.',
                    'Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest ve Google Business Profile eklenerek on iki ağ.',
                ],
                languages: [
                    'Çok dilli arayüz Pro içinde listeleniyor.',
                    'İngilizce, Fransızca, İspanyolca ve Almanca dahil birden çok arayüz dili; kullanıcı başına tercih.',
                ],
                agents: [
                    'Ajan kılavuzu, Lite sürümünde ajan erişimini açıkça hariç tutuyor.',
                    'Kendi sunucunuzdaki Pro sürümüne MCP, CLI ve REST API dahildir.',
                ],
                n8n: ['Doğrulanmadı.', 'API dokümantasyonu bir n8n topluluk düğümü içeriyor.'],
                insights: ['Temel analitikler.', 'Gelişmiş analitikler ve etkileşim gelen kutusu.'],
                model: [
                    'Herkese açık ücretsiz depo, sürüm 3’ten beri AGPL-3.0 altında.',
                    'Tek seferlik $299 ticari lisans; bir yıl güncelleme ve satın alınan sürümü kalıcı kullanma.',
                ],
                hosting: [
                    'Kendi sunucunuzda: Docker, PHP kurulumu veya mevcut Laravel uygulaması.',
                    'Kendi sunucunuzda çalışan ticari uygulama; ayrı bir Cloud teklifi de mevcut.',
                ],
            },
        },
        postfast: {
            angle: 'Kendi yayın çalışma alanınız mı, yönetilen bir hizmet mi',
            summary:
                'Proje düzenini, ekip onaylarını, ajan erişimini, n8n’i ve hesap sınırlarını postfa.st adresindeki barındırılan ürünle karşılaştırın.',
            postdotFit: [
                'Uygulamayı siz işletin; verilerini ve medyasını nasıl saklayacağınızı seçin.',
                'Kanalları projeler arasında yeniden kullanın ve elle yönetilen hedefleri plana dahil edin.',
                'Sayılarını sınırlayan bir plan olmadan hesaplar, kişiler ve projeler ekleyin.',
            ],
            otherFit: [
                'Yönetilen bir hizmetle ve önceden yapılandırılmış platform bağlantılarıyla başlayın.',
                'Ayarlanabilir ekip izinleriyle, yayınlamadan önce Approved durumunu zorunlu tutun.',
                'Gönderi, medya ve analitik işlemleri olan doğrulanmış bir n8n düğümü kullanın.',
            ],
            values: {
                organization: [
                    'Hesaplar, takvimler, içerik ve üyeler için yalıtılmış çalışma alanları.',
                ],
                sharing: ['Her çalışma alanının kendi hesapları ve içeriği vardır.'],
                manual: ['Doğrulanmadı.'],
                people: [
                    'Kullanıcı başına izinlerle Admin, Editor ve Client rolleri; davet edilen inceleyiciler çalışma alanı sınırlarına sayılır.',
                ],
                review: [
                    'Yalnızca Approved durumundaki gönderiler yayınlanır. Bu kural, kişilerin veya entegrasyonların oluşturduğu gönderiler için de geçerlidir.',
                ],
                editor: ['Canva tasarımlarını içe aktarır; yerleşik bir düzenleyici doğrulanmadı.'],
                apps: ['iOS ve Android için yerel uygulamalar.'],
                networks: [
                    'YouTube, TikTok, Pinterest, Threads ve Google Business Profile dahil 11 ağ sunuyor.',
                ],
                languages: ['Doğrulanmadı.'],
                agents: ['REST API, MCP ve barındırılan yapay zekâ istemcisi bağlayıcıları.'],
                n8n: [
                    'n8n Cloud ve kendi sunucunuzdaki n8n için doğrulanmış düğüm; gönderiler, analitikler ve yükleme URL’leri dahil.',
                ],
                insights: ['Analitikler ve Social Inbox; kapsam plana ve platforma bağlıdır.'],
                model: [
                    'Hesap, çalışma alanı, kullanıcı ve kuyruk kotaları olan barındırılan abonelik planları.',
                ],
                hosting: [
                    'Yönetilen PostFast hizmeti; işletmeci yayın uygulamasını kendisi dağıtmaz.',
                ],
            },
        },
    },
}

export default texts
