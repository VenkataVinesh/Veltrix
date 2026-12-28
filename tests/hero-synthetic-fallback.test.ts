import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import {
  HeroCanvas,
  getHeroSeries,
  resolveHeroCandles,
  type HeroCandlePoint,
} from '@/components/hero-canvas'
import { LandingView } from '@/components/views/landing-view'
import { AuthLayout } from '@/components/auth-layout'
import candlesFixture from './fixtures/btc-30d-2026-11-04.json'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

function renderWithQueryClient(ui: React.ReactElement, qc: QueryClient) {
  return renderToStaticMarkup(
    React.createElement(QueryClientProvider, { client: qc }, ui)
  )
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  })
}

function setFailedCandleRefresh(qc: QueryClient, cachedData?: unknown) {
  if (cachedData !== undefined) {
    qc.setQueryData(['candles', 'BTC', 30], cachedData)
  }
  const query =
    qc.getQueryCache().find({ queryKey: ['candles', 'BTC', 30] }) ??
    qc.getQueryCache().build(qc, { queryKey: ['candles', 'BTC', 30] })
  query.setState({
    status: 'error',
    error: new Error('CoinGecko 429'),
    errorUpdatedAt: Date.now(),
    fetchStatus: 'idle',
  })
}

describe('hero candle honesty and no synthetic fallback', () => {
  it('returns no synthetic points from getHeroSeries and marks HeroCanvas none when valid closes are insufficient', () => {
    expect(getHeroSeries([])).toEqual([])
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8])).toEqual([])
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8, Number.NaN])).toEqual([])
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8, 0])).toEqual([])
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8, -100])).toEqual([])

    const liveCloses = candlesFixture.candles.map((c) => c.c)
    expect(getHeroSeries(liveCloses)).toEqual(liveCloses)

    expect(renderToStaticMarkup(React.createElement(HeroCanvas, { series: [] }))).toContain(
      'data-series-source="none"'
    )
    expect(
      renderToStaticMarkup(React.createElement(HeroCanvas, { series: [1, 2, 3, 4, 5, 6, 7, 8] }))
    ).toContain('data-series-source="none"')
    expect(
      renderToStaticMarkup(
        React.createElement(HeroCanvas, { series: [1, 2, 3, 4, 5, 6, 7, 8, Number.NaN] })
      )
    ).toContain('data-series-source="none"')
    expect(
      renderToStaticMarkup(React.createElement(HeroCanvas, { series: liveCloses, source: 'none' }))
    ).toContain('data-series-source="none"')
    expect(
      renderToStaticMarkup(React.createElement(HeroCanvas, { series: liveCloses, source: 'cached' }))
    ).toContain('data-series-source="cached"')
    expect(
      renderToStaticMarkup(React.createElement(HeroCanvas, { series: liveCloses }))
    ).toContain('data-series-source="live"')
  })

  it('requires ~30 days of valid candles before reporting a live-30d window and marks failed refreshes cached', () => {
    expect(resolveHeroCandles({ hasData: false }).state).toBe('loading')
    expect(resolveHeroCandles({ hasData: false, isError: true }).state).toBe('unavailable')
    expect(
      resolveHeroCandles({ candles: candlesFixture.candles, unavailable: true, hasData: true })
    ).toMatchObject({ state: 'unavailable', source: 'none', series: [] })

    const nineCandles = candlesFixture.candles.slice(0, 9)
    expect(resolveHeroCandles({ candles: nineCandles, hasData: true })).toMatchObject({
      state: 'partial',
      source: 'live',
      validCount: 9,
    })

    const nineSparseCandles: HeroCandlePoint[] = Array.from({ length: 9 }, (_, i) => ({
      t: 1_791_244_800 + i * 4 * 86_400,
      c: 80_000 + i * 100,
    }))
    expect(resolveHeroCandles({ candles: nineSparseCandles, hasData: true })).toMatchObject({
      state: 'partial',
      source: 'live',
    })

    const tenDays4h = candlesFixture.candles.slice(0, 60)
    expect(resolveHeroCandles({ candles: tenDays4h, hasData: true })).toMatchObject({
      state: 'partial',
      source: 'live',
    })

    const thirtyDailyCandles: HeroCandlePoint[] = Array.from({ length: 30 }, (_, i) => ({
      t: 1_791_244_800 + i * 86_400,
      c: 80_000 + i * 50,
    }))
    expect(resolveHeroCandles({ candles: thirtyDailyCandles, hasData: true })).toMatchObject({
      state: 'live-30d',
      source: 'live',
    })

    expect(
      resolveHeroCandles({ candles: candlesFixture.candles, hasData: true })
    ).toMatchObject({
      state: 'live-30d',
      source: 'live',
      validCount: 180,
    })

    expect(
      resolveHeroCandles({ candles: candlesFixture.candles, isError: true, hasData: true })
    ).toMatchObject({
      state: 'cached',
      source: 'cached',
      validCount: 180,
    })
  })

  it('draws no synthetic wave on LandingView while loading or when candles are unavailable', () => {
    const loadingQc = makeClient()
    loadingQc.setQueryData(['quotes', 'landing'], {
      quotes: [{ symbol: 'BTC', name: 'Bitcoin', price: 90000, change: 1.5, assetType: 'crypto', source: 'coingecko' }],
    })

    const loadingHtml = renderWithQueryClient(React.createElement(LandingView), loadingQc)
    expect(loadingHtml).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(loadingHtml).not.toMatch(/synthetic/i)
    expect(loadingHtml).toMatch(/loading.*BTC candles/i)
    expect(loadingHtml).toContain('data-series-source="none"')

    const failedQc = makeClient()
    setFailedCandleRefresh(failedQc)

    const failedHtml = renderWithQueryClient(React.createElement(LandingView), failedQc)
    expect(failedHtml).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(failedHtml).toMatch(/unavailable/i)
    expect(failedHtml).toContain('data-series-source="none"')

    const shortQc = makeClient()
    shortQc.setQueryData(['candles', 'BTC', 30], {
      symbol: 'BTC',
      candles: candlesFixture.candles.slice(0, 5),
    })

    const shortHtml = renderWithQueryClient(React.createElement(LandingView), shortQc)
    expect(shortHtml).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(shortHtml).toMatch(/unavailable/i)
    expect(shortHtml).toContain('data-series-source="none"')
  })

  it('does not claim 30 days of Bitcoin on LandingView when only 9 valid closes arrive', () => {
    const partialQc = makeClient()
    partialQc.setQueryData(['candles', 'BTC', 30], {
      symbol: 'BTC',
      candles: candlesFixture.candles.slice(0, 9),
    })

    const html = renderWithQueryClient(React.createElement(LandingView), partialQc)
    expect(html).toContain('data-series-source="live"')
    expect(html).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(html).toMatch(/less than 30 days/i)
  })

  it('marks cached candles as stale instead of live on LandingView after a failed refresh', () => {
    const staleQc = makeClient()
    setFailedCandleRefresh(staleQc, candlesFixture)

    const html = renderWithQueryClient(React.createElement(LandingView), staleQc)
    expect(html).toContain('data-series-source="cached"')
    expect(html).not.toContain('data-series-source="live"')
    expect(html).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(html).toMatch(/cached.*BTC candles/i)
    expect(html).toMatch(/refresh failed/i)
  })

  it('describes live 30-day Bitcoin data on LandingView once a 30-day candle window arrives', () => {
    const qc = makeClient()
    qc.setQueryData(['candles', 'BTC', 30], candlesFixture)

    const html = renderWithQueryClient(React.createElement(LandingView), qc)
    expect(html).toContain('data-series-source="live"')
    expect(html).toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(html).not.toMatch(/loading live BTC candles|unavailable|refresh failed|under 30 days/i)
  })

  it('discloses loading, unavailable, cached refresh failure, partial, and live states on AuthLayout', () => {
    const loadingHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      makeClient()
    )
    expect(loadingHtml).toContain('data-series-source="none"')
    expect(loadingHtml).toMatch(/Loading live BTC candles/i)

    const failedQc = makeClient()
    setFailedCandleRefresh(failedQc)
    const failedHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      failedQc
    )
    expect(failedHtml).toContain('data-series-source="none"')
    expect(failedHtml).toMatch(/Live BTC candles unavailable/i)

    const staleQc = makeClient()
    setFailedCandleRefresh(staleQc, candlesFixture)
    const staleHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      staleQc
    )
    expect(staleHtml).toContain('data-series-source="cached"')
    expect(staleHtml).not.toContain('data-series-source="live"')
    expect(staleHtml).toMatch(/Cached BTC candles \(live refresh failed\)/i)

    const partialQc = makeClient()
    partialQc.setQueryData(['candles', 'BTC', 30], {
      symbol: 'BTC',
      candles: candlesFixture.candles.slice(0, 9),
    })
    const partialHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      partialQc
    )
    expect(partialHtml).toContain('data-series-source="live"')
    expect(partialHtml).toMatch(/Partial live BTC candles/i)

    const liveQc = makeClient()
    liveQc.setQueryData(['candles', 'BTC', 30], candlesFixture)
    const liveHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      liveQc
    )
    expect(liveHtml).toContain('data-series-source="live"')
    expect(liveHtml).not.toMatch(/Loading live BTC candles|unavailable|refresh failed|Partial live/i)
  })
})
