import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Pengukuran, alur penerbitan, dan pilihan di balik Postdot.',
            },
            alternatives: {
                title: 'Alternatif',
                description:
                    'Bandingkan alat penerbitan media sosial berdasarkan alur kerja, tim, integrasi, dan kepemilikannya.',
                indexTitle: 'Alternatif penerbitan media sosial',
                indexDescription:
                    'Bandingkan Postdot dengan Postiz, Mixpost, dan PostFast berdasarkan proyek, kanal bersama, tim, bahasa, otomatisasi, platform, dan kepemilikan.',
            },
            features: {
                title: 'Penerbitan dengan Postdot',
                description:
                    'Satu ruang kerja untuk penerbitan Anda, dari kanal manual hingga alur kerja agen.',
            },
        },
        rssFeed: 'Umpan RSS',
        readArticle: 'Baca artikel',
        readMore: 'Baca selengkapnya',
        home: 'Beranda',
        breadcrumb: 'Remah navigasi',
        byAuthor: name => `Oleh ${name}`,
        reviewed: 'Ditinjau ',
        readAsMarkdown: 'Baca sebagai Markdown',
        onThisPage: 'Di halaman ini',
        onThisPageLabel: 'Di halaman ini',
        installPostdot: 'Instal Postdot',
        comparisonTableLabel: 'Tabel perbandingan',
        jumpsLabel: 'Bagian perbandingan',
        whichToolFits: 'Alat mana yang cocok?',
        atAGlance: 'Sekilas',
    },
    alternativesIndex: {
        intro: 'Bandingkan Postdot dengan Postiz, Mixpost, dan PostFast berdasarkan pekerjaan yang Anda lakukan: merencanakan publikasi, berbagi tujuan, mengelola orang, dan menghubungkan alat Anda.',
        vsTitle: name => `Postdot vs ${name}`,
        compareCta: name => `Bandingkan Postdot dan ${name}`,
        methodHeading: 'Pertanyaan yang sama, keputusan yang berbeda',
        methodFirst:
            'Setiap perbandingan membahas proyek dan tim, kanal bersama dan manual, dukungan platform, bahasa, otomatisasi, kepemilikan, dan operasional. Analisisnya kemudian melihat apa yang diubah perbedaan tersebut bagi pekerjaan Anda.',
        methodSecond:
            'Postdot menghadirkan ruang kerja, proyek, dan kanal yang dapat digunakan kembali dalam satu rencana penerbitan. Kolaborator dapat bekerja dalam bahasa Inggris, Prancis, Spanyol, atau Jerman, menyiapkan draf dengan agen atau n8n, dan menyelesaikan publikasi manual berdampingan dengan yang otomatis.',
        methodTryBefore: 'Baca ',
        methodGuideLink: 'panduan penerbitan pertama',
        methodTryMiddle: ' untuk mencoba alur kerjanya, atau ',
        methodFeaturesLink: 'jelajahi penerbitan dengan Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Alat mana yang cocok dengan alur kerja Anda?',
        choosePostdot: 'Pilih Postdot untuk',
        chooseFor: name => `Pilih ${name} untuk`,
        tryHeading: 'Coba Postdot di mesin Anda sendiri',
        tryBody:
            'Satu kontainer Docker, dengan postingan dan media Anda dalam satu volume. Instal dalam beberapa perintah, tambahkan kanal manual, dan rencanakan postingan berikutnya sebelum Anda menghubungkan akun apa pun.',
        tryInstall: 'Instal Postdot',
        tryNetworks: 'Jaringan yang didukung',
        tryAlt: 'Postdot Studio: satu postingan yang disiapkan untuk empat kanal, dengan pratinjau untuk masing-masing',
        compareHeading: 'Bandingkan alur kerjanya',
        caption: 'Kemampuan dan edisi yang terdokumentasi. Setiap sel terhubung ke sumbernya.',
        scrollHint: 'Gulir tabel secara horizontal untuk membandingkan edisi.',
        capability: 'Kemampuan',
        source: 'Sumber',
        sourceAria: (column, dimension) => `Sumber: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot dan ${name}: kemampuan berdasarkan edisi`,
        matrixAria: name => `Perbandingan kemampuan ${name}`,
        readingNote:
            'Pada layar sempit, gulir tabel untuk membandingkan kolom. “Belum dikonfirmasi” mengidentifikasi kemampuan yang belum kami pastikan dari dokumentasi yang ditinjau.',
    },
    legalPage: {
        lastUpdated: 'Terakhir diperbarui',
    },
    legal: {
        title: 'Pemberitahuan hukum',
        description: 'Informasi penerbit dan hosting untuk situs web Postdot.',
        updated: '23 Oktober 2026',
        publisherHeading: 'Penerbit',
        publisherBefore: 'Situs web postdot.app diterbitkan oleh ',
        publisherAfter: ', yang juga merupakan direktur publikasi. Kontak: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Perangkat lunak dan konten',
        softwareBefore:
            'Postdot adalah open source di bawah lisensi AGPL-3.0-only; kode sumbernya tersedia di ',
        softwareAfter:
            '. Lisensi dan pemberitahuan pihak ketiga disimpan dalam repositori. Nama, logo, dan teks situs web ini tidak dicakup oleh lisensi tersebut kecuali dinyatakan lain.',
        personalHeading: 'Data pribadi',
        personalBefore: 'Lihat ',
        personalLink: 'kebijakan privasi',
        personalAfter:
            ' untuk mengetahui apa yang dikumpulkan situs web ini dan cara mengendalikannya.',
    },
    privacy: {
        title: 'Kebijakan privasi',
        description: 'Apa yang dikumpulkan situs web Postdot, mengapa, dan cara mengendalikannya.',
        updated: '23 Oktober 2026',
        introFirst:
            'Kebijakan ini mencakup situs web dan dokumentasi Postdot di postdot.app. Instalasi yang dihosting sendiri hanya mengirim laporan kesalahan browser jika administratornya mengaktifkannya dan memilih pelacak.',
        introBefore: 'Untuk perangkat lunak, baca ',
        introLinkFirst: 'Data aplikasi dan privasi',
        introMiddle: ' dan ',
        introLinkSecond: 'Hapus data aplikasi',
        introAfter:
            '. Operator instalasi Anda menyediakan kebijakannya sendiri dan menangani permintaan datanya.',
        responsibleHeading: 'Siapa yang bertanggung jawab',
        responsibleAfter:
            ' menerbitkan situs ini dan bertanggung jawab atas data yang dijelaskan di sini. Kontak: ',
        audienceHeading: 'Pengukuran audiens',
        audienceBefore: 'Situs ini mengukur kunjungan dengan ',
        audienceAfter:
            '. Pengukuran ini tidak memasang cookie, tidak mengikuti Anda antar situs, dan tidak menyimpan pengenal yang mengarah kepada Anda. Pengukuran ini menghormati pengaturan Do Not Track di browser Anda. Pengukuran ini hanya digunakan untuk mengetahui halaman mana yang dibaca.',
        errorHeading: 'Laporan kesalahan browser',
        errorBefore:
            'Situs ini mengirim laporan kesalahan browser yang terbatas ke pelacak yang dioperasikan penerbit. Situs ini menghormati Do Not Track. Lihat ',
        errorLink: 'isi laporan kesalahan',
        errorAfter: '.',
        replayHeading: 'Putar ulang sesi dan peta panas (hanya jika Anda mengizinkan)',
        replayFirst:
            'Jika Anda menerima semua, atau mengaktifkan Analytics di pengaturan cookie, sekitar 15 persen sesi dapat direkam dengan instalasi yang sama: tampilan halaman, klik, pengguliran, dan gerakan mouse. Teks yang Anda ketik disamarkan sebelum meninggalkan browser Anda. Rekaman digunakan untuk menemukan halaman yang membingungkan dan tidak dibagikan. Jika Anda menolak, atau tidak menjawab, tidak ada bagian ini yang berjalan.',
        replayBefore: 'Pilihan Anda disimpan dalam cookie bernama ',
        replayAfter: ' selama 12 bulan. Anda dapat mengubahnya kapan saja:',
        feedbackHeading: 'Masukan tentang halaman',
        feedbackBody:
            'Ketika Anda mengirim masukan di akhir halaman dokumentasi, pesan dan penilaian Anda diterbitkan secara publik sebagai komentar dalam diskusi GitHub di repositori Postdot, oleh Aplikasi GitHub. Jangan sertakan informasi pribadi. GitHub memprosesnya berdasarkan pernyataan privasinya sendiri. Catatan di penyimpanan lokal browser Anda mengingat bahwa Anda sudah menilai halaman.',
        hostingHeading: 'Hosting',
        hostingBefore: 'Situs ini disajikan oleh ',
        hostingAfter:
            '. Seperti host lainnya, host ini memproses data permintaan teknis (seperti alamat IP Anda) untuk mengirimkan halaman dan melindungi layanan.',
        rightsHeading: 'Hak Anda',
        rightsBody:
            'Anda dapat meminta akses, koreksi, atau penghapusan data tentang Anda, dan menolak pemrosesannya, melalui saluran kontak di atas. Jika Anda berada di Uni Eropa, Anda juga dapat mengadu kepada otoritas perlindungan data Anda (di Prancis, CNIL).',
    },
    consent: {
        intro: {
            title: 'Bantu tingkatkan situs ini?',
            body: 'Hitungan kunjungan bersifat anonim dan selalu aktif. Dengan izin Anda, kami juga mempelajari sampel kunjungan, dengan menyembunyikan apa pun yang Anda ketik.',
            privacyLink: 'Privasi',
            allow: 'Izinkan',
            decline: 'Tolak',
            choose: 'Pilih',
        },
        settings: {
            title: 'Privasi Anda',
            body: 'Pilih apa yang boleh berjalan di situs ini. Anda dapat mengubahnya kapan saja.',
            privacyLink: 'Kebijakan privasi',
            save: 'Simpan pilihan',
        },
        categories: {
            essential: {
                label: 'Esensial',
                description: 'Menjaga situs tetap berjalan dan mengingat pilihan Anda.',
                details:
                    'Menyimpan pilihan ini dalam cookie bernama postdot-consent selama 12 bulan, serta tema dan rating halaman di browser Anda. Tidak ada yang meninggalkan perangkat Anda.',
            },
            analytics: {
                label: 'Analitik',
                description:
                    'Membantu kami melihat bagaimana pembaca bergerak di situs, untuk meningkatkannya.',
                details:
                    'Menganalisis sampel kunjungan di server analitik kami sendiri, dengan menyembunyikan semua teks yang diketik. Hitungan kunjungan anonim tidak memerlukan persetujuan atau cookie; tetap aktif dalam kedua kasus.',
            },
        },
    },
}

export default copy
