import QRCode from 'qrcode'
import sharp from 'sharp'

const URL_RE = /^https?:\/\/\S+$/i

export function parseHttpUrl(text) {
  const value = String(text ?? '').trim()
  if (!URL_RE.test(value) || value.length > 2048) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

export function isWebP(buffer) {
  return (
    buffer?.length > 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

const TEXT_MAX_WIDTH = 392
const TEXT_MAX_HEIGHT = 356
const TEXT_MAX_FONT = 72
const TEXT_MIN_FONT = 24
const TEXT_LINE_FACTOR = 1.18
const TEXT_MAX_CHARS = 500
const NARROW_CHARS = new Set([...'ilIjtf.,:;!|\'`()[]{}'])
const WIDE_CHARS = new Set([...'mwMW@%&'])

function estimateTextWidth(value, fontSize) {
  let units = 0
  for (const ch of value) {
    if (ch === ' ') units += 0.33
    else if (NARROW_CHARS.has(ch)) units += 0.3
    else if (WIDE_CHARS.has(ch)) units += 0.86
    else if (ch >= 'A' && ch <= 'Z') units += 0.68
    else units += 0.62
  }
  return units * fontSize
}

function wrapText(text, fontSize, maxWidth, maxLines) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX_CHARS)
  const lines = []
  let current = ''
  let complete = true

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]

    if (char === ' ') {
      if (!current) continue
      const nextWord = normalized.slice(index + 1).split(' ')[0] || ''
      if (!nextWord) continue

      const candidate = `${current} ${nextWord}`
      if (estimateTextWidth(candidate, fontSize) > maxWidth) {
        lines.push(current.trim())
        current = ''
        if (lines.length === maxLines) {
          complete = false
          break
        }
      } else {
        current += ' '
      }
      continue
    }

    const candidate = current + char
    if (current && estimateTextWidth(candidate, fontSize) > maxWidth) {
      lines.push(current.trim())
      current = char
      if (lines.length === maxLines) {
        complete = false
        break
      }
    } else {
      current = candidate
    }
  }

  if (complete && current.trim()) {
    if (lines.length < maxLines) lines.push(current.trim())
    else complete = false
  }

  return { lines: lines.length ? lines : [''], complete }
}

function ellipsize(value, fontSize, maxWidth) {
  const chars = [...value.trim()]
  while (chars.length > 1 && estimateTextWidth(`${chars.join('')}…`, fontSize) > maxWidth) chars.pop()
  return `${chars.join('').trimEnd()}…`
}

function layoutText(text) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX_CHARS)

  for (let fontSize = TEXT_MAX_FONT; fontSize >= TEXT_MIN_FONT; fontSize -= 2) {
    const lineHeight = fontSize * TEXT_LINE_FACTOR
    const maxLines = Math.max(1, Math.min(7, Math.floor(TEXT_MAX_HEIGHT / lineHeight)))
    const { lines, complete } = wrapText(normalized, fontSize, TEXT_MAX_WIDTH, maxLines)
    const widest = Math.max(...lines.map((line) => estimateTextWidth(line, fontSize)))

    if (complete && widest <= TEXT_MAX_WIDTH && lines.length * lineHeight <= TEXT_MAX_HEIGHT) {
      return { lines, fontSize, lineHeight }
    }
  }

  const fontSize = TEXT_MIN_FONT
  const lineHeight = fontSize * TEXT_LINE_FACTOR
  const maxLines = Math.max(1, Math.min(7, Math.floor(TEXT_MAX_HEIGHT / lineHeight)))
  const { lines, complete } = wrapText(normalized, fontSize, TEXT_MAX_WIDTH, maxLines)
  if (!complete && lines.length) lines[lines.length - 1] = ellipsize(lines[lines.length - 1], fontSize, TEXT_MAX_WIDTH)
  return { lines, fontSize, lineHeight }
}

export async function makeTextSticker(text) {
  const { lines, fontSize, lineHeight } = layoutText(text)
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2 + fontSize * 0.35
  const tspans = lines
    .map((line, index) => `<tspan x="256" y="${(startY + index * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`)
    .join('')

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#334155"/></linearGradient></defs>
<rect x="24" y="24" width="464" height="464" rx="72" fill="url(#bg)"/>
<text x="256" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="700" fill="#ffffff" stroke="#020617" stroke-width="6" paint-order="stroke fill">${tspans}</text>
</svg>`

  return sharp(Buffer.from(svg)).webp({ quality: 92, effort: 4 }).toBuffer()
}

export async function makeImageSticker(input) {
  const image = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).rotate()
  const metadata = await image.metadata()
  const width = metadata.width || 512
  const height = metadata.height || 512
  const resize = width >= height ? { width: 512 } : { height: 512 }

  return image
    .resize({ ...resize, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 90, effort: 4 })
    .toBuffer()
}



export async function makeRegularImage(input) {
  const image = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).rotate()
  const metadata = await image.metadata()
  const width = metadata.width || 512
  const height = metadata.height || 512
  const resize = width >= height ? { width: 512 } : { height: 512 }

  return image
    .resize({ ...resize, fit: 'contain' })
    .png({ quality: 90, effort: 4 })
    .toBuffer()
}
export async function makeQrImage(url) {
  return QRCode.toBuffer(String(url), {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 512,
    color: { dark: '#0f172a', light: '#ffffff' },
  })
}
