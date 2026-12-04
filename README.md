# wa-bot-lowlatency

[English](#english) | [Bahasa Indonesia](#bahasa-indonesia)

A low-latency WhatsApp bot built on [**@whiskeysockets/baileys**](https://github.com/WhiskeySockets/Baileys) (v7, ESM, Node.js ≥ 20). Fast command dispatch, practical media tools, and group admin utilities.

> **Warning:** Baileys is an unofficial WhatsApp protocol implementation. Usage may violate WhatsApp Terms of Service and your account may be restricted. Use responsibly, use your own number, and avoid spam/broadcasting.

---

## English

### Features

- **Low-latency dispatch** - O(1) `Map.get()` router, no per-message regex parsing, TTL-based dedupe and rate limiting.
- **Flexible login** - QR scan or pairing code, persistent session in `auth_info/`.
- **Auto-reconnect** - backoff + jitter, stale socket guard, dead-connection detection, and supervisor watchdog.
- **Rich commands** - status, text, utilities, per-chat notes, media, and group admin tools.
- **Media tools** - text/image stickers, sound stickers (`.asticker`), audio extraction from audio stickers (`.raudio` vn/audio/doc), voice notes (`.ptt`), QR PNG, TikTok download.
- **Sound sticker beta** - local protobuf patch for `audioStickerMessage` / sticker audio, powered by ffmpeg/ffprobe.
- **Observability** - p50/p95 internal latency, WhatsApp ack latency, reconnects, and memory usage.

### Requirements

- **Node.js ≥ 20**
- **npm**
- **ffmpeg + ffprobe** in PATH (required for `.asticker`, `.ptt`, and some audio/video media processing)

Quick check:

```bash
node -v
ffmpeg -version | head -1
ffprobe -version | head -1
```

### Installation

```bash
git clone https://github.com/Ikyletwar/wa-bot-lowlatency.git
cd wa-bot-lowlatency
npm install
```

### Running the Bot

#### QR Mode (default)

```bash
npm start
```

Scan the QR in WhatsApp: **Linked devices** → **Link a device**.

#### Pairing Code Mode

```bash
npm run pair -- 6281234567890
# or
PAIR_PHONE=6281234567890 npm start -- --pair
# optional custom 8-character pairing code
node index.js --pair -n 6281234567890 --code AB12CD34
```

The phone number must be **country code + digits only**, without `+`, spaces, or `-`.

In WhatsApp: **Settings → Linked devices → Link with phone number**.

If pairing fails, the bot can fall back to QR.

### Run Permanently (Local Machine)

There is no truly always-on free hosting that fits Baileys well. The realistic option is running it on your own machine with the included supervisor.

```bash
bash scripts/wa-bot-control.sh install   # install env + cron @reboot + 1-min watchdog
bash scripts/wa-bot-control.sh start     # start now
bash scripts/wa-bot-control.sh status    # check guard/bot status
bash scripts/wa-bot-control.sh stop      # stop; cron will not restart until start
```

Operational notes:

- Auto-starts on boot (cron) after a short network delay.
- Watchdog restarts if the process dies or the socket becomes unhealthy.
- `flock` lock prevents two processes from using the same `auth_info/`.
- **Does not automatically delete `auth_info/`** on errors.
- If WhatsApp logs out (`401`/`440`), manual re-login is required.
- Real limitation: if the computer sleeps/shuts down or internet drops, the bot goes down.

Log: `~/.local/state/wa-bot/wa-bot.log`  
Symlink: `/tmp/opencode/wa-bot-live.log`

### Usage

The bot only responds to messages that **start with the prefix** (default: `.`). Messages without the prefix are ignored.

Examples:

```text
.ping
.help media
.sticker hello world
.raudio audio   (reply to an audio sticker)
.ptt 15         (reply to audio/video)
```

In groups, the bot does not need to be mentioned as long as the message uses the prefix.

### Commands

#### 📊 Info & Status

| Command | Description |
|---|---|
| `.help [category\|command\|all]` | Structured help menu |
| `.ping` | Internal latency + uptime |
| `.stats` | p50/p95 internal, WA ack, reconnects |
| `.info` | Bot/node version and bot JID |
| `.mem` | Heap/rss/ext memory usage + heap limit |
| `.id` | Chat and sender JID |
| `.uptime` | Process uptime |
| `.time` | Current WIB time |
| `.date` | Current WIB date |
| `.alive` | Alive check + latency |
| `.tagall [message]` | Mention all group members |
| `.kick @mention\|reply` | Kick a group member (admin only, bot must be admin) |

#### ✍️ Text

| Command | Description |
|---|---|
| `.echo <text>` | Echo text back |
| `.upper <text>` | Convert to uppercase |
| `.lower <text>` | Convert to lowercase |
| `.reverse <text>` | Reverse text |
| `.count <text>` | Count characters/words/bytes |
| `.slug <text>` | Convert text to slug |

#### 🧰 Utilities

| Command | Description |
|---|---|
| `.calc <expression>` | Safe calculator (`+ - * / % ()`) |
| `.random [min] [max]` | Random number |
| `.pick <a> <b> ...` | Pick randomly from a list |
| `.coin` | Coin flip |
| `.uuid` | Random UUID |
| `.quote` | Random quote |
| `.b64 <text>` | Base64 encode |
| `.unb64 <base64>` | Base64 decode |
| `.sha256 <text>` | SHA-256 hash |

#### 🗒️ Notes (per chat)

| Command | Description |
|---|---|
| `.save <key> <text>` | Save a note |
| `.get <key>` | Get a note |
| `.del <key>` | Delete a note |
| `.notes` | List notes |

#### 🎨 Media

| Command | Description |
|---|---|
| `.sticker <text>` | Text → 512×512 WebP sticker |
| `.sticker` (caption/reply image) | Image → 512×512 WebP sticker |
| `.rsticker` (reply image/sticker) | Convert to PNG image |
| `.qr <url>` | URL → QR PNG |
| `.td <link>` | Download TikTok video |
| `.asticker [start] [duration]` | Sound sticker from audio/video/image+voice (beta) |
| `.raudio [vn\|audio\|doc]` | Extract audio from an audio sticker |
| `.ptt [start] [duration]` | Audio/video → WhatsApp voice note (`ptt:true`) |

> For the most accurate, up-to-date help and examples, use `.help` directly in the bot.

### Featured Media Commands

#### `.raudio` - Extract Audio from Audio Sticker

Reply to an audio sticker, then:

```text
.raudio        # voice note (default)
.raudio vn     # voice note (ptt:true)
.raudio audio  # regular audio (ptt:false)
.raudio doc    # audio file/document
```

Notes:
- WhatsApp quotes often don't include the sticker audio; the bot uses a 24-hour in-memory cache (max 500 entries).
- Cache is lost on restart.
- If audio is missing from quote/cache, reply to the original sticker and try again.

#### `.asticker` - Sound Sticker (Beta)

A sound sticker is still a WebP `stickerMessage` with OGG/Opus audio embedded inside it (not a regular video message).

Examples:

```text
.asticker           # reply to audio/video
.asticker 10        # 10 seconds from start
.asticker 1:30 10   # start at 1:30, take 10 seconds
```

You can also send an image with `.asticker` caption while replying to a voice note: the image becomes the visual, the voice note becomes the audio.

Limits:
- Audio max 10s, video max 30s
- Output audio ≤ 900 KB, animated sticker ≤ 500 KB
- Requires `ffmpeg`/`ffprobe`
- WhatsApp beta feature; older clients may not play the sound

#### `.ptt` - Voice Note

```text
.ptt           # from start, max 60s
.ptt 15        # 15 seconds from start
.ptt 1:30 15   # start at 1:30, take 15 seconds
```

Output is a native WhatsApp voice note (`ptt:true`) with waveform.

### Environment Configuration

| Env | Default | Description |
|---|---|---|
| `PAIR_PHONE` / `PHONE_NUMBER` | - | Pairing phone number, country code + digits |
| `PAIR_CODE` | - | Custom pairing code, exactly 8 alphanumerics |
| `PAIR` | `0` | `1` to enable pairing mode |
| `AUTH_DIR` | `./auth_info` | WhatsApp session directory |
| `QR_FILE` | - | Save raw QR payload to file |
| `BOT_PREFIX` | `.` | Command prefix |
| `LOG_LEVEL` | `info` | App log level |
| `BAILEYS_LOG_LEVEL` | `warn` | Baileys internal log level |
| `RATE_MAX` | `12` | Max messages per JID per window |
| `RATE_WINDOW_MS` | `10000` | Rate limit window (ms) |
| `METRICS_INTERVAL_MS` | `30000` | Metrics log interval (ms) |
| `FFMPEG_TIMEOUT_MS` | `60000` | ffmpeg/ffprobe process timeout (ms) |
| `NOTIFY_TIMEOUT_MS` | `240000` | Force reconnect if no notify events |

### Project Structure

```text
.
├── index.js                 # Entry point
├── config.js                # Env config
├── src/
│   ├── socket.js            # Baileys connection, reconnect, event wiring
│   ├── router.js            # O(1) command parser + dispatcher
│   ├── commands.js          # Command implementations
│   ├── help.js              # Structured help/menu
│   ├── media.js             # Sticker/QR/image helpers
│   ├── sound-sticker.js     # Sound sticker, audio extraction, ffmpeg pipeline
│   ├── helpers.js           # Shared utilities & identity normalization
│   ├── state.js             # TTL map, message store, dedupe helpers
│   └── metrics.js           # Latency/ack/reconnect metrics
├── scripts/
│   └── wa-bot-control.sh    # Guard/watchdog/start/stop/status
└── test/                    # node:test
```

### Security & Privacy

- **Never commit `auth_info/`**. It contains WhatsApp session credentials.
- **Never commit `.env`** or any tokens/secrets.
- `.gitignore` is configured to ignore session, logs, node_modules, and local artifacts.
- If a session leaks or behaves oddly, log out all linked devices from WhatsApp and re-login with a fresh session.

### Verification / Testing

```bash
npm run verify
```

This runs:

- `npm run check` - `node --check` for main/src/test files
- `npm test` - unit tests (`node --test`)

Tests do not require an active WhatsApp connection. ffmpeg-related tests adapt when binaries are unavailable.

### Troubleshooting

- **Pairing code doesn't appear** - ensure the number format is correct (country code + digits), not already registered, and don't request repeatedly too fast.
- **Reconnect loop** - check log `code`: `401` = logged out (delete `auth_info/` and re-login), `440` = session replaced by another device, `515` = normal restart.
- **Decryption/session corruption** - stop bot, delete `auth_info/`, and re-login.
- **`.asticker`/`.ptt` fails** - ensure `ffmpeg` and `ffprobe` are installed and in PATH.
- **Bot doesn't respond in groups** - make sure the message starts with the prefix (`.`), bot is online, and it's not an old pre-activation message.
- **`.kick` fails** - bot must be admin, sender must be admin, and target must be valid. LID/PN group identity matching is handled.

### Contributing

Pull requests and issues are welcome. For command behavior changes, please include:

- problem/feature description,
- what changed,
- `npm run verify` result,
- impact notes (especially if touching auth/session/media/group behavior).

### License

This project is licensed under the [MIT License](./LICENSE).

---

## Bahasa Indonesia

### Fitur

- **Dispatch low-latency** - router `Map.get()` O(1), tanpa parsing regex per pesan, dedupe dan rate limit berbasis TTL.
- **Login fleksibel** - QR scan atau pairing code, sesi persisten di `auth_info/`.
- **Auto-reconnect** - backoff + jitter, guard socket lama, deteksi koneksi mati, dan watchdog supervisor.
- **Command lengkap** - status, teks, utilitas, catatan per chat, media, dan admin grup.
- **Media tools** - sticker teks/gambar, sound sticker (`.asticker`), ekstrak audio dari stiker audio (`.raudio` vn/audio/doc), voice note (`.ptt`), QR PNG, download TikTok.
- **Sound sticker beta** - patch protobuf lokal untuk `audioStickerMessage` / audio pada sticker, diproses dengan ffmpeg/ffprobe.
- **Observabilitas** - p50/p95 latensi internal, latensi ack WhatsApp, reconnect, dan penggunaan memori.

### Persyaratan

- **Node.js ≥ 20**
- **npm**
- **ffmpeg + ffprobe** di PATH (wajib untuk `.asticker`, `.ptt`, dan pemrosesan media audio/video tertentu)

Cek cepat:

```bash
node -v
ffmpeg -version | head -1
ffprobe -version | head -1
```

### Instalasi

```bash
git clone https://github.com/Ikyletwar/wa-bot-lowlatency.git
cd wa-bot-lowlatency
npm install
```

### Menjalankan Bot

#### Mode QR (default)

```bash
npm start
```

Scan QR di WhatsApp: **Perangkat tertaut** → **Tautkan perangkat**.

#### Mode Pairing Code

```bash
npm run pair -- 6281234567890
# atau
PAIR_PHONE=6281234567890 npm start -- --pair
# custom pairing code 8 karakter (opsional)
node index.js --pair -n 6281234567890 --code AB12CD34
```

Nomor wajib format **kode negara + digit saja**, tanpa `+`, spasi, atau `-`.

Di WhatsApp: **Setelan → Perangkat tertaut → Tautkan dengan nomor telepon**.

Jika pairing gagal, bot dapat fallback ke QR.

### Menjalankan Permanen (Komputer Lokal)

Tidak ada hosting gratis yang benar-benar always-on dan cocok untuk Baileys. Opsi paling realistis adalah menjalankan di komputer sendiri dengan supervisor bawaan.

```bash
bash scripts/wa-bot-control.sh install   # pasang env + cron @reboot + watchdog 1 menit
bash scripts/wa-bot-control.sh start     # aktifkan sekarang
bash scripts/wa-bot-control.sh status    # cek status guard/bot
bash scripts/wa-bot-control.sh stop      # hentikan; cron tidak menyalakan ulang sampai start
```

Catatan operasional:

- Auto-start saat boot (cron) setelah jeda singkat untuk menunggu jaringan.
- Watchdog restart jika process mati atau socket tidak sehat.
- Lock `flock` mencegah dua proses memakai `auth_info/` yang sama.
- **Tidak menghapus `auth_info/`** otomatis saat error.
- Jika WhatsApp logout (`401`/`440`), login ulang manual diperlukan.
- Batas nyata: komputer sleep/mati atau internet putus = bot ikut mati.

Log: `~/.local/state/wa-bot/wa-bot.log`  
Symlink: `/tmp/opencode/wa-bot-live.log`

### Cara Pakai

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

### Daftar Perintah

#### 📊 Info & Status

| Perintah | Fungsi |
|---|---|
| `.help [kategori\|perintah\|all]` | Menu bantuan terstruktur |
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

#### ✍️ Teks

| Perintah | Fungsi |
|---|---|
| `.echo <teks>` | Balas teks |
| `.upper <teks>` | Ubah ke huruf besar |
| `.lower <teks>` | Ubah ke huruf kecil |
| `.reverse <teks>` | Balik urutan teks |
| `.count <teks>` | Hitung karakter/kata/byte |
| `.slug <teks>` | Ubah teks ke slug |

#### 🧰 Utilitas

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

#### 🗒️ Catatan (per chat)

| Perintah | Fungsi |
|---|---|
| `.save <key> <teks>` | Simpan catatan |
| `.get <key>` | Ambil catatan |
| `.del <key>` | Hapus catatan |
| `.notes` | Daftar catatan |

#### 🎨 Media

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

> Untuk bantuan dan contoh paling akurat, gunakan `.help` langsung di bot.

### Fitur Media Unggulan

#### `.raudio` - Ekstrak Audio dari Stiker Audio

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

#### `.asticker` - Sound Sticker (Beta)

Sound sticker tetap `stickerMessage` WebP dengan audio OGG/Opus disisipkan di dalamnya (bukan pesan video biasa).

Contoh:

```text
.asticker           # reply audio/video
.asticker 10        # 10 detik dari awal
.asticker 1:30 10   # mulai 1:30, ambil 10 detik
```

Kamu juga bisa kirim gambar dengan caption `.asticker` sambil reply voice note: gambar jadi visual, voice note jadi audio.

Batasan:
- Audio maks 10 detik, video maks 30 detik
- Audio hasil ≤ 900 KB, sticker animasi ≤ 500 KB
- Membutuhkan `ffmpeg`/`ffprobe`
- Fitur beta WhatsApp; klien lama mungkin tidak bisa memutar suara

#### `.ptt` - Voice Note

```text
.ptt           # dari awal, maks 60 detik
.ptt 15        # 15 detik dari awal
.ptt 1:30 15   # mulai 1:30, ambil 15 detik
```

Output adalah voice note WhatsApp asli (`ptt:true`) dengan waveform.

### Konfigurasi Environment

| Env | Default | Keterangan |
|---|---|---|
| `PAIR_PHONE` / `PHONE_NUMBER` | - | Nomor pairing, kode negara + digit |
| `PAIR_CODE` | - | Custom pairing code, tepat 8 alfanumerik |
| `PAIR` | `0` | `1` untuk mode pairing |
| `AUTH_DIR` | `./auth_info` | Folder sesi WhatsApp |
| `QR_FILE` | - | Simpan payload QR mentah ke file |
| `BOT_PREFIX` | `.` | Prefix command |
| `LOG_LEVEL` | `info` | Level log aplikasi |
| `BAILEYS_LOG_LEVEL` | `warn` | Level log internal Baileys |
| `RATE_MAX` | `12` | Maks pesan per JID per window |
| `RATE_WINDOW_MS` | `10000` | Window rate limit (ms) |
| `METRICS_INTERVAL_MS` | `30000` | Interval log metrik (ms) |
| `FFMPEG_TIMEOUT_MS` | `60000` | Timeout proses ffmpeg/ffprobe (ms) |
| `NOTIFY_TIMEOUT_MS` | `240000` | Paksa reconnect jika tidak ada event notify |

### Struktur Proyek

```text
.
├── index.js                 # Entry point
├── config.js                # Konfigurasi env
├── src/
│   ├── socket.js            # Koneksi Baileys, reconnect, event wiring
│   ├── router.js            # Parser + dispatch command O(1)
│   ├── commands.js          # Implementasi command
│   ├── help.js              # Help/menu terstruktur
│   ├── media.js             # Helper sticker/QR/image
│   ├── sound-sticker.js     # Sound sticker, ekstraksi audio, pipeline ffmpeg
│   ├── helpers.js           # Utilitas bersama & normalisasi identitas
│   ├── state.js             # TTL map, message store, dedupe helpers
│   └── metrics.js           # Metrik latensi/ack/reconnect
├── scripts/
│   └── wa-bot-control.sh    # Guard/watchdog/start/stop/status
└── test/                    # node:test
```

### Keamanan & Privasi

- **Jangan pernah commit `auth_info/`**. Folder ini berisi kredensial sesi WhatsApp.
- **Jangan commit `.env`** atau token/secret apa pun.
- `.gitignore` sudah dikonfigurasi untuk mengabaikan sesi, log, node_modules, dan artefak lokal.
- Jika sesi bocor atau perilaku aneh, logout semua perangkat tertaut dari WhatsApp dan login ulang dengan sesi baru.

### Verifikasi / Testing

```bash
npm run verify
```

Perintah ini menjalankan:

- `npm run check` - `node --check` untuk file utama/src/test
- `npm test` - unit test (`node --test`)

Test tidak membutuhkan koneksi WhatsApp aktif. Test terkait ffmpeg akan menyesuaikan jika binary tidak tersedia.

### Troubleshooting

- **Pairing code tidak muncul** - pastikan format nomor benar (kode negara + digit), belum terdaftar, dan jangan request berulang terlalu cepat.
- **Loop reconnect** - cek log `code`: `401` = logout (hapus `auth_info/` lalu login ulang), `440` = sesi diganti perangkat lain, `515` = restart normal.
- **Error dekripsi/session rusak** - hentikan bot, hapus `auth_info/`, lalu login ulang.
- **`.asticker`/`.ptt` gagal** - pastikan `ffmpeg` dan `ffprobe` terpasang dan ada di PATH.
- **Bot tidak merespons di grup** - pastikan pesan diawali prefix (`.`), bot online, dan bukan pesan lama sebelum aktivasi.
- **`.kick` gagal** - bot harus admin, pengirim harus admin, dan target valid. Pencocokan identitas LID/PN grup sudah ditangani.

### Kontribusi

Pull request dan issue dipersilakan. Untuk perubahan perilaku command, sertakan:

- deskripsi masalah/fitur,
- apa yang diubah,
- hasil `npm run verify`,
- catatan dampak (terutama jika menyentuh auth/session/media/perilaku grup).

### Lisensi

Proyek ini dilisensikan di bawah [MIT License](./LICENSE).
