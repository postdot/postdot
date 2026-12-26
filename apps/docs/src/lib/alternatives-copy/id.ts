import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Perencanaan dan kolaborasi',
        'Koneksi dan otomatisasi',
        'Kepemilikan dan operasional',
    ],
    dimensions: {
        organization: 'Proyek dan ruang kerja',
        sharing: 'Berbagi tujuan',
        manual: 'Tujuan manual',
        people: 'Pengguna dan izin',
        review: 'Peninjauan dan persetujuan',
        editor: 'Editor gambar',
        apps: 'Aplikasi ponsel',
        networks: 'Jaringan dan format',
        languages: 'Bahasa antarmuka',
        agents: 'Agen dan API',
        n8n: 'Integrasi n8n',
        insights: 'Analitik dan keterlibatan',
        model: 'Model perangkat lunak dan komersial',
        hosting: 'Penerapan',
    },
    postdotTexts: {
        organization: 'Ruang kerja berisi proyek, grup, dan akses terbatas ke proyek.',
        sharing:
            'Satu kanal dan koneksi yang digunakan kembali antar beberapa proyek, dengan irama bersama dan slot yang terisi.',
        manual: 'Siapkan, jadwalkan, dan catat publikasi yang Anda kirim sendiri.',
        people: 'Pemilik, administrator, atau anggota ruang kerja; pemilik, editor, atau pembaca proyek; grup dan undangan.',
        review: 'Persetujuan yang menahan publikasi sampai anggota yang berhak memutuskan, serta tautan peninjauan yang kedaluwarsa untuk klien tanpa akun.',
        editor: 'Editor dengan lapisan, desain tersimpan, templat, dan alat gambar, juga untuk agen melalui API, CLI, dan MCP.',
        apps: 'Aplikasi Android yang terhubung ke instalasi Anda, berupa APK di setiap rilis; belum tersedia di toko aplikasi.',
        networks:
            '26 jaringan bawaan, dari Bluesky, Mastodon, dan X hingga blog, forum, umpan, dan obrolan, ditambah tujuan manual dan HTTP kustom; format bervariasi menurut penyedia.',
        languages:
            '21 bahasa antarmuka di Studio, termasuk Arab, Persia, dan Urdu dalam tata letak kanan ke kiri.',
        agents: 'CLI, API HTTP, MCP, dan keterampilan agen, ditambah asisten di Studio yang menggunakan model yang Anda hubungkan.',
        n8n: 'Node komunitas untuk n8n yang dihosting sendiri: daftar proyek dan kanal, buat draf teks, dan baca publikasi.',
        insights:
            'Riwayat pengiriman untuk setiap publikasi, keterlibatan tersimpan, dan kotak masuk komentar tempat platform membagikannya, seperti Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram, dan DEV.to.',
        model: 'Aplikasi AGPL-3.0-only, tanpa edisi berbayar atau lisensi per kursi.',
        hosting:
            'Satu layanan aplikasi. SQLite atau PostgreSQL; penyimpanan lokal atau kompatibel dengan S3, dipilih secara independen. Dengan SQLite, cadangan dibuat dan dipulihkan dari Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Merencanakan proyek terpisah di sekitar tujuan yang sama',
            summary:
                'Bandingkan akses proyek, penggunaan ulang kanal, penerbitan manual, laporan, dan otomatisasi antara dua perencana bebas.',
            postdotFit: [
                'Gunakan kembali tujuan antar beberapa proyek tanpa menduplikasi koneksinya.',
                'Jadwalkan kiriman manual berdampingan dengan publikasi otomatis.',
                'Tahan publikasi sampai seseorang menyetujuinya, dan jalankan semuanya dalam satu container.',
            ],
            otherFit: [
                'Terbitkan ke tujuan yang tidak dijangkau Postdot, seperti Google Business Profile, Twitch, Tumblr, dan VK.',
                'Ikuti analitik tingkat akun di lebih banyak jaringan.',
                'Pilih layanan Cloud terkelola daripada menjalankan instalasi sendiri.',
            ],
            values: {
                organization: ['Organisasi yang kanalnya dikelompokkan menurut klien.'],
                sharing: ['Setiap kanal dimiliki oleh paling banyak satu grup klien.'],
                manual: ['Belum dikonfirmasi.'],
                people: [
                    'Peran User, Admin, dan Super Admin. Instalasi yang dihosting sendiri menyertakan anggota tim.',
                ],
                review: [
                    'Tautan pratinjau publik dengan komentar. Penjadwalan tetap merupakan tindakan terpisah; persetujuan bukan keadaan yang memblokir.',
                ],
                editor: [
                    'Editor desain bawaan; instalasi yang dihosting sendiri memerlukan kunci Polotno sendiri.',
                ],
                apps: ['Belum dikonfirmasi.'],
                networks: [
                    'Mendokumentasikan lebih dari 30 tujuan, termasuk Google Business Profile, Twitch, Kick, Tumblr, dan VK.',
                ],
                languages: [
                    'Bahasa Inggris, Prancis, Spanyol, Jerman, dan bahasa tambahan dalam konfigurasi lokal yang aktif.',
                ],
                agents: ['CLI, API REST, dan MCP, dengan panduan konfigurasi untuk agen.'],
                n8n: ['Node komunitas untuk menjadwalkan publikasi dari alur n8n.'],
                insights: [
                    'Analitik per akun dan per publikasi untuk jaringan dan jenis akun yang didukung.',
                ],
                model: ['Aplikasi AGPL yang dihosting sendiri dan penawaran Cloud berbayar.'],
                hosting: [
                    'Hosting mandiri memerlukan PostgreSQL, Redis, dan Temporal, dengan minimal 2 GB memori dan 8 GB disarankan; Cloud juga tersedia.',
                ],
            },
        },
        mixpost: {
            angle: 'Ruang kerja, bahasa, dan integrasi dalam aplikasi gratis',
            summary:
                'Lihat fitur mana yang termasuk dalam Mixpost Lite, mana yang memerlukan Pro, dan bagaimana Postdot menangani tim, penyedia, dan integrasi.',
            postdotFit: [
                'Gunakan ke-26 koneksi penyedia yang terdokumentasi dalam aplikasi gratis yang sama.',
                'Jaga proyek, tujuan bersama, dan kanal manual tetap bersama.',
                'Gunakan Studio dalam 21 bahasa serta akses CLI, API, dan MCP tanpa membeli edisi berbayar.',
            ],
            otherFit: [
                'Gunakan rantai persetujuan bertingkat Pro dan laporan lanjutannya.',
                'Terbitkan ke Google Business Profile, yang tidak dijangkau Postdot.',
                'Pilih dukungan komersialnya, layanan Cloud-nya, atau fitur Enterprise SaaS-nya.',
            ],
            values: {
                organization: [
                    'Fitur esensial perencanaan dan pengelolaan media.',
                    'Ruang kerja multi-penyewa untuk klien dan merek.',
                ],
                sharing: [
                    'Belum dikonfirmasi.',
                    'Ruang kerja terisolasi; penggunaan ulang kanal antar proyek belum dikonfirmasi.',
                ],
                manual: ['Belum dikonfirmasi.', 'Belum dikonfirmasi.'],
                people: [
                    'Halaman tarif menempatkan kolaborasi tim dalam Pro.',
                    'Pengguna, peran, dan izin persetujuan per ruang kerja.',
                ],
                review: [
                    'Alur persetujuan tercantum dalam Pro.',
                    'Alur persetujuan dengan komentar peninjauan dan riwayat aktivitas.',
                ],
                editor: ['Belum dikonfirmasi.', 'Belum dikonfirmasi.'],
                apps: ['Belum dikonfirmasi.', 'Belum dikonfirmasi.'],
                networks: [
                    'Halaman Facebook, X, Mastodon, Bluesky, dan Pixelfed.',
                    'Dua belas jaringan, menambahkan Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest, dan Google Business Profile.',
                ],
                languages: [
                    'Antarmuka multibahasa tercantum dalam Pro.',
                    'Beberapa bahasa antarmuka, termasuk bahasa Inggris, Prancis, Spanyol, dan Jerman; preferensi per pengguna.',
                ],
                agents: [
                    'Panduan agen secara eksplisit mengecualikan akses agen dari Lite.',
                    'MCP, CLI, dan API REST termasuk dalam Pro yang dihosting sendiri.',
                ],
                n8n: ['Belum dikonfirmasi.', 'Dokumentasi API menyertakan node komunitas n8n.'],
                insights: ['Analitik dasar.', 'Analitik lanjutan dan kotak keterlibatan.'],
                model: [
                    'Repositori publik gratis, AGPL-3.0 sejak versi 3.',
                    'Lisensi komersial seharga $299 sekali bayar; satu tahun pembaruan dan penggunaan berkelanjutan atas versi yang dibeli.',
                ],
                hosting: [
                    'Dihosting sendiri: Docker, instalasi PHP, atau aplikasi Laravel yang sudah ada.',
                    'Aplikasi komersial yang dihosting sendiri; penawaran Cloud terpisah tersedia.',
                ],
            },
        },
        postfast: {
            angle: 'Ruang penerbitan Anda sendiri atau layanan terkelola',
            summary:
                'Bandingkan organisasi proyek, persetujuan tim, akses agen, n8n, dan batas akun dengan produk terhosting di postfa.st.',
            postdotFit: [
                'Jalankan aplikasi dan pilih cara menyimpan datanya dan medianya.',
                'Gunakan kembali kanal antar proyek dan sertakan tujuan manual dalam rencana.',
                'Tambahkan akun, orang, dan proyek tanpa paket yang menghitungnya.',
            ],
            otherFit: [
                'Mulai dengan layanan terkelola dan koneksi platform yang sudah dikonfigurasi.',
                'Wajibkan status Disetujui sebelum penerbitan, dengan izin tim yang dapat disesuaikan.',
                'Gunakan node n8n terverifikasi dengan operasi penerbitan, media, dan analitik.',
            ],
            values: {
                organization: ['Ruang kerja terisolasi untuk akun, kalender, konten, dan anggota.'],
                sharing: ['Setiap ruang kerja memiliki akun dan kontennya sendiri.'],
                manual: ['Belum dikonfirmasi.'],
                people: [
                    'Peran Admin, Editor, dan Client dengan izin per pengguna; peninjau tamu dihitung dalam batas ruang.',
                ],
                review: [
                    'Hanya publikasi yang disetujui yang diterbitkan. Penghalang ini berlaku untuk publikasi yang dibuat oleh orang atau integrasi.',
                ],
                editor: ['Mengimpor desain dari Canva; editor bawaan belum dikonfirmasi.'],
                apps: ['Aplikasi native untuk iOS dan Android.'],
                networks: [
                    'Mengumumkan 11 jaringan, termasuk YouTube, TikTok, Pinterest, Threads, dan Google Business Profile.',
                ],
                languages: ['Belum dikonfirmasi.'],
                agents: ['API REST, MCP, dan konektor terhosting untuk klien AI.'],
                n8n: [
                    'Node terverifikasi untuk n8n Cloud dan n8n yang dihosting sendiri, termasuk publikasi, analitik, dan URL unggahan media.',
                ],
                insights: [
                    'Analitik dan kotak sosial; jangkauan bergantung pada penawaran dan platform.',
                ],
                model: [
                    'Penawaran berlangganan terhosting dengan kuota akun, ruang, pengguna, dan antrean.',
                ],
                hosting: [
                    'Layanan PostFast terkelola; operator tidak menerapkan aplikasi penerbitan.',
                ],
            },
        },
    },
}

export default texts
