const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const srcDir = path.join(__dirname, '..', 'assets', 'mous_icon')
const outDir = path.join(__dirname, '..', 'assets', 'cursors')

// Pure-Node PNG encoder for 32-bit RGBA buffers
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  crcTable[n] = c >>> 0
}
function crc32 (buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk (type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}
function encodePng (rgba, width, height) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunkOrZero('IHDR', ihdr),
    chunkOrZero('IDAT', idat),
    chunkOrZero('IEND', Buffer.alloc(0))
  ])
}
function chunkOrZero (type, data) {
  return pngChunk(type, data)
}

// Bilinear resize with premultiplied alpha so cursor edges stay sharp
function resizeRgba (src, sw, sh, dw, dh) {
  const dst = Buffer.alloc(dw * dh * 4)
  for (let y = 0; y < dh; y++) {
    const sy = ((y + 0.5) * sh) / dh - 0.5
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)))
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1))
    const wy = sy - y0

    for (let x = 0; x < dw; x++) {
      const sx = ((x + 0.5) * sw) / dw - 0.5
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)))
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1))
      const wx = sx - x0

      const idx00 = (y0 * sw + x0) * 4
      const idx10 = (y0 * sw + x1) * 4
      const idx01 = (y1 * sw + x0) * 4
      const idx11 = (y1 * sw + x1) * 4

      const w00 = (1 - wx) * (1 - wy)
      const w10 = wx * (1 - wy)
      const w01 = (1 - wx) * wy
      const w11 = wx * wy

      const a00 = src[idx00 + 3] / 255
      const a10 = src[idx10 + 3] / 255
      const a01 = src[idx01 + 3] / 255
      const a11 = src[idx11 + 3] / 255

      const a = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11
      const di = (y * dw + x) * 4
      if (a > 0.001) {
        const r = (src[idx00] * a00 * w00 + src[idx10] * a10 * w10 + src[idx01] * a01 * w01 + src[idx11] * a11 * w11) / a
        const g = (src[idx00 + 1] * a00 * w00 + src[idx10 + 1] * a10 * w10 + src[idx01 + 1] * a01 * w01 + src[idx11 + 1] * a11 * w11) / a
        const b = (src[idx00 + 2] * a00 * w00 + src[idx10 + 2] * a10 * w10 + src[idx01 + 2] * a01 * w01 + src[idx11 + 2] * a11 * w11) / a
        dst[di] = Math.max(0, Math.min(255, Math.round(r)))
        dst[di + 1] = Math.max(0, Math.min(255, Math.round(g)))
        dst[di + 2] = Math.max(0, Math.min(255, Math.round(b)))
        dst[di + 3] = Math.max(0, Math.min(255, Math.round(a * 255)))
      }
    }
  }
  return dst
}

function parseAni (buf) {
  let pos = 12
  let jifRate = 6
  let rates = null
  let seq = null
  const frames = []

  while (pos < buf.length - 8) {
    const id = buf.slice(pos, pos + 4).toString('ascii')
    const size = buf.readUInt32LE(pos + 4)
    const data = buf.slice(pos + 8, pos + 8 + size)
    if (id === 'anih' && size >= 32) {
      jifRate = data.readUInt32LE(28) || 6
    } else if (id === 'rate') {
      rates = []
      for (let i = 0; i < size; i += 4) rates.push(data.readUInt32LE(i) || jifRate)
    } else if (id === 'seq ') {
      seq = []
      for (let i = 0; i < size; i += 4) seq.push(data.readUInt32LE(i))
    } else if (id === 'LIST' && data.slice(0, 4).toString('ascii') === 'fram') {
      let fp = 4
      while (fp < data.length - 8) {
        const sid = data.slice(fp, fp + 4).toString('ascii')
        const ssz = data.readUInt32LE(fp + 4)
        if (sid === 'icon') {
          frames.push(data.slice(fp + 8, fp + 8 + ssz))
        }
        fp += 8 + ssz + (ssz % 2)
      }
    }
    pos += 8 + size + (size % 2)
  }

  return { frames, jifRate, rates, seq }
}

function parseCur (curBuf) {
  const w = curBuf[6] || 256
  const h = curBuf[7] || 256
  const hx = curBuf.readUInt16LE(10)
  const hy = curBuf.readUInt16LE(12)
  const imgOff = curBuf.readUInt32LE(18)
  const biSize = curBuf.readUInt32LE(imgOff)
  const bpp = curBuf.readUInt16LE(imgOff + 14)
  const pixelOff = imgOff + biSize
  const rgba = Buffer.alloc(w * h * 4)

  if (bpp === 32) {
    for (let y = 0; y < h; y++) {
      const srcY = h - 1 - y
      for (let x = 0; x < w; x++) {
        const si = pixelOff + (srcY * w + x) * 4
        const di = (y * w + x) * 4
        rgba[di] = curBuf[si + 2]
        rgba[di + 1] = curBuf[si + 1]
        rgba[di + 2] = curBuf[si]
        rgba[di + 3] = curBuf[si + 3]
      }
    }
  }
  return { w, h, hx, hy, rgba }
}

// Standard right-handed / normal cursor pack ONLY (zero -left cursors), preserving full .ani animations
const CURSOR_MAP = {
  default: 'standby.ani',
  pointer: 'hover.ani',
  text: 'text.ani',
  wait: 'busy.ani',
  progress: 'work.ani',
  notAllowed: 'no.ani',
  move: 'move.ani',
  help: 'help.ani',
  ewResize: 'horizontal.ani',
  nsResize: 'vertical.ani',
  nwseResize: 'diagonal1.ani',
  neswResize: 'diagonal2.ani',
  crosshair: 'handwriting.ani'
}

// Clean output directory before regenerating
fs.mkdirSync(outDir, { recursive: true })
for (const existing of fs.readdirSync(outDir)) {
  if (existing.endsWith('.png') || existing === 'manifest.json') {
    fs.unlinkSync(path.join(outDir, existing))
  }
}

const TARGET_SIZE_1X = 36
const manifest = {}
let totalFramesSaved = 0

for (const [role, fileName] of Object.entries(CURSOR_MAP)) {
  const fullPath = path.join(srcDir, fileName)
  if (!fs.existsSync(fullPath)) continue
  const raw = fs.readFileSync(fullPath)
  const isAni = raw.slice(0, 4).toString('ascii') === 'RIFF'

  let frameBuffers = []
  let jifRate = 6
  let rates = null
  let seq = null

  if (isAni) {
    const parsed = parseAni(raw)
    frameBuffers = parsed.frames
    jifRate = parsed.jifRate
    rates = parsed.rates
    seq = parsed.seq
  } else {
    frameBuffers = [raw]
  }

  if (frameBuffers.length === 0) continue

  const framesOut = []
  let hx1x = 2
  let hy1x = 2

  frameBuffers.forEach((curBuf, idx) => {
    const { w, h, hx, hy, rgba } = parseCur(curBuf)
    if (idx === 0) {
      hx1x = Math.min(TARGET_SIZE_1X - 1, Math.round((hx * TARGET_SIZE_1X) / w))
      hy1x = Math.min(TARGET_SIZE_1X - 1, Math.round((hy * TARGET_SIZE_1X) / h))
    }
    const scaled = resizeRgba(rgba, w, h, TARGET_SIZE_1X, TARGET_SIZE_1X)
    const file1x = `${role}-f${idx}-1x.png`
    const file2x = `${role}-f${idx}-2x.png`
    fs.writeFileSync(path.join(outDir, file1x), encodePng(scaled, TARGET_SIZE_1X, TARGET_SIZE_1X))
    fs.writeFileSync(path.join(outDir, file2x), encodePng(rgba, w, h))
    framesOut.push({ file1x, file2x })
    totalFramesSaved++
  })

  // Build exact timeline sequence from .ani seq + rates (1 jiffy = 1000/60 ms)
  const stepSeq = (seq && seq.length > 0) ? seq : framesOut.map((_, i) => i)
  const stepDurationsMs = stepSeq.map((_, i) => {
    const jiffies = (rates && rates[i] !== undefined) ? rates[i] : jifRate
    return Math.max(16, Math.round((jiffies * 1000) / 60))
  })
  const totalMs = stepDurationsMs.reduce((a, b) => a + b, 0)

  let elapsed = 0
  const steps = stepSeq.map((frameIndex, i) => {
    const pct = Number(((elapsed / totalMs) * 100).toFixed(3))
    elapsed += stepDurationsMs[i]
    const safeIdx = Math.max(0, Math.min(framesOut.length - 1, frameIndex))
    return { pct, frame: safeIdx }
  })

  manifest[role] = {
    hx: hx1x,
    hy: hy1x,
    totalMs,
    frames: framesOut,
    steps
  }
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
console.log(`Converted ${Object.keys(manifest).length} animated cursors (${totalFramesSaved} unique frames) into ${outDir}`)
