/**
 * Lightweight procedural Web Audio synthesizer for live chess feedback.
 * Zero external MP3 files required, works offline inside the PWA, and degrades
 * gracefully in browsers/tests without Web Audio support.
 */

export type ChessSoundKind =
  'move' | 'capture' | 'castle' | 'check' | 'promote' | 'gameStart' | 'gameEnd' | 'lowTime' | 'chat' | 'offer'

const SOUND_ENABLED_KEY = 'rookmark.live.sound_enabled'

let audioCtx: AudioContext | null = null

export function isLiveSoundEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_ENABLED_KEY)
    return val !== '0'
  } catch {
    return true
  }
}

export function setLiveSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_ENABLED_KEY, enabled ? '1' : '0')
  } catch {
    // Ignore storage errors.
  }
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    if (!audioCtx) audioCtx = new Ctor()
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => undefined)
    }
    return audioCtx
  } catch {
    return null
  }
}

function playTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = 'triangle',
  delay = 0
): void {
  const t0 = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freqStart, t0)
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration)
  }
  gain.gain.setValueAtTime(0.0001, t0)
  gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(t0)
  osc.stop(t0 + duration + 0.02)
}

function playNoiseBurst(ctx: AudioContext, duration: number, gainPeak: number, filterFreq: number, delay = 0): void {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration))
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < sampleCount; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount)
  }
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = filterFreq
  filter.Q.value = 1.4
  const gain = ctx.createGain()
  const t0 = ctx.currentTime + delay
  gain.gain.setValueAtTime(gainPeak, t0)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
  src.connect(filter)
  filter.connect(gain)
  gain.connect(ctx.destination)
  src.start(t0)
  src.stop(t0 + duration + 0.02)
}

export function playChessSound(kind: ChessSoundKind): void {
  if (!isLiveSoundEnabled()) return
  const ctx = getContext()
  if (!ctx) return
  try {
    switch (kind) {
      case 'move':
        // Tactile wooden piece knock
        playNoiseBurst(ctx, 0.045, 0.14, 720)
        playTone(ctx, 210, 95, 0.055, 0.11, 'triangle')
        break
      case 'capture':
        playNoiseBurst(ctx, 0.065, 0.22, 1150)
        playTone(ctx, 280, 75, 0.08, 0.16, 'square')
        break
      case 'castle':
        playNoiseBurst(ctx, 0.04, 0.13, 680, 0)
        playTone(ctx, 200, 90, 0.05, 0.1, 'triangle', 0)
        playNoiseBurst(ctx, 0.045, 0.15, 760, 0.095)
        playTone(ctx, 235, 105, 0.055, 0.11, 'triangle', 0.095)
        break
      case 'check':
        playTone(ctx, 520, 680, 0.09, 0.1, 'sine')
        playTone(ctx, 780, 640, 0.11, 0.09, 'triangle', 0.06)
        break
      case 'promote':
        playTone(ctx, 392, 392, 0.08, 0.09, 'triangle', 0)
        playTone(ctx, 523, 523, 0.09, 0.1, 'triangle', 0.06)
        playTone(ctx, 659, 659, 0.16, 0.12, 'triangle', 0.12)
        break
      case 'gameStart':
        playTone(ctx, 392, 392, 0.1, 0.08, 'sine', 0)
        playTone(ctx, 523, 523, 0.18, 0.1, 'sine', 0.09)
        break
      case 'gameEnd':
        playTone(ctx, 523, 523, 0.14, 0.09, 'triangle', 0)
        playTone(ctx, 392, 392, 0.24, 0.1, 'triangle', 0.11)
        break
      case 'lowTime':
        playTone(ctx, 880, 660, 0.09, 0.075, 'sine')
        break
      case 'chat':
        playTone(ctx, 660, 880, 0.06, 0.05, 'sine')
        break
      case 'offer':
        playTone(ctx, 440, 554, 0.09, 0.07, 'sine', 0)
        playTone(ctx, 554, 659, 0.11, 0.07, 'sine', 0.08)
        break
    }
  } catch {
    // Never break gameplay due to audio errors.
  }
}
