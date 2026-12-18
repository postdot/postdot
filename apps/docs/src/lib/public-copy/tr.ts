import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Ölçümler, yayın iş akışları ve Postdot’un arkasındaki tercihler.',
            },
            alternatives: {
                title: 'Alternatifler',
                description:
                    'Sosyal medya yayın araçlarını iş akışları, ekipler, entegrasyonlar ve sahiplik açısından karşılaştırın.',
                indexTitle: 'Sosyal medya yayın alternatifleri',
                indexDescription:
                    'Postdot’u Postiz, Mixpost ve PostFast ile projeler, paylaşılan kanallar, ekipler, diller, otomasyon, platformlar ve sahiplik açısından karşılaştırın.',
            },
            features: {
                title: 'Postdot ile yayınlama',
                description:
                    'Elle yönetilen kanallardan ajan iş akışlarına kadar yayıncılığınız için tek bir çalışma alanı.',
            },
        },
        rssFeed: 'RSS akışı',
        readArticle: 'Makaleyi oku',
        readMore: 'Devamını oku',
        home: 'Ana sayfa',
        breadcrumb: 'Sayfa yolu',
        byAuthor: name => `Yazan: ${name}`,
        reviewed: 'İncelenme tarihi: ',
        readAsMarkdown: 'Markdown olarak oku',
        onThisPage: 'Bu sayfada',
        onThisPageLabel: 'Bu sayfada',
        installPostdot: 'Postdot’u kur',
        comparisonTableLabel: 'Karşılaştırma tablosu',
        jumpsLabel: 'Karşılaştırma bölümleri',
        whichToolFits: 'Hangi araç size uygun?',
        atAGlance: 'Bir bakışta',
    },
    alternativesIndex: {
        intro: 'Postdot’u Postiz, Mixpost ve PostFast ile yaptığınız iş üzerinden karşılaştırın: yayınları planlamak, hedefleri paylaşmak, kişileri yönetmek ve araçlarınızı bağlamak.',
        vsTitle: name => `Postdot’a karşı ${name}`,
        compareCta: name => `Postdot ile ${name} karşılaştırın`,
        methodHeading: 'Aynı sorular, farklı kararlar',
        methodFirst:
            'Her karşılaştırma projeleri ve ekipleri, paylaşılan ve elle yönetilen kanalları, platform desteğini, dilleri, otomasyonu, sahipliği ve işletimi ele alır. Ardından analiz, bu farkların sizin işinizde neyi değiştirdiğine bakar.',
        methodSecond:
            'Postdot çalışma alanlarını, projeleri ve yeniden kullanılabilir kanalları tek bir yayın planında bir araya getirir. Ekip arkadaşları İngilizce, Fransızca, İspanyolca veya Almanca çalışabilir, ajanlarla ya da n8n ile taslak hazırlayabilir ve elle yapılan yayınları otomatik olanların yanında tamamlayabilir.',
        methodTryBefore: 'İş akışını denemek için ',
        methodGuideLink: 'ilk yayın kılavuzunu',
        methodTryMiddle: ' okuyun ya da ',
        methodFeaturesLink: 'Postdot ile yayınlamayı keşfedin',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Hangi araç iş akışınıza uygun?',
        choosePostdot: 'Postdot’u şunlar için seçin',
        chooseFor: name => `${name} ürününü şunlar için seçin`,
        tryHeading: 'Postdot’u kendi makinenizde deneyin',
        tryBody:
            'Gönderileriniz ve medyanız tek bir birimde duran tek bir Docker konteyneri. Birkaç komutla kurun, elle yönetilen bir kanal ekleyin ve herhangi bir hesap bağlamadan sıradaki gönderinizi planlayın.',
        tryInstall: 'Postdot’u kur',
        tryNetworks: 'Desteklenen ağlar',
        tryAlt: 'Postdot Studio: dört kanal için hazırlanmış tek gönderi ve her kanal için bir önizleme',
        compareHeading: 'İş akışlarını karşılaştırın',
        caption: 'Belgelenmiş yetenekler ve sürümler. Her hücre kaynağına bağlanır.',
        scrollHint: 'Sürümleri karşılaştırmak için tabloyu yatay olarak kaydırın.',
        capability: 'Yetenek',
        source: 'Kaynak',
        sourceAria: (column, dimension) => `Kaynak: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot ve ${name}: sürümlere göre yetenekler`,
        matrixAria: name => `${name} yetenek karşılaştırması`,
        readingNote:
            'Dar bir ekranda sütunları karşılaştırmak için tabloyu kaydırın. “Doğrulanmadı” etiketi, incelenen dokümantasyondan doğrulayamadığımız bir yeteneği belirtir.',
    },
    legalPage: {
        lastUpdated: 'Son güncelleme',
    },
    legal: {
        title: 'Yasal bildirim',
        description: 'Postdot web sitesi için yayıncı ve barındırma bilgileri.',
        updated: '23 Ekim 2026',
        publisherHeading: 'Yayıncı',
        publisherBefore: 'postdot.app web sitesini ',
        publisherAfter: ' yayınlar; yayın yönetmeni de aynı kişidir. İletişim: ',
        hostingHeading: 'Barındırma',
        softwareHeading: 'Yazılım ve içerik',
        softwareBefore:
            'Postdot, AGPL-3.0-only lisansıyla açık kaynaktır; kaynak kodu şu adreste bulunur: ',
        softwareAfter:
            '. Üçüncü taraf lisansları ve bildirimleri depoda tutulur. Bu web sitesinin adı, logosu ve metinleri, aksi belirtilmedikçe bu lisans kapsamında değildir.',
        personalHeading: 'Kişisel veriler',
        personalBefore: 'Web sitesinin neleri topladığını ve bunları nasıl denetleyeceğinizi ',
        personalLink: 'gizlilik politikasında',
        personalAfter: ' okuyun.',
    },
    privacy: {
        title: 'Gizlilik politikası',
        description:
            'Postdot web sitesinin neleri topladığı, neden topladığı ve nasıl denetleyeceğiniz.',
        updated: '23 Ekim 2026',
        introFirst:
            'Bu politika, postdot.app adresindeki Postdot web sitesini ve dokümantasyonunu kapsar. Kendi sunucunuzda çalışan bir kurulum, tarayıcı hata raporlarını yalnızca yöneticisi bu raporları etkinleştirip bir izleyici seçtiğinde gönderir.',
        introBefore: 'Yazılım için ',
        introLinkFirst: 'Uygulama verileri ve gizlilik',
        introMiddle: ' ve ',
        introLinkSecond: 'Uygulama verilerini silme',
        introAfter:
            ' sayfalarını okuyun. Kurulumunuzu işleten kişi kendi politikasını sunar ve veri taleplerini kendisi yürütür.',
        responsibleHeading: 'Sorumlu kim',
        responsibleAfter: ' siteyi yayınlar ve burada açıklanan verilerden sorumludur. İletişim: ',
        audienceHeading: 'Kitle ölçümü',
        audienceBefore: 'Site, ziyaretleri ',
        audienceAfter:
            ' ile ölçer. Bu ölçüm çerez yerleştirmez, sizi siteler arasında izlemez ve size işaret eden bir tanımlayıcı saklamaz. Tarayıcınızın “Do Not Track” ayarına uyar. Yalnızca hangi sayfaların okunduğunu bilmek için kullanılır.',
        errorHeading: 'Tarayıcı hata raporları',
        errorBefore:
            'Site, yayıncının işlettiği bir izleyiciye sınırlı tarayıcı hata raporları gönderir. “Do Not Track” ayarına uyar. ',
        errorLink: 'Bir hata raporunun neler içerdiğine',
        errorAfter: ' bakın.',
        replayHeading: 'Oturum kaydı ve ısı haritaları (yalnızca izin verirseniz)',
        replayFirst:
            'Tümünü kabul ederseniz veya çerez ayarlarında Analytics seçeneğini açarsanız, oturumların yaklaşık yüzde 15’i aynı kurulumla kaydedilebilir: sayfa görüntülemeleri, tıklamalar, kaydırma ve fare hareketleri. Yazdığınız metin tarayıcınızdan çıkmadan önce maskelenir. Kayıtlar, kafa karıştıran sayfaları bulmak için kullanılır ve paylaşılmaz. Reddederseniz veya yanıt vermezseniz bunların hiçbiri çalışmaz.',
        replayBefore: 'Seçiminiz ',
        replayAfter:
            ' adlı bir çerezde 12 ay boyunca saklanır. Seçiminizi istediğiniz zaman değiştirebilirsiniz:',
        feedbackHeading: 'Sayfalara geri bildirim',
        feedbackBody:
            'Bir dokümantasyon sayfasının sonunda geri bildirim gönderdiğinizde, mesajınız ve değerlendirmeniz bir GitHub App tarafından Postdot deposunun bir GitHub tartışmasında yorum olarak herkese açık biçimde yayınlanır. Kişisel bilgi eklemeyin. GitHub bunları kendi gizlilik bildirimi uyarınca işler. Tarayıcınızın yerel depolamasındaki bir not, bir sayfayı zaten değerlendirdiğinizi hatırlar.',
        hostingHeading: 'Barındırma',
        hostingBefore: 'Site şu sağlayıcı tarafından sunulur: ',
        hostingAfter:
            '. Her barındırıcı gibi, sayfaları iletmek ve hizmeti korumak için teknik istek verilerini (IP adresiniz gibi) işler.',
        rightsHeading: 'Haklarınız',
        rightsBody:
            'Yukarıdaki iletişim kanalı üzerinden sizinle ilgili verilere erişim, bunların düzeltilmesi veya silinmesi talebinde bulunabilir ve işlenmesine itiraz edebilirsiniz. Avrupa Birliği’ndeyseniz veri koruma kurumunuza da şikâyette bulunabilirsiniz (Fransa’da CNIL).',
    },
    consent: {
        intro: {
            title: 'Bu siteyi iyileştirmeye yardımcı olur musunuz?',
            body: 'Ziyaret sayımları anonimdir ve her zaman açıktır. İzninizle, yazdığınız her şeyi gizleyerek ziyaret örneklerini de inceliyoruz.',
            privacyLink: 'Gizlilik',
            allow: 'İzin ver',
            decline: 'Reddet',
            choose: 'Seç',
        },
        settings: {
            title: 'Gizliliğiniz',
            body: 'Bu sitede neyin çalışabileceğini seçin. İstediğiniz zaman değiştirebilirsiniz.',
            privacyLink: 'Gizlilik politikası',
            save: 'Seçimleri kaydet',
        },
        categories: {
            essential: {
                label: 'Gerekli',
                description: 'Siteyi çalışır tutar ve seçimlerinizi hatırlar.',
                details:
                    'Bu seçimi postdot-consent adlı bir çerezde 12 ay boyunca saklar ve temanız ile sayfa derecelendirmelerinizi tarayıcınızda tutar. Hiçbir şey cihazınızdan çıkmaz.',
            },
            analytics: {
                label: 'Analitik',
                description:
                    'Okuyucuların site içinde nasıl hareket ettiğini görmemize yardımcı olur, böylece iyileştirebiliriz.',
                details:
                    'Kendi analitik sunucumuzda ziyaret örneklerini analiz eder, yazılan tüm metni gizler. Anonim ziyaret sayımları izin veya çerez gerektirmez; her iki durumda da açık kalır.',
            },
        },
    },
}

export default copy
