# wa-bot-lowlatency

Bot WhatsApp low-latency berbasis [**@whiskeysockets/baileys**](https://github.com/WhiskeySockets/Baileys) (v7, ESM, Node.js ≥ 20). Fokus pada respons cepat, command yang praktis, dan fitur media yang berguna — termasuk sound sticker, ekstraksi audio stiker, voice note, QR, dan utilitas grup.

> **Peringatan:** Baileys adalah implementasi protokol WhatsApp non-resmi. Penggunaan dapat melanggar Ketentuan Layanan WhatsApp dan akun bisa dibatasi. Gunakan dengan bijak, pakai nomor sendiri, dan hindari spam/broadcast.

## Fitur Utama

- **Low-latency dispatch** - router `Map.get()` O(1), parsing tanpa regex per pesan, dedupe + rate limit berbasis TTL.
- **Login fleksibel** - QR scan atau pairing code, session persisten di `auth_info/`.
- **Auto-reconnect** - backoff + jitter, guard socket lama, deteksi koneksi mati, dan watchdog supervisor.
- **Command lengkap** - status, teks, utilitas, catatan per chat, media, dan admin grup.
- **Media tools** - sticker teks/gambar, sound sticker (`.asticker`), ekstrak audio stiker (`.raudio` vn/audio/doc), voice note (`.ptt`), QR PNG, TikTok download.
- **Sound sticker beta** - patch protobuf lokal untuk `audioStickerMessage`/audio pada sticker, dengan ffmpeg/ffprobe.
- **Observabilitas** - metrik p50/p95 internal, ack WA, reconnect, dan penggunaan memori.

## Persyaratan

- **Node.js ≥ 20**
- **npm**
- **ffmpeg + ffprobe** di PATH (wajib untuk `.asticker`, `.ptt`, `.raudio` mode tertentu, dan pemrosesan media audio/video)

Cek cepat:

```bash
node -v
ffmpeg -version | head -1
ffprobe -version | head -1
```

## Instalasi

```bash
git clone https://github.com/Ikyletwar/wa-bot-lowlatency.git
cd wa-bot-lowlatency
npm install
```

## Menjalankan Bot

### Mode QR (default)

```bash
npm start
```

Lalu scan QR di WhatsApp: **Perangkat tertaut** → **Tautkan perangkat**.

### Mode Pairing Code

```bash
npm run pair -- 6281234567890
# atau
PAIR_PHONE=6281234567890 npm start -- --pair
# custom pairing code 8 karakter (opsional)
node index.js --pair -n 6281234567890 --code AB12CD34
```

Nomor wajib format **digit + kode negara**, tanpa `+`, spasi, atau `-`.

Di WhatsApp: **Setelan → Perangkat tertaut → Tautkan dengan nomor telepon**.

Jika pairing gagal, bot dapat fallback ke QR.

## Menjalankan Permanen (Lokal)

Tidak ada hosting gratis yang benar-benar always-on dan nyaman untuk bot Baileys. Opsi paling realistis: jalankan di komputer sendiri dengan supervisor bawaan.

```bash
bash scripts/wa-bot-control.sh install   # pasang env + cron @reboot + watchdog 1 menit
bash scripts/wa-bot-control.sh start     # aktifkan sekarang
bash scripts/wa-bot-control.sh status    # cek status guard/bot
bash scripts/wa-bot-control.sh stop      # hentikan; cron tidak menyalakan ulang
```

Catatan operasional:

- Auto-start saat boot (cron) setelah jeda singkat untuk menunggu jaringan.
- Watchdog restart jika process mati atau socket tidak sehat.
- Lock `flock` mencegah dua proses memakai `auth_info/` yang sama.
- **Tidak menghapus `auth_info/`** otomatis saat error.
- Jika WhatsApp logout (`401`/`440`), login ulang manual diperlukan.
- Batas nyata: komputer mati/sleep/internet putus = bot ikut mati.

Log: `~/.local/state/wa-bot/wa-bot.log`  
Symlink: `/tmp/opencode/wa-bot-live.log`

## Cara Pakai

Bot hanya merespons pesan yang **diawali prefix** (default: `.`). Pesan tanpa prefix diabaikan.

Contoh:

```text
.ping
.help media
.sticker halo dunia
.raudio audio   (reply stiker audio)
.ptt 15         (reply audio/video)
```

Di grup, bot tidak perlu di-mention selama pesan memakai prefix.

## Daftar Perintah

### 📊 Info & Status

| Perintah | Fungsi |
|---|---|
| `.help [kategori\|perintah\|all]` | Bantuan terstruktur |
| `.ping` | Latensi internal + uptime |
| `.stats` | p50/p95 internal, ack WA, reconnect |
| `.info` | Versi bot/node dan JID bot |
| `.mem` | Pemakaian heap/rss/ext + batas heap |
| `.id` | JID chat dan pengirim |
| `.uptime` | Uptime proses |
| `.time` | Waktu WIB |
| `.date` | Tanggal WIB |
| `.alive` | Cek bot hidup + latensi |
| `.tagall [pesan]` | Tag semua member grup |
| `.kick @mention\|reply` | Kick member grup (admin only, bot harus admin) |

### ✍️ Teks

| Perintah | Fungsi |
|---|---|
| `.echo <teks>` | Balas teks |
| `.upper <teks>` | Ubah ke huruf besar |
| `.lower <teks>` | Ubah ke huruf kecil |
| `.reverse <teks>` | Balik urutan teks |
| `.count <teks>` | Hitung karakter/kata/byte |
| `.slug <teks>` | Ubah teks ke slug |

### 🧰 Utilitas

| Perintah | Fungsi |
|---|---|
| `.calc <ekspresi>` | Kalkulator aman (`+ - * / % ()`) |
| `.random [min] [max]` | Bilangan acak |
| `.pick <a> <b> ...` | Pilih acak dari daftar |
| `.coin` | Lempar koin |
| `.uuid` | UUID acak |
| `.quote` | Kutipan acak |
| `.b64 <teks>` | Encode base64 |
| `.unb64 <base64>` | Decode base64 |
| `.sha256 <teks>` | Hash SHA-256 |

### 🗒️ Catatan (per chat)

| Perintah | Fungsi |
|---|---|
| `.save <key> <teks>` | Simpan catatan |
| `.get <key>` | Ambil catatan |
| `.del <key>` | Hapus catatan |
| `.notes` | Daftar catatan |

### 🎨 Media

| Perintah | Fungsi |
|---|---|
| `.sticker <teks>` | Teks → sticker WebP 512×512 |
| `.sticker` (caption/reply gambar) | Gambar → sticker WebP 512×512 |
| `.rsticker` (reply gambar/sticker) | Ubah ke gambar PNG |
| `.qr <url>` | URL → QR PNG |
| `.td <link>` | Download video TikTok |
| `.asticker [mulai] [durasi]` | Sound sticker dari audio/video/gambar+voice (beta) |
| `.raudio [vn\|audio\|doc]` | Ekstrak audio dari stiker audio |
| `.ptt [mulai] [durasi]` | Audio/video → voice note WhatsApp (`ptt:true`) |

> Untuk daftar paling akurat dan contoh terbaru, gunakan `.help` langsung di bot.

## Fitur Media Unggulan

### `.raudio` - Ekstrak Audio dari Stiker Audio

Reply stiker audio, lalu:

```text
.raudio        # voice note (default)
.raudio vn     # voice note (ptt:true)
.raudio audio  # audio biasa (ptt:false)
.raudio doc    # dokumen/file audio
```

Catatan:
- Quote WhatsApp sering tidak membawa audio stiker; bot memakai cache in-memory 24 jam (maks 500 entri).
- Cache hilang saat restart.
- Jika audio tidak ada di quote/cache, reply stiker aslinya lalu jalankan ulang.

### `.asticker` - Sound Sticker (Beta)

Sound sticker tetap `stickerMessage` WebP dengan audio OGG/Opus disisipkan di dalamnya (bukan pesan video biasa).

Contoh:

```text
.asticker           # reply audio/video
.asticker 10        # 10 detik dari awal
.asticker 1:30 10   # mulai 1:30, ambil 10 detik
```

Bisa juga kirim gambar dengan caption `.asticker` sambil reply voice note: gambar jadi visual, audio dari voice note.

Batasan:
- Audio maks 10 detik, video maks 30 detik
- Audio hasil ≤ 900 KB, sticker animasi ≤ 500 KB
- Membutuhkan `ffmpeg`/`ffprobe`
- Fitur beta WhatsApp; klien lama mungkin tidak bisa memutar suara

### `.ptt` - Voice Note

```text
.ptt           # dari awal, maks 60 detik
.ptt 15        # 15 detik dari awal
.ptt 1:30 15   # mulai 1:30, ambil 15 detik
```

Output adalah voice note WhatsApp asli (`ptt:true`) dengan waveform.

## Konfigurasi Environment

| Env | Default | Keterangan |
|---|---|---|
| `PAIR_PHONE` / `PHONE_NUMBER` | - | Nomor pairing, digit + kode negara |
| `PAIR_CODE` | - | Custom pairing code, tepat 8 alfanumerik |
| `PAIR` | `0` | `1` untuk mode pairing |
| `AUTH_DIR` | `./auth_info` | Folder session WhatsApp |
| `QR_FILE` | - | Simpan payload QR mentah ke file |
| `BOT_PREFIX` | `.` | Prefix command |
| `LOG_LEVEL` | `info` | Log aplikasi |
| `BAILEYS_LOG_LEVEL` | `warn` | Log internal Baileys |
| `RATE_MAX` | `12` | Maks pesan per JID per window |
| `RATE_WINDOW_MS` | `10000` | Window rate limit (ms) |
| `METRICS_INTERVAL_MS` | `30000` | Interval log metrik (ms) |
| `FFMPEG_TIMEOUT_MS` | `60000` | Timeout proses ffmpeg/ffprobe (ms) |
| `NOTIFY_TIMEOUT_MS` | `240000` | Paksa reconnect jika tidak ada event notify |

## Arsitektur Singkat

```text
.
├── index.js                 # Entry point
├── config.js                # Konfigurasi env
├── src/
│   ├── socket.js            # Koneksi Baileys, reconnect, event wiring
│   ├── router.js            # Parser + dispatch command O(1)
│   ├── commands.js          # Implementasi command
│   ├── help.js              # Help/menu terstruktur
│   ├── media.js             # Sticker/QR/image helpers
│   ├── sound-sticker.js     # Sound sticker, audio extraction, ffmpeg pipeline
│   ├── helpers.js           # Utilitas umum & normalisasi identitas
│   ├── state.js             # TTL map, message store, dedupe helpers
│   └── metrics.js           # Metrik latensi/ack/reconnect
├── scripts/
│   └── wa-bot-control.sh    # Guard/watchdog/start/stop/status
└── test/                    # node:test
```

## Keamanan & Privasi

- **Jangan commit `auth_info/`**. Folder ini berisi kredensial sesi WhatsApp.
- **Jangan commit `.env`** atau token/secret apa pun.
- `.gitignore` sudah dikonfigurasi untuk mengabaikan session, log, node_modules, dan artefak lokal.
- Jika session bocor/akun aneh, logout semua perangkat tertaut dari WhatsApp dan login ulang dengan session baru.

## Verifikasi / Testing

```bash
npm run verify
```

Perintah ini menjalankan:

- `npm run check` - `node --check` untuk file utama, src, dan test
- `npm test` - unit test (`node --test`)

Test tidak membutuhkan koneksi WhatsApp aktif. Test ffmpeg akan menyesuaikan jika binary tidak tersedia.

## Troubleshooting

- **Pairing code tidak muncul** - pastikan nomor format benar (digit + kode negara), belum terdaftar, dan tidak request berulang terlalu cepat.
- **Loop reconnect** - cek log `code`: `401` = logout (hapus `auth_info/` lalu login ulang), `440` = sesi diganti perangkat lain, `515` = restart normal.
- **Error dekripsi/session rusak** - hentikan bot, hapus `auth_info/`, lalu login ulang.
- **`.asticker`/`.ptt` gagal** - pastikan `ffmpeg` dan `ffprobe` terpasang dan ada di PATH.
- **Bot tidak merespons di grup** - pastikan pesan diawali prefix (`.`), bot online, dan bukan pesan lama sebelum aktivasi.
- **`.kick` gagal** - bot harus admin, pengirim harus admin, dan target valid. Grup LID/PN sudah ditangani dengan pencocokan identitas.

## Kontribusi

Pull request dan issue dipersilakan. Untuk perubahan perilaku command, sertakan:

- deskripsi masalah/fitur,
- perubahan yang dibuat,
- hasil `npm run verify`,
- catatan dampak (jika menyentuh auth/session/media/grup).

## Lisensi

Belum ada file lisensi khusus di repo ini. Gunakan dengan tanggung jawab dan perhatikan ToS WhatsApp.
