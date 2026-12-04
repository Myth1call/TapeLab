import type { Candle, SeriesRef } from './types'

export function sma(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null)
  if (period < 1) return out
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null)
  if (period < 1 || values.length < period) return out
  let sum = 0
  for (let i = 0; i < period; i++) sum += values[i]
  let prev = sum / period
  out[period - 1] = prev
  const k = 2 / (period + 1)
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

/** Wilder RSI. Index `period` is the first defined value (needs `period` changes). */
export function rsi(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null)
  if (period < 2 || closes.length <= period) return out
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1]
    if (delta >= 0) gain += delta
    else loss -= delta
  }
  gain /= period
  loss /= period
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
  for (let i = period + 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1]
    const g = delta > 0 ? delta : 0
    const l = delta < 0 ? -delta : 0
    gain = (gain * (period - 1) + g) / period
    loss = (loss * (period - 1) + l) / period
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
  }
  return out
}

export function priceChangePct(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null)
  if (period < 1) return out
  for (let i = period; i < closes.length; i++) {
    const prev = closes[i - period]
    if (prev === 0) continue
    out[i] = ((closes[i] - prev) / prev) * 100
  }
  return out
}

export interface MacdSeries {
  line: (number | null)[]
  signal: (number | null)[]
  histogram: (number | null)[]
}

export function macd(closes: number[], fast = 12, slow = 26, signalPeriod = 9): MacdSeries {
  const fastEma = ema(closes, fast)
  const slowEma = ema(closes, slow)
  const line: (number | null)[] = closes.map((_, i) => {
    if (fastEma[i] == null || slowEma[i] == null) return null
    return (fastEma[i] as number) - (slowEma[i] as number)
  })
  const compact: number[] = []
  const indexes: number[] = []
  line.forEach((value, index) => {
    if (value != null) {
      compact.push(value)
      indexes.push(index)
    }
  })
  const signalCompact = ema(compact, signalPeriod)
  const signal: (number | null)[] = Array(closes.length).fill(null)
  const histogram: (number | null)[] = Array(closes.length).fill(null)
  signalCompact.forEach((value, compactIndex) => {
    if (value == null) return
    const index = indexes[compactIndex]
    signal[index] = value
    histogram[index] = (line[index] as number) - value
  })
  return { line, signal, histogram }
}

export function seriesKey(series: SeriesRef): string {
  return JSON.stringify(series)
}

export function computeSeries(series: SeriesRef, candles: Candle[]): (number | null)[] {
  const closes = candles.map((candle) => candle.close)
  switch (series.indicator) {
    case 'PRICE':
      return closes
    case 'VOLUME': {
      const volumes = candles.map((candle) => candle.volume)
      const period = series.period ?? 1
      return period <= 1 ? volumes : sma(volumes, period)
    }
    case 'RSI':
      return rsi(closes, series.period ?? 14)
    case 'SMA':
      return sma(closes, series.period ?? 20)
    case 'EMA':
      return ema(closes, series.period ?? 21)
    case 'PRICE_CHANGE':
      return priceChangePct(closes, series.period ?? 1)
    case 'MACD':
      return macd(closes, series.fast ?? 12, series.slow ?? 26, series.signal ?? 9).histogram
    default:
      return Array(candles.length).fill(null)
  }
}

export function buildSeriesCache(candles: Candle[], seriesList: SeriesRef[]): Map<string, (number | null)[]> {
  const cache = new Map<string, (number | null)[]>()
  for (const series of seriesList) {
    const key = seriesKey(series)
    if (!cache.has(key)) cache.set(key, computeSeries(series, candles))
  }
  return cache
}
