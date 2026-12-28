'use client'

import { useEffect, useMemo, useRef } from 'react'
import { prefersReducedMotion } from '@/lib/use-lenis'

/**
 * Generative hero: the real price series IS the artwork.
 *
 * Takes live BTC closes, normalises them to a path, then draws several
 * phase-offset ribbons with additive glow so the series reads as a
 * flowing field rather than a chart. Cursor adds parallax.
 *
 * Canvas 2D rather than WebGL — with additive blending and layered glow
 * it hits the same visual bar, runs everywhere, and degrades cleanly.
 * Under reduced motion it paints one static frame.
 */

const LIME = [198, 242, 78] as const
const LAYERS = 5

export const HERO_MIN_POINTS = 9
export const HERO_30D_MIN_POINTS = 28
export const HERO_30D_MIN_SPAN_DAYS = 28
const SECONDS_PER_DAY = 86_400

export type HeroSeriesSource = 'live' | 'cached' | 'none'
export type HeroFeedState = 'loading' | 'unavailable' | 'cached' | 'partial' | 'live-30d'

export interface HeroCandlePoint {
  t: number
  c: number
}

export interface HeroCandleResolution {
  state: HeroFeedState
  source: HeroSeriesSource
  series: number[]
  validCount: number
  spanDays: number
}

export function getHeroSeries(series: number[]): number[] {
  const valid = series.filter((v) => Number.isFinite(v) && v > 0)
  return valid.length >= HERO_MIN_POINTS ? valid : []
}

export function resolveHeroCandles(input: {
  candles?: HeroCandlePoint[]
  isError?: boolean
  unavailable?: boolean
  hasData?: boolean
}): HeroCandleResolution {
  const { candles, isError = false, unavailable = false, hasData = candles !== undefined } = input

  if (unavailable) {
    return { state: 'unavailable', source: 'none', series: [], validCount: 0, spanDays: 0 }
  }

  const validCandles = (candles ?? []).filter(
    (point) =>
      Number.isFinite(point.t) &&
      point.t > 0 &&
      Number.isFinite(point.c) &&
      point.c > 0
  )

  const hasDrawable = validCandles.length >= HERO_MIN_POINTS
  const series = hasDrawable ? validCandles.map((point) => point.c) : []

  let minT = Infinity
  let maxT = -Infinity
  const uniqueTimestamps = new Set<number>()
  for (const point of validCandles) {
    if (point.t < minT) minT = point.t
    if (point.t > maxT) maxT = point.t
    uniqueTimestamps.add(point.t)
  }
  const spanDays =
    validCandles.length >= 2 && Number.isFinite(minT) && Number.isFinite(maxT)
      ? (maxT - minT) / SECONDS_PER_DAY
      : 0

  if (isError) {
    if (hasDrawable) {
      return {
        state: 'cached',
        source: 'cached',
        series,
        validCount: validCandles.length,
        spanDays,
      }
    }
    return { state: 'unavailable', source: 'none', series: [], validCount: validCandles.length, spanDays }
  }

  if (!hasData) {
    return { state: 'loading', source: 'none', series: [], validCount: 0, spanDays: 0 }
  }

  if (!hasDrawable) {
    return {
      state: 'unavailable',
      source: 'none',
      series: [],
      validCount: validCandles.length,
      spanDays,
    }
  }

  const coversThirtyDays =
    uniqueTimestamps.size >= HERO_30D_MIN_POINTS && spanDays >= HERO_30D_MIN_SPAN_DAYS

  return {
    state: coversThirtyDays ? 'live-30d' : 'partial',
    source: 'live',
    series,
    validCount: validCandles.length,
    spanDays,
  }
}

export function HeroCanvas({
  series,
  source,
}: {
  series: number[]
  source?: HeroSeriesSource
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pointer = useRef({ x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 })
  const drawableSeries = useMemo(
    () => (source === 'none' ? [] : getHeroSeries(series)),
    [series, source]
  )
  const resolvedSource: HeroSeriesSource =
    drawableSeries.length === 0 ? 'none' : (source ?? 'live')

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    if (drawableSeries.length === 0) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }

    const reduce = prefersReducedMotion()
    const data = drawableSeries

    const min = Math.min(...data)
    const max = Math.max(...data)
    const span = max - min || 1
    const norm = data.map((v) => (v - min) / span) // 0..1

    let raf = 0
    let w = 0, h = 0, dpr = 1

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = rect.width; h = rect.height
      canvas.width = Math.floor(w * dpr)
      canvas.height = Math.floor(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const drawRibbon = (t: number, layer: number) => {
      const depth = layer / LAYERS
      const amp = h * (0.17 - depth * 0.021)
      const yBase = h * (0.52 + depth * 0.055)
      const phase = t * (0.16 + layer * 0.045) + layer * 1.05
      const px = (pointer.current.x - 0.5) * (34 + layer * 15)
      const py = (pointer.current.y - 0.5) * (22 + layer * 9)
      const alpha = 0.5 - depth * 0.36

      ctx.beginPath()
      const steps = norm.length
      for (let i = 0; i < steps; i++) {
        const p = i / (steps - 1)
        const x = p * (w + 220) - 110 + px
        // Real price shape + a slow travelling wave for life
        const drift = Math.sin(p * 5.2 + phase) * (h * 0.035)
        const y = yBase - (norm[i] - 0.5) * 2 * amp + drift + py
        if (i === 0) ctx.moveTo(x, y)
        else {
          // Smooth through midpoints so the line reads as a ribbon
          const pPrev = (i - 1) / (steps - 1)
          const xPrev = pPrev * (w + 220) - 110 + px
          const driftPrev = Math.sin(pPrev * 5.2 + phase) * (h * 0.035)
          const yPrev = yBase - (norm[i - 1] - 0.5) * 2 * amp + driftPrev + py
          ctx.quadraticCurveTo(xPrev, yPrev, (xPrev + x) / 2, (yPrev + y) / 2)
        }
      }

      const grad = ctx.createLinearGradient(0, 0, w, 0)
      grad.addColorStop(0, `rgba(${LIME[0]},${LIME[1]},${LIME[2]},0)`)
      grad.addColorStop(0.22, `rgba(${LIME[0]},${LIME[1]},${LIME[2]},${alpha})`)
      grad.addColorStop(0.78, `rgba(${LIME[0]},${LIME[1]},${LIME[2]},${alpha})`)
      grad.addColorStop(1, `rgba(${LIME[0]},${LIME[1]},${LIME[2]},0)`)

      ctx.strokeStyle = grad
      ctx.lineWidth = 2.2 - depth * 1.1
      ctx.lineCap = 'round'
      ctx.shadowColor = `rgba(${LIME[0]},${LIME[1]},${LIME[2]},${0.55 - depth * 0.4})`
      ctx.shadowBlur = 26 - depth * 14
      ctx.stroke()
      ctx.shadowBlur = 0
    }

    const frame = (ms: number) => {
      const t = ms / 1000
      ctx.clearRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'
      for (let l = LAYERS - 1; l >= 0; l--) drawRibbon(t, l)
      ctx.globalCompositeOperation = 'source-over'

      pointer.current.x += (pointer.current.tx - pointer.current.x) * 0.045
      pointer.current.y += (pointer.current.ty - pointer.current.y) * 0.045

      raf = requestAnimationFrame(frame)
    }

    const onPointer = (e: PointerEvent) => {
      pointer.current.tx = e.clientX / window.innerWidth
      pointer.current.ty = e.clientY / window.innerHeight
    }

    resize()
    window.addEventListener('resize', resize)

    if (reduce) {
      ctx.globalCompositeOperation = 'lighter'
      for (let l = LAYERS - 1; l >= 0; l--) drawRibbon(6, l)
      ctx.globalCompositeOperation = 'source-over'
    } else {
      window.addEventListener('pointermove', onPointer)
      raf = requestAnimationFrame(frame)
    }

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      window.removeEventListener('pointermove', onPointer)
    }
  }, [drawableSeries])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-series-source={resolvedSource}
      className="absolute inset-0 h-full w-full"
    />
  )
}
