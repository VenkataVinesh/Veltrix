import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { HeroCanvas, getHeroSeries } from '@/components/hero-canvas'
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

describe('hero synthetic fallback disclosure', () => {
  it('returns synthetic flag from getHeroSeries and marks HeroCanvas when fewer than 9 finite closes are available', () => {
    expect(getHeroSeries([]).isSynthetic).toBe(true)
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8]).isSynthetic).toBe(true)
    expect(getHeroSeries([1, 2, 3, 4, 5, 6, 7, 8, Number.NaN]).isSynthetic).toBe(true)

    const liveCloses = candlesFixture.candles.map((c) => c.c)
    const resolvedLive = getHeroSeries(liveCloses)
    expect(resolvedLive.isSynthetic).toBe(false)
    expect(resolvedLive.data).toEqual(liveCloses)

    const emptyHtml = renderToStaticMarkup(React.createElement(HeroCanvas, { series: [] }))
    expect(emptyHtml).toContain('data-series-source="synthetic"')

    const shortHtml = renderToStaticMarkup(
      React.createElement(HeroCanvas, { series: [1, 2, 3, 4, 5, 6, 7, 8] })
    )
    expect(shortHtml).toContain('data-series-source="synthetic"')

    const invalidHtml = renderToStaticMarkup(
      React.createElement(HeroCanvas, { series: [1, 2, 3, 4, 5, 6, 7, 8, Number.NaN] })
    )
    expect(invalidHtml).toContain('data-series-source="synthetic"')

    const liveHtml = renderToStaticMarkup(
      React.createElement(HeroCanvas, { series: liveCloses })
    )
    expect(liveHtml).toContain('data-series-source="live"')
  })

  it('discloses the synthetic hero wave on LandingView instead of claiming live BTC', () => {
    const qc = makeClient()
    qc.setQueryData(['quotes', 'landing'], {
      quotes: [{ symbol: 'BTC', name: 'Bitcoin', price: 90000, change: 1.5, assetType: 'crypto', source: 'coingecko' }],
    })

    const html = renderWithQueryClient(React.createElement(LandingView), qc)

    expect(html).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(html).toMatch(/synthetic placeholder/i)
    expect(html).toContain('data-series-source="synthetic"')
  })

  it('reports live feed unavailability when BTC candles fail or return too few points on LandingView', () => {
    const failedQc = makeClient()
    const query = failedQc.getQueryCache().build(failedQc, { queryKey: ['candles', 'BTC', 30] })
    query.setState({ status: 'error', error: new Error('CoinGecko 429'), errorUpdatedAt: Date.now(), fetchStatus: 'idle' })

    const failedHtml = renderWithQueryClient(React.createElement(LandingView), failedQc)
    expect(failedHtml).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(failedHtml).toMatch(/synthetic placeholder/i)
    expect(failedHtml).toMatch(/unavailable/i)
    expect(failedHtml).toContain('data-series-source="synthetic"')

    const shortQc = makeClient()
    shortQc.setQueryData(['candles', 'BTC', 30], {
      symbol: 'BTC',
      candles: candlesFixture.candles.slice(0, 5),
    })

    const shortHtml = renderWithQueryClient(React.createElement(LandingView), shortQc)
    expect(shortHtml).not.toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(shortHtml).toMatch(/synthetic placeholder/i)
    expect(shortHtml).toMatch(/unavailable/i)
    expect(shortHtml).toContain('data-series-source="synthetic"')
  })

  it('describes live 30-day Bitcoin data on LandingView once enough candles arrive', () => {
    const qc = makeClient()
    qc.setQueryData(['candles', 'BTC', 30], candlesFixture)

    const html = renderWithQueryClient(React.createElement(LandingView), qc)

    expect(html).toContain('data-series-source="live"')
    expect(html).toMatch(/the shape above is the last 30 days of\s+Bitcoin/i)
    expect(html).not.toMatch(/synthetic placeholder/i)
  })

  it('discloses the synthetic hero wave on AuthLayout until live candles arrive', () => {
    const emptyQc = makeClient()
    const fallbackHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      emptyQc
    )
    expect(fallbackHtml).toContain('data-series-source="synthetic"')
    expect(fallbackHtml).toMatch(/synthetic placeholder/i)

    const liveQc = makeClient()
    liveQc.setQueryData(['candles', 'BTC', 30], candlesFixture)
    const liveHtml = renderWithQueryClient(
      React.createElement(AuthLayout, null, React.createElement('div', null, 'Form')),
      liveQc
    )
    expect(liveHtml).toContain('data-series-source="live"')
    expect(liveHtml).not.toMatch(/synthetic placeholder/i)
  })
})
