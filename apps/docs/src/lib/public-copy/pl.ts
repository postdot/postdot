import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Pomiary, przepływy publikacji i decyzje stojące za Postdot.',
            },
            alternatives: {
                title: 'Alternatywy',
                description:
                    'Porównaj narzędzia do publikacji w mediach społecznościowych pod względem przepływów, zespołów, integracji i własności.',
                indexTitle: 'Alternatywy publikacji w mediach społecznościowych',
                indexDescription:
                    'Porównaj Postdot z Postiz, Mixpost i PostFast pod względem projektów, udostępnionych kanałów, zespołów, języków, automatyzacji, platform i własności.',
            },
            features: {
                title: 'Publikowanie z Postdot',
                description:
                    'Jedno miejsce pracy do publikacji, od kanałów ręcznych po przepływy agentów.',
            },
        },
        rssFeed: 'Kanał RSS',
        readArticle: 'Czytaj artykuł',
        readMore: 'Czytaj dalej',
        home: 'Strona główna',
        breadcrumb: 'Ścieżka',
        byAuthor: name => `Autor: ${name}`,
        reviewed: 'Zweryfikowano ',
        readAsMarkdown: 'Czytaj jako Markdown',
        onThisPage: 'Na tej stronie',
        onThisPageLabel: 'Na tej stronie',
        installPostdot: 'Zainstaluj Postdot',
        comparisonTableLabel: 'Tabela porównawcza',
        jumpsLabel: 'Sekcje porównania',
        whichToolFits: 'Które narzędzie pasuje?',
        atAGlance: 'W skrócie',
    },
    alternativesIndex: {
        intro: 'Porównaj Postdot z Postiz, Mixpost i PostFast pod względem pracy, którą wykonujesz: planowanie publikacji, udostępnianie miejsc docelowych, zarządzanie ludźmi i łączenie narzędzi.',
        vsTitle: name => `Postdot kontra ${name}`,
        compareCta: name => `Porównaj Postdot i ${name}`,
        methodHeading: 'Te same pytania, inne decyzje',
        methodFirst:
            'Każde porównanie obejmuje projekty i zespoły, kanały udostępnione i ręczne, obsługę platform, języki, automatyzację, własność i działanie. Analiza bada następnie, co te różnice zmieniają w Twojej pracy.',
        methodSecond:
            'Postdot łączy obszary robocze, projekty i kanały wielokrotnego użytku w jednym planie publikacji. Współpracownicy mogą pracować po angielsku, francusku, hiszpańsku lub niemiecku, przygotowywać szkice z agentami lub n8n i kończyć ręczne publikacje obok automatycznych.',
        methodTryBefore: 'Przeczytaj ',
        methodGuideLink: 'przewodnik po pierwszej publikacji',
        methodTryMiddle: ', aby wypróbować przepływ, albo ',
        methodFeaturesLink: 'poznaj publikowanie z Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Które narzędzie pasuje do Twojego przepływu?',
        choosePostdot: 'Wybierz Postdot do',
        chooseFor: name => `Wybierz ${name} do`,
        tryHeading: 'Wypróbuj Postdot na swoim komputerze',
        tryBody:
            'Jeden kontener Docker, z postami i mediami w jednym wolumenie. Zainstaluj go kilkoma poleceniami, dodaj kanał ręczny i zaplanuj następny post, zanim połączysz jakiekolwiek konto.',
        tryInstall: 'Zainstaluj Postdot',
        tryNetworks: 'Obsługiwane sieci',
        tryAlt: 'Postdot Studio: jeden post przygotowany dla czterech kanałów, z podglądem dla każdego',
        compareHeading: 'Porównaj przepływy',
        caption: 'Udokumentowane funkcje i edycje. Każda komórka linkuje do źródła.',
        scrollHint: 'Przewiń tabelę w poziomie, aby porównać edycje.',
        capability: 'Funkcja',
        source: 'Źródło',
        sourceAria: (column, dimension) => `Źródło: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot i ${name}: funkcje według edycji`,
        matrixAria: name => `Porównanie funkcji ${name}`,
        readingNote:
            'Na wąskim ekranie przewiń tabelę, aby porównać kolumny. „Niepotwierdzone” oznacza funkcję, której nie ustaliliśmy w sprawdzonej dokumentacji.',
    },
    legalPage: { lastUpdated: 'Ostatnia aktualizacja' },
    legal: {
        title: 'Informacje prawne',
        description: 'Informacje o wydawcy i hostingu strony Postdot.',
        updated: '23 października 2026',
        publisherHeading: 'Wydawca',
        publisherBefore: 'Strona postdot.app jest publikowana przez ',
        publisherAfter: ', który jest także dyrektorem publikacji. Kontakt: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Oprogramowanie i treści',
        softwareBefore:
            'Postdot jest oprogramowaniem open source na licencji AGPL-3.0-only; kod źródłowy jest dostępny pod ',
        softwareAfter:
            '. Licencje i uwagi stron trzecich znajdują się w repozytorium. Nazwa, logo i teksty tej strony nie są objęte tą licencją, chyba że zaznaczono inaczej.',
        personalHeading: 'Dane osobowe',
        personalBefore: 'Zobacz ',
        personalLink: 'politykę prywatności',
        personalAfter: ', aby dowiedzieć się, co zbiera strona i jak to kontrolować.',
    },
    privacy: {
        title: 'Polityka prywatności',
        description: 'Co zbiera strona Postdot, dlaczego, i jak to kontrolować.',
        updated: '23 października 2026',
        introFirst:
            'Ta polityka obejmuje stronę i dokumentację Postdot pod postdot.app. Instalacja self-hosted wysyła raporty o błędach przeglądarki tylko wtedy, gdy jej administrator je włączy i wybierze tracker.',
        introBefore: 'W przypadku oprogramowania przeczytaj ',
        introLinkFirst: 'Dane aplikacji i prywatność',
        introMiddle: ' oraz ',
        introLinkSecond: 'Usuń dane aplikacji',
        introAfter:
            '. Operator Twojej instalacji dostarcza własną politykę i obsługuje Twoje żądania dotyczące danych.',
        responsibleHeading: 'Kto odpowiada',
        responsibleAfter: ' publikuje stronę i odpowiada za opisane tu dane. Kontakt: ',
        audienceHeading: 'Pomiar odbiorców',
        audienceBefore: 'Strona mierzy odwiedziny za pomocą ',
        audienceAfter:
            '. Ten pomiar nie ustawia żadnego pliku cookie, nie śledzi Cię między stronami i nie przechowuje żadnego identyfikatora wskazującego na Ciebie. Szanuje ustawienie Do Not Track Twojej przeglądarki. Służy tylko temu, aby wiedzieć, które strony są czytane.',
        errorHeading: 'Raporty o błędach przeglądarki',
        errorBefore:
            'Strona wysyła ograniczone raporty o błędach przeglądarki do trackera obsługiwanego przez wydawcę. Szanuje Do Not Track. Zobacz ',
        errorLink: 'co zawiera raport o błędzie',
        errorAfter: '.',
        replayHeading: 'Odtwarzanie sesji i mapy cieplne (tylko za Twoją zgodą)',
        replayFirst:
            'Jeśli zaakceptujesz wszystko lub włączysz Analytics w ustawieniach plików cookie, około 15 procent sesji może zostać nagranych w tej samej instalacji: widoki stron, kliknięcia, przewijanie i ruch myszy. Tekst, który wpisujesz, jest maskowany, zanim opuści przeglądarkę. Nagrania służą do znajdowania mylących stron i nie są udostępniane. Jeśli odmówisz lub nie odpowiesz, nic z tego nie działa.',
        replayBefore: 'Twój wybór jest przechowywany w pliku cookie o nazwie ',
        replayAfter: ' przez 12 miesięcy. Możesz go zmienić w dowolnym momencie:',
        feedbackHeading: 'Opinie na stronach',
        feedbackBody:
            'Gdy wysyłasz opinię na końcu strony dokumentacji, Twoja wiadomość i ocena są publikowane publicznie jako komentarz w dyskusji GitHub repozytorium Postdot, za pośrednictwem aplikacji GitHub. Nie dołączaj danych osobowych. GitHub przetwarza je zgodnie z własną deklaracją prywatności. Notatka w lokalnym magazynie przeglądarki pamięta, że już oceniłeś stronę.',
        hostingHeading: 'Hosting',
        hostingBefore: 'Strona jest serwowana przez ',
        hostingAfter:
            '. Jak każdy host, przetwarza techniczne dane żądań (takie jak Twój adres IP), aby dostarczać strony i chronić usługę.',
        rightsHeading: 'Twoje prawa',
        rightsBody:
            'Możesz poprosić o dostęp do danych dotyczących Ciebie, ich sprostowanie lub usunięcie oraz sprzeciwić się ich przetwarzaniu za pośrednictwem powyższego kanału kontaktu. Jeśli jesteś w Unii Europejskiej, możesz także złożyć skargę do swojego organu ochrony danych (we Francji CNIL).',
    },
    consent: {
        intro: {
            title: 'Pomóż ulepszyć tę stronę?',
            body: 'Liczenie odwiedzin jest anonimowe i zawsze włączone. Za Twoją zgodą badamy również próbkę odwiedzin, maskując wszystko, co wpisujesz.',
            privacyLink: 'Prywatność',
            allow: 'Zezwól',
            decline: 'Odmów',
            choose: 'Wybierz',
        },
        settings: {
            title: 'Twoja prywatność',
            body: 'Wybierz, co może działać na tej stronie. Możesz to zmienić w każdej chwili.',
            privacyLink: 'Polityka prywatności',
            save: 'Zapisz wybór',
        },
        categories: {
            essential: {
                label: 'Niezbędne',
                description: 'Utrzymuje działanie strony i zapamiętuje Twoje wybory.',
                details:
                    'Zapisuje ten wybór w ciasteczku o nazwie postdot-consent na 12 miesięcy oraz Twój motyw i oceny stron w Twojej przeglądarce. Nic nie opuszcza Twojego urządzenia.',
            },
            analytics: {
                label: 'Analityka',
                description:
                    'Pomaga nam zobaczyć, jak czytelnicy poruszają się po stronie, aby ją ulepszyć.',
                details:
                    'Analizuje próbkę odwiedzin na naszym własnym serwerze analitycznym, maskując cały wpisywany tekst. Anonimowe liczenie odwiedzin nie wymaga zgody ani ciasteczek; pozostaje włączone w obu przypadkach.',
            },
        },
    },
}

export default copy
