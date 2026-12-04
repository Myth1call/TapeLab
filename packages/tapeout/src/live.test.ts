import { describe, expect, it } from 'vitest'
import { DOCUMENTED_AND_HEX } from '@tapelab/strategy-core'
import { CEREBR_PROCESSOR, XLAYER_FACTORY } from './constants'
import { createXLayerClient, probeTapeout, readProcessorFee } from './client'
import { factoryAbi } from './abi'

describe('X Layer TapeOut', () => {
  it('reads the factory, the frozen beacon, and evaluates Cerebr AND for real', async () => {
    const probe = await probeTapeout()
    expect(probe.chainId).toBe(196)
    expect(BigInt(probe.cpuCount)).toBeGreaterThan(0n)
    expect(probe.factorySealed).toBe(false)
    expect(probe.implementationMatchesTap02).toBe(true)
    expect(probe.isCpu).toBe(true)
    expect(probe.referenceMatchesDocumentedAnd).toBe(true)
    expect(probe.referenceNetlist.toLowerCase()).toBe(DOCUMENTED_AND_HEX)
    expect(probe.referenceInfo).toMatchObject({ nIn: 2, nOut: 1, nState: 0, gateCount: 2 })
    expect(probe.andTruthTable.map((row) => row.output)).toEqual([0, 0, 0, 1])
    expect(probe.tapeoutFeeWei).toBeTruthy()
    expect(BigInt(probe.tapeoutFeeWei ?? '0')).toBeGreaterThan(0n)

    const client = createXLayerClient()
    const notCpu = await client.readContract({
      address: XLAYER_FACTORY,
      abi: factoryAbi,
      functionName: 'isCPU',
      args: ['0x0000000000000000000000000000000000000001'],
    })
    expect(notCpu).toBe(false)
    const fee = await readProcessorFee(client, CEREBR_PROCESSOR)
    expect(fee).toBe(BigInt(probe.tapeoutFeeWei ?? '0'))
  })
})
