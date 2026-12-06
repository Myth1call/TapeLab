export interface PoolSearchHit {
  symbol: string
  label: string
}

const NETWORKS: Record<string, string> = {
  eth: 'Ethereum',
  'x-layer': 'X Layer',
  base: 'Base',
  arbitrum: 'Arbitrum',
  optimism: 'Optimism',
  polygon_pos: 'Polygon',
  bsc: 'BNB Chain',
  avax: 'Avalanche',
  unichain: 'Unichain',
}

export function networkLabel(id: string): string {
  return NETWORKS[id] ?? id.split(/[_-]/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ')
}

export function pairLabel(name: string): string {
  return name.replace(/\s+[0-9.]+%$/, '').replace(/\s*\/\s*/g, '/').trim()
}

const STABLES = new Set(['USDC', 'USDT'])

export function hasStableQuote(name: string): boolean {
  return pairLabel(name).split('·')[0].split('/').some((side) => STABLES.has(side.trim().toUpperCase()))
}

export function poolsFromSearch(body: unknown): PoolSearchHit[] {
  const rows = isRecord(body) && Array.isArray(body.data) ? body.data : []
  const hits: (PoolSearchHit & { version: string })[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!isRecord(row) || !isRecord(row.attributes) || !isRecord(row.relationships)) continue
    const dex = relationId(row.relationships.dex)
    const address = typeof row.attributes.address === 'string' ? row.attributes.address : ''
    const name = typeof row.attributes.name === 'string' ? row.attributes.name : ''
    const network = relationId(row.relationships.network) ?? networkFromId(row.id, address)
    if (!dex?.toLowerCase().includes('uniswap') || !network || !/^0x[a-fA-F0-9]{40}$/.test(address) || !name) continue
    if (!hasStableQuote(name)) continue
    const symbol = `${network}:${address.toLowerCase()}`
    if (seen.has(symbol)) continue
    seen.add(symbol)
    hits.push({ symbol, label: `${pairLabel(name)} · ${networkLabel(network)}`, version: dexVersion(dex) })
    if (hits.length === 8) break
  }
  const counts = new Map<string, number>()
  for (const hit of hits) counts.set(hit.label, (counts.get(hit.label) ?? 0) + 1)
  return hits.map((hit) => ({
    symbol: hit.symbol,
    label: (counts.get(hit.label) ?? 0) > 1 && hit.version ? `${hit.label} · ${hit.version}` : hit.label,
  }))
}

function dexVersion(dex: string): string {
  const match = dex.toLowerCase().match(/v(\d)/)
  return match ? `v${match[1]}` : ''
}

function networkFromId(id: unknown, address: string): string | null {
  if (typeof id !== 'string') return null
  const suffix = `_${address.toLowerCase()}`
  const raw = id.toLowerCase()
  if (!raw.endsWith(suffix) || raw.length <= suffix.length) return null
  return raw.slice(0, -suffix.length)
}

function relationId(value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.data)) return null
  return typeof value.data.id === 'string' ? value.data.id : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
