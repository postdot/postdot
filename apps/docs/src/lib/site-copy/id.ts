import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: penjadwal media sosial yang dihosting sendiri',
        description:
            'Tulis, sesuaikan, dan jadwalkan postingan untuk setiap kanal dalam satu aplikasi open source yang dihosting sendiri. Satu image Docker, SQLite atau PostgreSQL, dan CLI, API, dan MCP untuk agen.',
    },
    header: {
        skipToContent: 'Lewati ke konten',
        primaryNavigation: 'Navigasi utama',
        home: 'Beranda Postdot',
        menu: 'Menu',
        install: 'Instal',
        product: 'Produk',
        alternatives: 'Alternatif',
        blog: 'Blog',
        documentation: 'Dokumentasi',
    },
    languageMenu: {
        label: 'Pilih bahasa',
    },
    footer: {
        home: 'Beranda Postdot',
        documentationLinks: 'Tautan dokumentasi',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Tur Studio',
            forAgents: 'Untuk agen',
            questions: 'Pertanyaan',
            publishingWorkflows: 'Alur penerbitan',
            alternatives: 'Alternatif',
            blog: 'Blog',
        },
        guides: {
            heading: 'Panduan',
            installation: 'Instalasi',
            apiAndCli: 'API dan CLI',
            operations: 'Operasi',
            stability: 'Stabilitas',
            help: 'Dapatkan bantuan',
        },
        otherProjects: {
            heading: 'Proyek lain',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Temukan Postdot',
        },
        onNetwork: label => `Postdot di ${label}`,
        bottom: {
            openSource: 'Sumber terbuka',
            legalNotice: 'Pemberitahuan hukum',
            privacy: 'Privasi',
            cookieSettings: 'Pengaturan cookie',
        },
    },
    hero: {
        titleFirst: 'Penerbitan sosial.',
        titleSecond: 'Untuk Anda dan agen Anda.',
        intro: 'Tulis postingan Anda berikutnya, atau biarkan agen menyiapkannya. Tinjau kontennya, sesuaikan setiap tujuan, dan kelola apa yang akan diterbitkan.',
        primaryCta: 'Jalankan Postdot sendiri',
        secondaryCta: 'Jelajahi dokumentasi',
        releaseSuffix: 'Image Docker untuk Linux AMD64 dan ARM64.',
        releasePillAria: (version, released) =>
            `Catatan rilis Postdot ${version}${released ? `, dirilis ${released}` : ''}`,
        channelsAria: 'Kanal yang didukung',
        channelsMore: '+20 lainnya',
        newIn: version => `Yang baru di v${version}`,
    },
    steps: {
        heading: 'Mulai dengan Postdot.',
        items: [
            {
                title: 'Instal',
                summary:
                    'Satu image Docker. Postingan dan media Anda tetap di volume yang Anda cadangkan.',
            },
            {
                title: 'Hubungkan kanal',
                summary: 'Dua puluh enam jaringan bawaan, ditambah kanal manual dan HTTP kustom.',
            },
            {
                title: 'Tulis dan jadwalkan',
                summary:
                    'Sesuaikan teks, media, dan waktu untuk setiap kanal, lalu ikuti kalender dan antrean.',
            },
            {
                title: 'Biarkan agen menyusun',
                summary: 'Beri agen Anda kunci terbatas untuk menyiapkan draf yang Anda tinjau.',
            },
        ],
    },
    agent: {
        heading: 'Bawa agen Anda.',
        description: 'Hubungkan agen Anda dan pilih proyek yang boleh dibuatkan draf olehnya.',
        linkLabel: 'Hubungkan agen Anda',
        logosAria: 'Agen yang dapat Anda hubungkan',
        more: 'dan lainnya',
        ask: 'Buat draf untuk Jumat dari artikel kami tentang pasang surut.',
        answer: 'Selesai. Draf menunggu tinjauan Anda.',
    },
    product: {
        ariaLabel: 'Jelajahi tiga tampilan Postdot Studio',
        exampleSuffix: ', menggunakan proyek contoh',
        darkExampleSuffix: ', dalam mode gelap, menggunakan proyek contoh',
        tabs: {
            label: 'Tampilan Studio',
            compose: 'Tulis',
            queue: 'Antrean',
            calendar: 'Kalender',
        },
        views: {
            compose: {
                label: 'Siapkan publikasi Anda berikutnya.',
                description: 'Siapkan satu postingan. Sesuaikan setiap tujuan.',
                alt: 'Postdot Studio saat membuat postingan dengan pratinjau tujuan',
            },
            queue: {
                label: 'Ketahui apa yang akan keluar.',
                description: 'Ikuti apa yang sudah siap, terjadwal, atau memerlukan perhatian.',
                alt: 'Antrean publikasi Postdot dengan status tujuan dan waktu terjadwal',
            },
            calendar: {
                label: 'Sediakan ruang untuk hal berikutnya.',
                description: 'Lihat publikasi Anda selama seminggu ke depan.',
                alt: 'Kalender publikasi Postdot yang menampilkan jadwal penerbitan',
            },
        },
    },
    usage: {
        heading: 'Hubungkan alat Anda.',
        intro: 'Gunakan CLI, API, MCP, atau n8n untuk bekerja dengan publikasi yang sama seperti di Studio.',
        available: 'Tersedia',
        future: 'Mendatang',
        studio: {
            description: 'Tulis, tinjau, dan jadwalkan di browser Anda.',
            indexLabel: 'Untuk yang ingin langsung mencoba.',
            alt: 'Postdot Studio: membuat postingan dengan pratinjau X',
        },
        mcp: {
            description: 'Hubungkan agen Anda ke instalasi Anda.',
            prompt: 'Siapkan postingan minggu depan.',
        },
        n8n: {
            description: 'Buat draf dari alur kerja Anda.',
            medium: 'Integrasi alur kerja',
        },
        cli: {
            description: 'Kelola publikasi dari skrip dan agen.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Putar ulang animasi terminal',
            terminalAria: 'Terminal ilustrasi yang menampilkan cuplikan bantuan CLI',
            readyAria: 'Terminal ilustrasi yang menampilkan cuplikan bantuan CLI',
            inputLabel: 'Terminal ilustrasi yang menampilkan cuplikan bantuan CLI',
        },
        skills: {
            title: 'Keterampilan agen',
            description: 'Instal instruksi pengaturan dan penerbitan.',
            review: 'Tinjau',
            schedule: 'Jadwalkan',
            publishFirst: 'Terbitkan',
            publishSecond: 'dengan Postdot.',
        },
        mobile: {
            title: 'Seluler',
            description: 'Bawa ruang kerja Anda ke mana saja.',
        },
        note: {
            mobilePlanned: 'Klien seluler direncanakan.',
        },
    },
    capabilities: {
        heading: 'Ruang untuk setiap proyek.',
        intro: 'Konten, media, dan kolaborator Anda, masing-masing dengan tempatnya.',
        projects: {
            titleFirst: 'Proyek terpisah.',
            titleSecond: 'Satukan orang-orang.',
            text: 'Ruang kerja mengelompokkan orang dan proyek Anda. Setiap proyek menyimpan postingannya sendiri, kanal, dan medianya, dengan akses yang Anda kendalikan.',
        },
        media: {
            titleFirst: 'Media Anda.',
            titleSecond: 'Siap untuk postingan berikutnya.',
            text: 'Simpan gambar dan video di pustaka Anda. Gunakan penyimpanan lokal atau hubungkan bucket yang kompatibel dengan S3.',
        },
        channels: {
            titleFirst: 'Kanal bawaan.',
            titleSecond: 'Opsi khusus juga tersedia.',
            caption: 'Terhubung, manual, atau khusus.',
        },
        expression: {
            title: 'Jadikan milik Anda.',
            yourWords: 'Kata-kata Anda,',
            yourWay: 'cara Anda.',
            caption: 'Teks, emoji, dan media. Alat menyesuaikan dengan jaringan.',
        },
        languages: {
            ariaLabel:
                'Tersedia dalam 21 bahasa. Arab, Persia, dan Urdu ditulis dari kanan ke kiri',
            caption: '21 bahasa. Arab, Persia, dan Urdu ditulis dari kanan ke kiri.',
        },
    },
    faq: {
        heading: 'Pertanyaan yang sering diajukan.',
        items: [
            {
                question: 'Tujuan apa saja yang dapat saya hubungkan?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr, dan Micropub, plus tujuan HTTP manual dan khusus. Periksa panduan koneksi untuk konten yang didukung dan persyaratan akun.',
            },
            {
                question: 'Apakah saya perlu akun pengembang untuk jaringan tersebut?',
                answer: 'Beberapa platform mengharuskan aplikasi pengembang atau kredensial API Anda sendiri. Aturan akses dan biayanya berlaku untuk instalasi Anda. Panduan koneksi menjelaskan pengaturannya untuk setiap jaringan.',
            },
            {
                question: 'Bisakah setiap jaringan memiliki konten yang berbeda?',
                answer: 'Ya. Beri setiap kanal teks, media, dan jadwalnya sendiri. Anda dapat menyesuaikan versi kanal secara mandiri dari postingan asli dan versi apa pun yang sudah Anda terbitkan.',
            },
            {
                question: 'Bisakah saya menggunakan Postdot tanpa agen?',
                answer: 'Ya. Tulis, tinjau, dan jadwalkan postingan Anda di Studio. Jika Anda menginginkan bantuan untuk draf, mintalah administrator mengaktifkan Asisten dengan model yang dihosting atau lokal. Anda juga dapat menghubungkan agen Anda sendiri melalui MCP, CLI, atau API.',
            },
            {
                question: 'Apakah draf yang dibuat agen akan diterbitkan secara otomatis?',
                answer: 'Draf yang belum terjadwal tetap berada di antrean Anda untuk ditinjau. Penjadwalan dan pengiriman memerlukan tindakan dan izin terpisah. Kunci API khusus draf memungkinkan agen menyiapkan konten tanpa izin untuk menerbitkannya.',
            },
            {
                question: 'Bagaimana orang masuk?',
                answer: 'Dengan kata sandi, ditambah kode aplikasi autentikator jika mereka mengaktifkan autentikasi dua faktor, atau dengan passkey. Administrator dapat mewajibkan autentikasi dua faktor untuk semua orang dan menghubungkan penyedia identitas Anda sendiri, seperti Authentik atau Keycloak, dari Studio tanpa mengedit penerapan. Orang bergabung melalui undangan kecuali administrator mengaktifkan akun otomatis melalui single sign-on.',
            },
            {
                question: 'Bisakah saya mengganti basis data atau penyimpanan media nanti?',
                answer: 'Ya. Image ini menyertakan alat untuk memindahkan instalasi antara SQLite dan PostgreSQL, serta media antara penyimpanan lokal dan yang kompatibel dengan S3. Hentikan server dan ikuti panduan transfer; mengganti pengaturan saja tidak akan memindahkan data yang sudah ada.',
            },
            {
                question: 'Bagaimana jika ada yang berhenti bekerja?',
                answer: 'Jika Anda mengelola Postdot, buka Diagnostics di Studio untuk memeriksa basis data, penyimpanan, email, penyedia masuk, dan platform, serta melihat apa yang gagal baru-baru ini. Anda dapat melampirkan laporan tanpa rahasia atau konten pada laporan bug Anda. Untuk mengumpulkan jejak dan log, pilihlah untuk mengirimkannya ke kolektor OpenTelemetry Anda.',
            },
            {
                question: 'Bagaimana cara memperbarui dan mencadangkan instalasi saya?',
                answer: 'Baca catatan rilis sebelum memperbarui. Cadangkan basis data, media, dan rahasia penerapan Anda. Panduan instalasi dan operasional membahas langkah-langkah untuk setiap pengaturan penyimpanan.',
            },
        ],
    },
    closing: {
        heading: 'Jalankan Postdot di server Anda sendiri.',
        text: 'Satu image Docker, dengan SQLite atau PostgreSQL dan media Anda dalam volume yang Anda cadangkan. CLI, API, dan MCP siap untuk agen Anda.',
        agentLabel: 'Atau serahkan ke agen Anda',
        copy: 'Salin',
        copied: 'Disalin',
    },
}

export default copy
