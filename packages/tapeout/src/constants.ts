import { defineChain } from 'viem'

/**
 * Addresses listed in TAP-02 deployments for X Layer (chain 196) and checked
 * against rpc.xlayer.tech while building TapeLab. The factory is not sealed.
 * Cerebr is a third-party processor used only as a public reference circuit.
 */
export const XLAYER_FACTORY = '0x1f09DAeFA827f02CBb40967cc91b259763760761' as const
export const XLAYER_CIRCUIT_BEACON = '0xf70d1ed4f62CF3780157B0b421b7E2F45bD0991C' as const
export const XLAYER_CIRCUIT_IMPLEMENTATION = '0x977f217887E085D298Cb3819cDAD5A0ee35F29B2' as const
export const CEREBR_PROCESSOR = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF' as const
export const CEREBR_AND_CIRCUIT_ID = 1n
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const
export const DEFAULT_XLAYER_RPC = 'https://rpc.xlayer.tech'

export const xLayer = defineChain({
  id: 196,
  name: 'X Layer',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: [DEFAULT_XLAYER_RPC] },
  },
  blockExplorers: {
    default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer' },
  },
  contracts: {
    multicall3: { address: MULTICALL3 },
  },
})
