import type { Venue } from './types'

export interface Market {
  id: string
  venue: Venue
  label: string
  /** Passed to the data provider. Binance uses a ticker. Uniswap uses network:pool. */
  symbol: string
}

export const MARKETS: Market[] = [
  { id: 'BTCUSDT', venue: 'binance', label: 'BTCUSDT', symbol: 'BTCUSDT' },
  { id: 'ETHUSDT', venue: 'binance', label: 'ETHUSDT', symbol: 'ETHUSDT' },
  { id: 'SOLUSDT', venue: 'binance', label: 'SOLUSDT', symbol: 'SOLUSDT' },
  { id: 'BNBUSDT', venue: 'binance', label: 'BNBUSDT', symbol: 'BNBUSDT' },
  { id: 'XRPUSDT', venue: 'binance', label: 'XRPUSDT', symbol: 'XRPUSDT' },
  { id: 'DOGEUSDT', venue: 'binance', label: 'DOGEUSDT', symbol: 'DOGEUSDT' },
  { id: 'OKBUSDT', venue: 'binance', label: 'OKBUSDT', symbol: 'OKBUSDT' },
  { id: 'AVAXUSDT', venue: 'binance', label: 'AVAXUSDT', symbol: 'AVAXUSDT' },
  { id: 'LINKUSDT', venue: 'binance', label: 'LINKUSDT', symbol: 'LINKUSDT' },
  {
    id: 'eth-weth-usdc',
    venue: 'uniswap',
    label: 'WETH/USDC · Ethereum',
    symbol: 'eth:0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
  },
  {
    id: 'eth-weth-usdt',
    venue: 'uniswap',
    label: 'WETH/USDT · Ethereum',
    symbol: 'eth:0x11b815efb8f581194ae79006d24e0d814b7697f6',
  },
  {
    id: 'xlayer-usdc-wokb',
    venue: 'uniswap',
    label: 'USDC/WOKB · X Layer',
    symbol: 'x-layer:0x9f73888fb725a3409548bc8d2e42365ac063e148',
  },
  {
    id: 'arbitrum-weth-usdc',
    venue: 'uniswap',
    label: 'WETH/USDC · Arbitrum',
    symbol: 'arbitrum:0xc6962004f452be9203591991d15f6b388e09e8d0',
  },
  {
    id: 'arbitrum-weth-usdt',
    venue: 'uniswap',
    label: 'WETH/USDT · Arbitrum',
    symbol: 'arbitrum:0x641c00a822e8b671738d32a431a4fb6074e5c79d',
  },
  {
    id: 'base-weth-usdc',
    venue: 'uniswap',
    label: 'WETH/USDC · Base',
    symbol: 'base:0x6c561b446416e1a00e8e93e221854d6ea4171372',
  },
  {
    id: 'base-cbbtc-usdc',
    venue: 'uniswap',
    label: 'cbBTC/USDC · Base',
    symbol: 'base:0xfbb6eed8e7aa03b138556eedaf5d271a5e1e43ef',
  },
  {
    id: 'optimism-weth-usdc',
    venue: 'uniswap',
    label: 'WETH/USDC · Optimism',
    symbol: 'optimism:0xc1738d90e2e26c35784a0d3e3d8a9f795074bca4',
  },
  {
    id: 'optimism-weth-usdt',
    venue: 'uniswap',
    label: 'WETH/USDT · Optimism',
    symbol: 'optimism:0xc858a329bf053be78d6239c4a4343b8fbd21472b',
  },
  {
    id: 'polygon-weth-usdt',
    venue: 'uniswap',
    label: 'WETH/USDT · Polygon',
    symbol: 'polygon_pos:0xbb98b3d2b18aef63a3178023a920971cf5f29be4',
  },
  {
    id: 'unichain-weth-usdc',
    venue: 'uniswap',
    label: 'WETH/USDC · Unichain',
    symbol: 'unichain:0x8927058918e3cff6f55efe45a58db1be1f069e49',
  },
]

export function marketsFor(venue: Venue): Market[] {
  return MARKETS.filter((market) => market.venue === venue)
}

export function marketById(id: string): Market | undefined {
  return MARKETS.find((market) => market.id === id)
}

export function marketByPool(symbol: string): Market | undefined {
  const key = symbol.toLowerCase()
  return MARKETS.find((market) => market.symbol.toLowerCase() === key)
}

export function defaultMarket(venue: Venue): Market {
  const market = marketsFor(venue)[0]
  if (!market) throw new Error(`No markets for ${venue}`)
  return market
}

export function resolveMarket(venue: Venue, id: string): { symbol: string; label: string } | null {
  const listed = marketById(id)
  if (listed?.venue === venue) return { symbol: listed.symbol, label: listed.label }
  if (venue === 'binance' && /^[A-Za-z0-9]{5,20}$/.test(id)) {
    const symbol = id.toUpperCase()
    return { symbol, label: symbol }
  }
  const pool = /^([a-z0-9_-]{2,32}):(0x[a-fA-F0-9]{40})$/.exec(id)
  if (venue === 'uniswap' && pool) return { symbol: `${pool[1]}:${pool[2].toLowerCase()}`, label: id }
  return null
}
