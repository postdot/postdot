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
        review: 'Peninjauan draf di Studio, penjadwalan eksplisit, dan penerbitan yang dikontrol oleh izin.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook, dan Instagram; format bervariasi menurut penyedia.',
        languages:
            '21 bahasa antarmuka di Studio, termasuk Arab, Persia, dan Urdu dalam tata letak kanan ke kiri.',
        agents: 'CLI, API HTTP, MCP, dan keterampilan agen yang dapat diinstal.',
        n8n: 'Node komunitas untuk n8n yang dihosting sendiri: daftar proyek dan kanal, buat draf teks, dan baca publikasi.',
        insights:
            'Pengamatan penyedia yang tercatat untuk Bluesky, Mastodon, dan DEV.to; percakapan Bluesky dan Mastodon.',
        model: 'Aplikasi AGPL-3.0-only, tanpa edisi berbayar atau lisensi per kursi.',
        hosting:
            'Satu layanan aplikasi. SQLite atau PostgreSQL; penyimpanan lokal atau kompatibel dengan S3, dipilih secara independen.',
    },
    alternatives: {
        postiz: {
            angle: 'Merencanakan proyek terpisah di sekitar tujuan yang sama',
            summary:
                'Bandingkan akses proyek, penggunaan ulang kanal, penerbitan manual, laporan, dan otomatisasi antara dua perencana bebas.',
            postdotFit: [
                'Gunakan kembali tujuan antar beberapa proyek tanpa menduplikasi koneksinya.',
                'Jadwalkan kiriman manual berdampingan dengan publikasi otomatis.',
                'Beri kolaborator akses terbatas dan gunakan Studio dalam bahasa Inggris, Prancis, Spanyol, Jerman, atau Italia.',
            ],
            otherFit: [
                'Terbitkan ke katalog jaringan yang lebih luas, termasuk YouTube, TikTok, dan Pinterest.',
                'Gunakan tautan pratinjau klien dan analitik akun yang lebih luas.',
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
                networks: [
                    'Mendokumentasikan 34 tujuan, termasuk video, jejaring sosial, komunitas, dan platform penerbitan.',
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
                    'Hosting mandiri menggunakan PostgreSQL, Redis, dan Temporal; Cloud juga tersedia.',
                ],
            },
        },
        mixpost: {
            angle: 'Ruang kerja, bahasa, dan integrasi dalam aplikasi gratis',
            summary:
                'Lihat fitur mana yang termasuk dalam Mixpost Lite, mana yang memerlukan Pro, dan bagaimana Postdot menangani tim, penyedia, dan integrasi.',
            postdotFit: [
                'Gunakan sembilan koneksi penyedia yang terdokumentasi dalam aplikasi gratis yang sama.',
                'Jaga proyek, tujuan bersama, dan kanal manual tetap bersama.',
                'Gunakan empat bahasa Studio serta akses CLI, API, dan MCP tanpa membeli edisi berbayar.',
            ],
            otherFit: [
                'Gunakan alur persetujuan Pro, kotak keterlibatan, dan laporan lanjutan.',
                'Bekerja dengan katalog penyedia dan bahasa antarmuka berbayarnya yang lebih luas.',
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
                networks: [
                    'Halaman Facebook, X, dan Mastodon.',
                    'Katalog lebih luas termasuk Instagram, LinkedIn, YouTube, TikTok, dan Pinterest.',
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
                    'Repositori publik Lite gratis di bawah lisensi MIT.',
                    'Lisensi komersial tunggal; satu tahun pembaruan dan penggunaan abadi dari versi yang dibeli.',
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
                'Kelola ruang kerja, orang, dan peran proyek tanpa kursi perangkat lunak atau tingkatan akun.',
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
