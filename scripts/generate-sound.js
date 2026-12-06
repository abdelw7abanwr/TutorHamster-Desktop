const fs = require('node:fs')
const path = require('node:path')

/**
 * Generates a gentle, authentic acoustic water-droplet sound as a 16-bit 44.1kHz PCM WAV file.
 * Uses Minnaert bubble resonance (smooth rising sine pitch glide) + subtle crystalline secondary ripple.
 */
function generateWaterDropWav (outputPath) {
  const sampleRate = 44100
  const durationSec = 0.36
  const numSamples = Math.floor(sampleRate * durationSec)
  const samples = new Float32Array(numSamples)

  // Phase accumulators for click-free frequency modulation
  let phase1 = 0
  let phase2 = 0
  let phase3 = 0

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate

    // 1. Main soft water drop (0.00s -> 0.17s): smooth rising pitch 490 Hz -> 1090 Hz
    let s1 = 0
    if (t < 0.19) {
      const progress = Math.min(1, t / 0.095)
      // Smooth ease-out pitch glide (characteristic of a falling drop forming a tiny air bubble)
      const freq1 = 490 + (1090 - 490) * (1 - Math.pow(1 - progress, 2.2))
      phase1 += (2 * Math.PI * freq1) / sampleRate

      // Ultra-soft attack (10ms) and natural exponential decay
      const attack = Math.min(1, t / 0.010)
      const smoothAttack = attack * attack * (3 - 2 * attack)
      const decay = Math.exp(-t * 25.0)
      const env1 = smoothAttack * decay
      s1 = Math.sin(phase1) * env1 * 0.42
    }

    // 2. Delicate harmonic shimmer on main drop (gentle 2nd harmonic)
    let s2 = 0
    if (t < 0.14) {
      const progress = Math.min(1, t / 0.08)
      const freq2 = 980 + (1760 - 980) * (1 - Math.pow(1 - progress, 2))
      phase2 += (2 * Math.PI * freq2) / sampleRate
      const attack = Math.min(1, t / 0.012)
      const decay = Math.exp(-t * 36.0)
      s2 = Math.sin(phase2) * attack * decay * 0.08
    }

    // 3. Soft secondary liquid micro-ripple (starts at 0.058s -> 0.28s)
    let s3 = 0
    const t3 = t - 0.058
    if (t3 >= 0 && t3 < 0.24) {
      const progress = Math.min(1, t3 / 0.075)
      const freq3 = 1040 + (1480 - 1040) * (1 - Math.pow(1 - progress, 2))
      phase3 += (2 * Math.PI * freq3) / sampleRate
      const attack = Math.min(1, t3 / 0.012)
      const smoothAttack = attack * attack * (3 - 2 * attack)
      const decay = Math.exp(-t3 * 22.0)
      s3 = Math.sin(phase3) * smoothAttack * decay * 0.14
    }

    samples[i] = s1 + s2 + s3
  }

  // Gentle 1-pole low-pass smoothing filter (~2600 Hz) to eliminate any digital edge
  const rc = 1 / (2 * Math.PI * 2600)
  const dt = 1 / sampleRate
  const alpha = dt / (rc + dt)
  let prev = 0
  for (let i = 0; i < numSamples; i++) {
    prev = prev + alpha * (samples[i] - prev)
    samples[i] = prev
  }

  // Tail fade-out (last 20ms) for zero pop
  const fadeSamples = Math.floor(sampleRate * 0.02)
  for (let i = 0; i < fadeSamples; i++) {
    const idx = numSamples - 1 - i
    samples[idx] *= i / fadeSamples
  }

  // Encode standard PCM WAV header + 16-bit little-endian samples
  const dataSize = numSamples * 2
  const wav = Buffer.alloc(44 + dataSize)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + dataSize, 4)
  wav.write('WAVE', 8)
  wav.write('fmt ', 12)
  wav.writeUInt32LE(16, 16) // PCM chunk size
  wav.writeUInt16LE(1, 20)  // PCM format
  wav.writeUInt16LE(1, 22)  // Mono
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28) // Byte rate
  wav.writeUInt16LE(2, 32)  // Block align
  wav.writeUInt16LE(16, 34) // Bits per sample
  wav.write('data', 36)
  wav.writeUInt32LE(dataSize, 40)

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    wav.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2)
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  fs.writeFileSync(outputPath, wav)
  console.log(`Generated ${outputPath} (${wav.length} bytes, ${durationSec}s)`)
}

const outPath = path.join(__dirname, '..', 'assets', 'sounds', 'water-drop.wav')
generateWaterDropWav(outPath)
