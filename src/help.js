const CATEGORIES = [
  { id: 'status', emoji: '📊', title: 'INFO & STATUS', description: 'Status bot, latensi, identitas, dan waktu.' },
  { id: 'teks', emoji: '✍️', title: 'TEKS', description: 'Transformasi dan analisis teks.' },
  { id: 'util', emoji: '🧰', title: 'UTILITAS', description: 'Kalkulator, acak, encoding, dan hash.' },
  { id: 'catatan', emoji: '🗒️', title: 'CATATAN', description: 'Catatan cepat per chat.' },
  { id: 'media', emoji: '🎨', title: 'MEDIA', description: 'Sticker, QR, sound sticker, dan voice note.' },
]

const COMMANDS = [
  { name: 'help', category: 'status', aliases: ['h', 'menu'], usage: '[kategori|perintah|all]', desc: 'menu bantuan terstruktur', notes: ['Tanpa argumen: menu kategori.', 'Gunakan all untuk seluruh perintah.'], examples: ['help', 'help media', 'help sticker'] },
  { name: 'ping', category: 'status', aliases: ['p'], usage: '', desc: 'latensi internal + uptime', examples: ['ping'] },
  { name: 'stats', category: 'status', usage: '', desc: 'p50/p95, ack, reconnect', examples: ['stats'] },
  { name: 'info', category: 'status', usage: '', desc: 'versi bot/node, JID bot', examples: ['info'] },
  { name: 'mem', category: 'status', aliases: ['m'], usage: '', desc: 'pemakaian RAM heap/rss', examples: ['mem'] },
  { name: 'id', category: 'status', usage: '', desc: 'JID chat dan pengirim', examples: ['id'] },
  { name: 'tagall', category: 'status', usage: '[pesan]', desc: 'tag semua member grup', notes: ['Hanya bisa dipakai di grup.'], examples: ['tagall', 'tagall halo semua'] },
  { name: 'kick', category: 'status', usage: '@mention|reply', desc: 'kick member dari grup', notes: ['Hanya bisa dipakai di grup.', 'Hanya admin grup.', 'Bot harus admin.'], examples: ['kick @628xxx', 'kick (reply pesan target)'] },
  { name: 'uptime', category: 'status', aliases: ['up'], usage: '', desc: 'uptime proses', examples: ['uptime'] },
  { name: 'time', category: 'status', usage: '', desc: 'waktu WIB', examples: ['time'] },
  { name: 'date', category: 'status', usage: '', desc: 'tanggal WIB', examples: ['date'] },
  { name: 'alive', category: 'status', usage: '', desc: 'cek bot hidup + latensi', examples: ['alive'] },
  { name: 'echo', category: 'teks', aliases: ['e'], usage: '<teks>', desc: 'balas teks', examples: ['echo halo'] },
  { name: 'upper', category: 'teks', usage: '<teks>', desc: 'ubah ke huruf besar', examples: ['upper halo'] },
  { name: 'lower', category: 'teks', usage: '<teks>', desc: 'ubah ke huruf kecil', examples: ['lower HALO'] },
  { name: 'reverse', category: 'teks', usage: '<teks>', desc: 'balik urutan teks', examples: ['reverse abc'] },
  { name: 'count', category: 'teks', usage: '<teks>', desc: 'hitung karakter/kata/byte', examples: ['count halo dunia'] },
  { name: 'slug', category: 'teks', usage: '<teks>', desc: 'ubah teks ke slug', examples: ['slug Halo Dunia!'] },
  { name: 'calc', category: 'util', usage: '<ekspresi>', desc: 'kalkulator aman', notes: ['Mendukung + - * / % dan tanda kurung.'], examples: ['calc (12+3)*4'] },
  { name: 'random', category: 'util', aliases: ['rand'], usage: '[min] [max]', desc: 'bilangan acak', notes: ['Rentang maksimal 1.000.000.'], examples: ['random 1 100'] },
  { name: 'pick', category: 'util', usage: '<a> <b> ...', desc: 'pilih acak dari daftar', examples: ['pick apel jeruk mangga'] },
  { name: 'coin', category: 'util', usage: '', desc: 'lempar koin', examples: ['coin'] },
  { name: 'uuid', category: 'util', usage: '', desc: 'UUID acak', examples: ['uuid'] },
  { name: 'quote', category: 'util', usage: '', desc: 'kutipan acak', examples: ['quote'] },
  { name: 'b64', category: 'util', aliases: ['base64'], usage: '<teks>', desc: 'encode base64', examples: ['b64 halo'] },
  { name: 'unb64', category: 'util', usage: '<base64>', desc: 'decode base64', examples: ['unb64 aGVsbG8='] },
  { name: 'sha256', category: 'util', usage: '<teks>', desc: 'hash SHA-256', examples: ['sha256 halo'] },
  { name: 'save', category: 'catatan', usage: '<key> <teks>', desc: 'simpan catatan per chat', notes: ['Catatan disimpan terpisah untuk setiap chat.'], examples: ['save beli susu'] },
  { name: 'get', category: 'catatan', usage: '<key>', desc: 'baca catatan', notes: ['Key tidak peka huruf besar/kecil.'], examples: ['get beli'] },
  { name: 'del', category: 'catatan', usage: '<key>', desc: 'hapus catatan', examples: ['del beli'] },
  { name: 'notes', category: 'catatan', usage: '', desc: 'daftar catatan', notes: ['Hanya menampilkan catatan di chat ini.'], examples: ['notes'] },
  { name: 'sticker', category: 'media', aliases: ['s'], usage: '<teks|gambar>', desc: 'sticker dari teks atau gambar', notes: ['Mode teks: tulis teks setelah command.', 'Mode gambar: kirim/reply gambar dengan caption command ini.', 'Teks panjang otomatis dibungkus agar tidak keluar border.'], examples: ['sticker halo dunia'] },
  { name: 'rsticker', category: 'media', aliases: ['S'], usage: '', desc: 'gambar PNG dari gambar yang di-reply', notes: ['Reply gambar/sticker lalu kirim .rsticker untuk mengubahnya menjadi gambar.', 'Atau kirim gambar sendirian dengan caption .rsticker.', 'Output: gambar PNG (bisa diunduh), bukan sticker WhatsApp.'], examples: ['rsticker'] },
  { name: 'raudio', category: 'media', aliases: ['ra', 'extractaudio'], usage: '[vn|audio|doc]', desc: 'ekstrak audio dari stiker audio', notes: ['Reply stiker audio lalu kirim .raudio.', 'Tanpa argumen: voice note (ptt).', 'vn = voice note, audio = audio biasa, doc = file audio.', 'Quote WhatsApp sering tidak membawa audio; bot memakai cache 24 jam dari pesan aslinya.'], examples: ['raudio', 'raudio audio', 'raudio doc'] },

  { name: 'qr', category: 'media', aliases: ['qrcode'], usage: '<url>', desc: 'QR PNG dari URL', examples: ['qr https://contoh.com'] },
  { name: 'td', category: 'media', aliases: ['tiktok', 'tt', 'tiktokdl'], usage: '<link>', desc: 'download video TikTok', notes: ['Kirim link TikTok, bot akan mengirim video.'], examples: ['td https://vt.tiktok.com/xxxx'] },
  { name: 'asticker', category: 'media', aliases: ['audiosticker', 'soundsticker', 'audio-sticker'], usage: '[mulai] [durasi]', desc: 'sound sticker audio/video/gambar+voice', notes: ['Maks video 30 detik; audio 10 detik.', 'Audio pendek di-loop sampai durasi video.', 'Tanpa argumen: ambil dari awal.'], examples: ['asticker 10', 'asticker 1:30 15'] },
  { name: 'ptt', category: 'media', aliases: ['voice', 'voice-note', 'vn'], usage: '[mulai] [durasi]', desc: 'voice note dari audio/video', notes: ['Tanpa argumen: konversi penuh, maks 60 detik.', 'Dengan argumen: atur mulai/durasi.'], examples: ['ptt', 'ptt 15', 'ptt 1:30 15'] },
]

const CATEGORY_BY_ID = new Map(CATEGORIES.map((category) => [category.id, category]))

function safeInline(value) {
  return String(value ?? '').replace(/[`\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

function syntax(command, prefix) {
  return `${prefix}${command.name}${command.usage ? ' ' + command.usage : ''}`
}

function commandsIn(category) {
  return COMMANDS.filter((command) => command.category === category.id)
}

function categoryFor(command) {
  return CATEGORY_BY_ID.get(command.category) ?? CATEGORIES[0]
}

function findCommand(term) {
  return COMMANDS.find((command) => command.name === term || command.aliases?.includes(term)) ?? null
}

function renderOverview(prefix) {
  const lines = [
    '*🤖 WA BOT — PUSAT BANTUAN*',
    `Prefix: \`${prefix}\` · ${COMMANDS.length} perintah · grup & self-chat`,
    '',
  ]
  for (const category of CATEGORIES) {
    const commands = commandsIn(category)
    lines.push(`*${category.emoji} ${category.title}* · ${commands.length}`)
    lines.push(`_${category.description}_`)
    lines.push(commands.map((command) => `\`${prefix}${command.name}\``).join(' · '))
    lines.push('')
  }
  lines.push(
    '*Navigasi*',
    `• \`${prefix}help all\` — semua perintah + deskripsi`,
    `• \`${prefix}help <kategori>\` — detail kategori`,
    `• \`${prefix}help <perintah>\` — detail perintah`,
    '',
    `Kategori: ${CATEGORIES.map((category) => `\`${category.id}\``).join(' · ')}`,
    `Contoh: \`${prefix}help media\` · \`${prefix}help sticker\` · \`${prefix}help ptt\``,
    '',
    'Grup & self-chat: command harus diawali prefix.',
  )
  return lines.join('\n')
}

function renderAll(prefix) {
  const lines = [
    '*📚 SEMUA PERINTAH*',
    `Prefix: \`${prefix}\` · ${COMMANDS.length} perintah`,
    '',
  ]
  for (const category of CATEGORIES) {
    lines.push(`*${category.emoji} ${category.title}*`)
    for (const command of commandsIn(category)) {
      lines.push(`• \`${syntax(command, prefix)}\` — ${command.desc}`)
    }
    lines.push('')
  }
  lines.push(`Navigasi: \`${prefix}help\` · \`${prefix}help <perintah>\``)
  return lines.join('\n')
}

function renderCategory(category, prefix) {
  const commands = commandsIn(category)
  const lines = [
    `*${category.emoji} ${category.title}*`,
    `_${category.description}_`,
    `Prefix: \`${prefix}\` · ${commands.length} perintah`,
    '',
    ...commands.map((command) => `• \`${syntax(command, prefix)}\` — ${command.desc}`),
    '',
    `Detail: \`${prefix}help <perintah>\``,
    `Kembali: \`${prefix}help\``,
  ]
  return lines.join('\n')
}

function renderCommand(command, prefix) {
  const category = categoryFor(command)
  const lines = [
    `*${category.emoji} ${prefix}${command.name}*`,
    command.desc,
    '',
    `*Kategori:* ${category.title}`,
    `*Format:* \`${syntax(command, prefix)}\``,
  ]
  if (command.aliases?.length) {
    lines.push(`*Alias:* ${command.aliases.map((alias) => `\`${prefix}${alias}\``).join(' · ')}`)
  }
  if (command.notes?.length) {
    lines.push('', '*Catatan:*', ...command.notes.map((note) => `• ${note}`))
  }
  if (command.examples?.length) {
    lines.push('', '*Contoh:*', ...command.examples.map((example) => `• \`${prefix}${example}\``))
  }
  lines.push(
    '',
    `Navigasi: \`${prefix}help ${category.id}\` · \`${prefix}help all\` · \`${prefix}help\``,
  )
  return lines.join('\n')
}

function renderMatches(matches, term, prefix) {
  return [
    '*🔎 HASIL PENCARIAN*',
    `Query: \`${safeInline(term)}\` · ${matches.length} kecocokan`,
    '',
    ...matches.map((command) => `• \`${prefix}${command.name}\` — ${command.desc}`),
    '',
    `Detail: \`${prefix}help <perintah>\``,
    `Menu: \`${prefix}help\``,
  ].join('\n')
}

function renderUnknown(term, prefix) {
  return [
    '*❓ BANTUAN TIDAK DITEMUKAN*',
    `Tidak ada kategori atau perintah untuk \`${safeInline(term)}\`.`,
    '',
    '*Kategori tersedia*',
    ...CATEGORIES.map((category) => `• \`${prefix}help ${category.id}\` — ${category.title}`),
    '',
    `Coba \`${prefix}help all\` untuk daftar lengkap.`,
  ].join('\n')
}

export function buildHelp(query = '', { prefix = '.' } = {}) {
  const activePrefix = String(prefix || '.')
  const raw = Array.isArray(query) ? query.join(' ') : String(query ?? '')
  const trimmed = raw.trim()
  const withoutPrefix = trimmed.startsWith(activePrefix) ? trimmed.slice(activePrefix.length) : trimmed
  const term = withoutPrefix.trim().toLowerCase()

  if (!term) return renderOverview(activePrefix)
  if (term === 'all' || term === 'semua') return renderAll(activePrefix)

  const command = findCommand(term)
  if (command) return renderCommand(command, activePrefix)

  const category = CATEGORIES.find(
    (item) =>
      item.id === term ||
      item.title.toLowerCase() === term ||
      (term.length >= 4 && item.title.toLowerCase().includes(term)),
  )
  if (category) return renderCategory(category, activePrefix)

  const matches = COMMANDS.filter((item) => {
    const haystack = [item.name, item.desc, ...(item.aliases ?? []), ...(item.notes ?? [])]
      .join(' ')
      .toLowerCase()
    return haystack.includes(term)
  })

  if (matches.length === 1) return renderCommand(matches[0], activePrefix)
  if (matches.length > 1) return renderMatches(matches, trimmed, activePrefix)
  return renderUnknown(trimmed, activePrefix)
}
