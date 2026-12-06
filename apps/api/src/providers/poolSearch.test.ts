import { describe, expect, it } from 'vitest'
import { resolveMarket } from '@tapelab/strategy-core'
import { poolsFromSearch } from './poolSearch'

describe('pool search', () => {
  it('keeps Uniswap pools and names the network', () => {
    const hits = poolsFromSearch({
      data: [
        {
          id: 'eth_0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
          attributes: { address: '0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640', name: 'WETH / USDC 0.05%' },
          relationships: { dex: { data: { id: 'uniswap_v3' } } },
        },
        {
          attributes: { address: '0x1111111111111111111111111111111111111111', name: 'WETH / USDC' },
          relationships: { dex: { data: { id: 'sushiswap' } }, network: { data: { id: 'eth' } } },
        },
      ],
    })
    expect(hits).toEqual([{ symbol: 'eth:0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', label: 'WETH/USDC · Ethereum' }])
  })

  it('adds the Uniswap version when two pools share a name', () => {
    const hits = poolsFromSearch({
      data: [
        {
          id: 'eth_0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc',
          attributes: { address: '0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc', name: 'WETH / USDC' },
          relationships: { dex: { data: { id: 'uniswap_v2' } } },
        },
        {
          id: 'eth_0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640',
          attributes: { address: '0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640', name: 'WETH / USDC 0.05%' },
          relationships: { dex: { data: { id: 'uniswap_v3' } } },
        },
        {
          id: 'eth_0xa43fe16908251ee70ef74718545e4fe6c5ccec9f',
          attributes: { address: '0xa43fe16908251ee70ef74718545e4fe6c5ccec9f', name: 'PEPE / WETH' },
          relationships: { dex: { data: { id: 'uniswap_v2' } } },
        },
      ],
    })
    expect(hits.map((hit) => hit.label)).toEqual(['WETH/USDC · Ethereum · v2', 'WETH/USDC · Ethereum · v3'])
  })

  it('resolves a searched pool address', () => {
    expect(resolveMarket('uniswap', 'base:0x6c561B446416E1A00E8E93E221854D6EA4171372')?.symbol).toBe('base:0x6c561b446416e1a00e8e93e221854d6ea4171372')
  })
})
