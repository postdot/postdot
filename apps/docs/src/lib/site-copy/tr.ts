import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: kendi sunucunuzda çalışan sosyal medya zamanlayıcısı',
        description:
            'Tek bir açık kaynak uygulamada, kendi sunucunuzda, kanal başına gönderi yazın, uyarlayın ve zamanlayın. Bir Docker imajı, SQLite veya PostgreSQL ve ajanlar için CLI, API ve MCP.',
    },
    header: {
        skipToContent: 'İçeriğe geç',
        primaryNavigation: 'Ana gezinme',
        home: 'Postdot ana sayfa',
        menu: 'Menü',
        install: 'Kurulum',
        product: 'Ürün',
        alternatives: 'Alternatifler',
        blog: 'Blog',
        documentation: 'Dokümantasyon',
    },
    languageMenu: {
        label: 'Dil seçin',
    },
    footer: {
        home: 'Postdot ana sayfa',
        documentationLinks: 'Dokümantasyon bağlantıları',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio turu',
            forAgents: 'Ajanlar için',
            questions: 'Sorular',
            publishingWorkflows: 'Yayın iş akışları',
            alternatives: 'Alternatifler',
            blog: 'Blog',
        },
        guides: {
            heading: 'Kılavuzlar',
            installation: 'Kurulum',
            apiAndCli: 'API ve CLI',
            operations: 'İşletim',
            stability: 'Kararlılık',
            help: 'Yardım al',
        },
        otherProjects: {
            heading: 'Diğer projeler',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Postdot’u bulun',
        },
        onNetwork: label => `${label} üzerinde Postdot`,
        bottom: {
            openSource: 'Açık kaynak',
            legalNotice: 'Yasal bildirim',
            privacy: 'Gizlilik',
            cookieSettings: 'Çerez ayarları',
        },
    },
    hero: {
        titleFirst: 'Sosyal yayıncılık.',
        titleSecond: 'Sizin ve ajanlarınız için.',
        intro: 'Sıradaki gönderinizi yazın ya da bir ajanın onu hazırlamasına izin verin. İçeriği gözden geçirin, her hedefi uyarlayın ve yayına gireni yönetin.',
        primaryCta: 'Postdot’u kendi sunucunuzda çalıştırın',
        secondaryCta: 'Dokümantasyonu keşfedin',
        releaseSuffix: 'Linux AMD64 ve ARM64 için bir Docker imajı.',
        releasePillAria: (version, released) =>
            `Postdot ${version} sürüm notları${released ? `, ${released} tarihinde yayınlandı` : ''}`,
        channelsAria: 'Desteklenen kanallar',
        channelsMore: '+20 tane daha',
        newIn: version => `v${version} yenilikleri`,
    },
    steps: {
        heading: 'Postdot ile başlayın.',
        items: [
            {
                title: 'Kurun',
                summary:
                    'Tek bir Docker imajı. Gönderileriniz ve medyanız yedeklediğiniz bir birimde kalır.',
            },
            {
                title: 'Kanalları bağlayın',
                summary: 'Yirmi altı yerleşik ağ, artı manuel ve özel HTTP kanalları.',
            },
            {
                title: 'Yazın ve zamanlayın',
                summary:
                    'Her kanal için metni, medyayı ve saati uyarlayın, sonra takvimi ve kuyruğu izleyin.',
            },
            {
                title: 'Ajanların taslak hazırlamasına izin verin',
                summary:
                    'Ajanınıza incelemeniz için taslaklar hazırlaması üzere kapsamlı bir anahtar verin.',
            },
        ],
    },
    agent: {
        heading: 'Ajanınızı getirin.',
        description: 'Ajanınızı bağlayın ve taslak hazırlayabileceği projeleri seçin.',
        linkLabel: 'Ajanınızı bağlayın',
        logosAria: 'Bağlayabileceğiniz ajanlar',
        more: 've diğerleri',
        ask: 'Cuma gönderisini gelgit yazımızdan hazırla.',
        answer: 'Hazır. Taslak incelemenizi bekliyor.',
    },
    product: {
        ariaLabel: 'Postdot Studio’nun üç görünümünü keşfedin',
        exampleSuffix: ', örnek bir proje kullanılarak',
        darkExampleSuffix: ', koyu temada, örnek bir proje kullanılarak',
        tabs: {
            label: 'Studio görünümleri',
            compose: 'Oluştur',
            queue: 'Kuyruk',
            calendar: 'Takvim',
        },
        views: {
            compose: {
                label: 'Sıradaki yayınınızı hazırlayın.',
                description: 'Tek bir gönderi hazırlayın. Her hedefi uyarlayın.',
                alt: 'Postdot Studio’da hedef önizlemeleriyle bir gönderi hazırlanıyor',
            },
            queue: {
                label: 'Neyin yayına gireceğini bilin.',
                description: 'Hazır olanı, zamanlanmış olanı ve ilgi bekleyeni izleyin.',
                alt: 'Hedef durumlarını ve zamanlanmış saatleri gösteren Postdot yayın kuyruğu',
            },
            calendar: {
                label: 'Sıradakine yer açın.',
                description: 'Yayınlarınızı önümüzdeki hafta boyunca görün.',
                alt: 'Yayın programını gösteren Postdot yayın takvimi',
            },
        },
    },
    usage: {
        heading: 'Araçlarınızı bağlayın.',
        intro: 'Studio ile aynı yayınlar üzerinde çalışmak için CLI, API, MCP veya n8n kullanın.',
        available: 'Kullanılabilir',
        future: 'Yakında',
        studio: {
            description: 'Tarayıcınızda yazın, gözden geçirin ve zamanlayın.',
            indexLabel: 'Uygulamalı çalışmayı sevenler için.',
            alt: 'Postdot Studio: X önizlemesiyle bir gönderi hazırlanıyor',
        },
        mcp: {
            description: 'Ajanınızı kurulumunuza bağlayın.',
            prompt: 'Gelecek haftanın gönderilerini hazırla.',
        },
        n8n: {
            description: 'İş akışlarınızdan taslaklar oluşturun.',
            medium: 'İş akışı entegrasyonu',
        },
        cli: {
            description: 'Yayınları betiklerden ve ajanlardan yönetin.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Terminal animasyonunu yeniden oynat',
            terminalAria: 'CLI yardımından bir bölüm gösteren örnek terminal',
            readyAria: 'CLI yardımından bir bölüm gösteren örnek terminal',
            inputLabel: 'CLI yardımından bir bölüm gösteren örnek terminal',
        },
        skills: {
            title: 'Ajan becerileri',
            description: 'Kurulum ve yayınlama talimatlarını yükleyin.',
            review: 'Gözden geçir',
            schedule: 'Zamanla',
            publishFirst: 'Postdot ile',
            publishSecond: 'yayınla.',
        },
        mobile: {
            title: 'Mobil',
            description: 'Çalışma alanınızı yanınızda taşıyın.',
        },
        note: {
            mobilePlanned: 'Mobil istemci planlanıyor.',
        },
    },
    capabilities: {
        heading: 'Her projeye yer var.',
        intro: 'İçeriğiniz, medyanız ve birlikte çalıştığınız kişiler; her biri için ayrı bir yer.',
        projects: {
            titleFirst: 'Ayrı projeler.',
            titleSecond: 'İnsanları bir araya getirin.',
            text: 'Bir çalışma alanı kişilerinizi ve projelerinizi bir araya getirir. Her proje kendi gönderilerini, kanallarını ve medyasını saklar; erişimi siz denetlersiniz.',
        },
        media: {
            titleFirst: 'Medyanız.',
            titleSecond: 'Sıradaki gönderiye hazır.',
            text: 'Görselleri ve videoları kitaplığınızda tutun. Yerel depolamayı kullanın veya S3 uyumlu paketinizi bağlayın.',
        },
        channels: {
            titleFirst: 'Yerleşik kanallar.',
            titleSecond: 'Özel seçenekler de var.',
            caption: 'Bağlı, elle veya özel.',
        },
        expression: {
            title: 'Kendinize göre yapın.',
            yourWords: 'Sizin sözleriniz,',
            yourWay: 'sizin yolunuz.',
            caption: 'Metin, emoji ve medya. Araçlar ağa göre uyarlanır.',
        },
        languages: {
            ariaLabel: '21 dilde kullanılabilir. Arapça, Farsça ve Urduca sağdan sola yazılır',
            caption: '21 dil. Arapça, Farsça ve Urduca sağdan sola yazılır.',
        },
    },
    faq: {
        heading: 'Sık sorulan sorular.',
        items: [
            {
                question: 'Hangi hedefleri bağlayabilirim?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr ve Micropub, ayrıca elle yönetilen ve özel HTTP hedefleri. Desteklenen içerik ve hesap gereksinimleri için bağlantı kılavuzlarına bakın.',
            },
            {
                question: 'Ağlar için geliştirici hesabı gerekiyor mu?',
                answer: 'Bazı platformlar kendi geliştirici uygulamanızı veya API kimlik bilgilerinizi ister. Erişim kuralları ve ücretleri kurulumunuz için geçerlidir. Bağlantı kılavuzları her ağın kurulumunu anlatır.',
            },
            {
                question: 'Her ağın içeriği farklı olabilir mi?',
                answer: 'Evet. Her kanala kendi metnini, medyasını ve zamanlamasını verin. Bir kanal sürümünü özgün gönderiden ve daha önce yayınladığınız sürümden bağımsız olarak uyarlayabilirsiniz.',
            },
            {
                question: 'Postdot’u ajan olmadan kullanabilir miyim?',
                answer: 'Evet. Gönderilerinizi Studio içinde yazın, gözden geçirin ve zamanlayın. Taslaklarda yardım isterseniz, bir yöneticiden Assistant özelliğini barındırılan veya yerel bir modelle etkinleştirmesini isteyin. Kendi ajanınızı MCP, CLI veya API üzerinden de bağlayabilirsiniz.',
            },
            {
                question: 'Bir ajanın oluşturduğu taslak otomatik olarak yayınlanır mı?',
                answer: 'Zamanlanmamış bir taslak, gözden geçirilmek üzere kuyruğunuzda kalır. Zamanlama ve gönderim ayrı işlemler ve ayrı izinler gerektirir. Yalnızca taslak oluşturabilen bir API anahtarı, ajanın içerik hazırlamasına izin verir ama yayınlamasına izin vermez.',
            },
            {
                question: 'Kişiler nasıl oturum açar?',
                answer: 'Bir parolayla, iki adımlı doğrulamayı açtılarsa bir doğrulayıcı uygulama koduyla veya bir geçiş anahtarıyla. Bir yönetici herkes için iki adımlı doğrulamayı zorunlu kılabilir ve Authentik veya Keycloak gibi kendi kimlik sağlayıcınızı dağıtımı düzenlemeden Studio üzerinden bağlayabilir. Yönetici tek oturum açma ile otomatik hesap oluşturmayı açmadığı sürece kişiler davetle katılır.',
            },
            {
                question: 'Veritabanını veya medya deposunu sonradan değiştirebilir miyim?',
                answer: 'Evet. İmaj, bir kurulumu SQLite ile PostgreSQL arasında ve medyayı yerel depolama ile S3 uyumlu depolama arasında taşımak için araçlar içerir. Sunucuları durdurun ve taşıma kılavuzunu izleyin; yalnızca bir ayarı değiştirmek mevcut verileri taşımaz.',
            },
            {
                question: 'Bir şey çalışmayı bırakırsa ne yapmalıyım?',
                answer: 'Postdot’u yönetiyorsanız, veritabanını, depolamayı, e-postayı, oturum açma sağlayıcısını ve platformları denetlemek ve son zamanlarda neyin başarısız olduğunu görmek için Studio içinde Tanılama bölümünü açın. Hata bildiriminize sır veya içerik içermeyen bir rapor ekleyebilirsiniz. İzleri ve günlükleri toplamak için bunları OpenTelemetry toplayıcınıza göndermeyi kabul edin.',
            },
            {
                question: 'Kurulumumu nasıl günceller ve yedeklerim?',
                answer: 'Güncellemeden önce sürüm notlarını okuyun. Veritabanınızı, medyanızı ve dağıtım sırlarınızı yedekleyin. Kurulum ve işletim kılavuzları her depolama düzeni için adımları anlatır.',
            },
        ],
    },
    closing: {
        heading: 'Kendi sunucunuzda Postdot çalıştırın.',
        text: 'SQLite veya PostgreSQL ile tek Docker imajı ve yedeklediğiniz bir birimde medya. CLI, API ve MCP ajanlarınız için hazır.',
        agentLabel: 'Ya da temsilcinize bırakın',
        copy: 'Kopyala',
        copied: 'Kopyalandı',
    },
}

export default copy
