import { INTERVALS, type Candle, type CandleBook, type Interval, type SeriesRef, type PriceSource } from './types'

export const INTERVAL_MS: Record<Interval, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
}

export function finestInterval(intervals: Interval[], fallback: Interval): Interval {
  const list = intervals.length > 0 ? intervals : [fallback]
  return list.reduce((best, item) => (INTERVAL_MS[item] < INTERVAL_MS[best] ? item : best))
}

/** Last source bar whose close is at or before the clock bar's close. A higher timeframe stays hidden until it closes. */
export function alignSeries(
  source: Candle[],
  values: (number | null)[],
  clock: Candle[],
  sourceInterval: Interval,
  clockInterval: Interval,
): (number | null)[] {
  const sourceMs = INTERVAL_MS[sourceInterval]
  const clockMs = INTERVAL_MS[clockInterval]
  const out: (number | null)[] = Array.from({ length: clock.length }, () => null)
  let j = -1
  for (let i = 0; i < clock.length; i++) {
    const clockClose = clock[i].time + clockMs
    while (j + 1 < source.length && source[j + 1].time + sourceMs <= clockClose) j++
    if (j >= 0) out[i] = values[j] ?? null
  }
  return out
}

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

export function relativeVolume(
  volumes: number[],
  period: number,
): (number | null)[] {
  const out: (number | null)[] =
    Array(volumes.length).fill(null)

  if (!Number.isInteger(period) || period < 1) {
    return out
  }

  const average = sma(volumes, period)

  for (let i = period; i < volumes.length; i++) {
    const avg = average[i - 1]

    if (avg == null || avg <= 0) continue

    out[i] = volumes[i] / avg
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

export function getPriceSource(
  candle: Candle,
  source: PriceSource = 'close',
): number {
  switch (source) {
    case 'open':
      return candle.open

    case 'high':
      return candle.high

    case 'low':
      return candle.low

    case 'hl2':
      return (candle.high + candle.low) / 2

    case 'hlc3':
      return (
        candle.high +
        candle.low +
        candle.close
      ) / 3

    case 'ohlc4':
      return (
        candle.open +
        candle.high +
        candle.low +
        candle.close
      ) / 4

    case 'close':
    default:
      return candle.close
  }
}

export function computeSeries(series: SeriesRef, candles: Candle[]): (number | null)[] {
  const closes = candles.map((candle) => candle.close)
  switch (series.indicator) {
    case 'PRICE':
      return closes
    case 'VOLUME': {
      const volumes = candles.map((candle) => candle.volume)

      const volumeType = series.volumeType ??
        ((series.period ?? 1) <= 1 ? 'current' : 'average')

      const period = series.period ??
        (volumeType === 'current' ? 1 : 20)

      if (volumeType === 'current') {
        return volumes
      }

      if (volumeType === 'average') {
        return sma(volumes, period)
      }

      if (volumeType === 'relative') {
        return relativeVolume(volumes, period)
      }

      return Array(candles.length).fill(null)
    }
    case 'RSI': {
      const values = candles.map((candle) =>
        getPriceSource(
          candle,
          series.source ?? 'close',
        )
      )

      return rsi(values, series.period ?? 14)
    }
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

export function buildSeriesCache(candles: Candle[], seriesList: SeriesRef[], book?: CandleBook): Map<string, (number | null)[]> {
  const cache = new Map<string, (number | null)[]>()
  for (const series of seriesList) {
    const key = seriesKey(series)
    if (cache.has(key)) continue
    const source = series.interval ? book?.byInterval?.[series.interval] : undefined
    if (source && book?.clockInterval && series.interval) {
      const values = computeSeries(series, source)
      const sameClock =
        series.interval === book.clockInterval &&
        source.length === candles.length &&
        source[0]?.time === candles[0]?.time
      cache.set(key, sameClock ? values : alignSeries(source, values, candles, series.interval, book.clockInterval))
    } else {
      cache.set(key, computeSeries(series, candles))
    }
  }
  return cache
}

export function knownIntervals(seriesList: SeriesRef[]): Interval[] {
  const found = new Set<Interval>()
  for (const series of seriesList) {
    if (series.interval && (INTERVALS as readonly string[]).includes(series.interval)) found.add(series.interval)
  }
  return INTERVALS.filter((item) => found.has(item))
}
