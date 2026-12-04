import { DOCUMENTED_AND_HEX, hexToBytes, unpackBits } from '@tapelab/strategy-core'
import {
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { beaconAbi, factoryAbi, processorAbi } from './abi'
import {
  CEREBR_AND_CIRCUIT_ID,
  CEREBR_PROCESSOR,
  DEFAULT_XLAYER_RPC,
  XLAYER_CIRCUIT_BEACON,
  XLAYER_CIRCUIT_IMPLEMENTATION,
  XLAYER_FACTORY,
  xLayer,
} from './constants'

export class TapeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TapeoutError'
  }
}

export function createXLayerClient(rpcUrl = process.env.XLAYER_RPC || DEFAULT_XLAYER_RPC) {
  return createPublicClient({
    chain: xLayer,
    transport: http(rpcUrl, { timeout: 60_000 }),
  })
}

export type XLayerClient = ReturnType<typeof createXLayerClient>

function asAddress(value: string, label: string): Address {
  try {
    return getAddress(value)
  } catch {
    throw new TapeoutError(`${label} is not an EVM address`)
  }
}

export function parseCircuitId(value: string): bigint {
  if (!/^\d+$/.test(value) || value === '0') throw new TapeoutError('Circuit id must be a positive integer')
  return BigInt(value)
}

export async function readProcessorFee(client: PublicClient, processor: Address): Promise<bigint> {
  try {
    return await client.readContract({
      address: processor,
      abi: processorAbi,
      functionName: 'TAPEOUT_FEE',
    })
  } catch (error) {
    throw new TapeoutError(`Could not read TAPEOUT_FEE() from ${processor}: ${shortError(error)}`)
  }
}

export interface CircuitOnChain {
  processor: Address
  id: string
  nIn: number
  nOut: number
  nState: number
  gateCount: number
  netlist: Hex
  blockNumber: string
}

export async function readCircuit(client: PublicClient, processor: string, id: string): Promise<CircuitOnChain> {
  const address = asAddress(processor, 'Processor')
  const circuitId = parseCircuitId(id)
  const blockNumber = await client.getBlockNumber()
  try {
    const [info, netlist] = await Promise.all([
      client.readContract({ address, abi: processorAbi, functionName: 'circuitInfo', args: [circuitId] }),
      client.readContract({ address, abi: processorAbi, functionName: 'netlist', args: [circuitId] }),
    ])
    const [nIn, nOut, nState, gateCount] = info
    return {
      processor: address,
      id,
      nIn,
      nOut,
      nState,
      gateCount,
      netlist,
      blockNumber: blockNumber.toString(),
    }
  } catch (error) {
    throw new TapeoutError(`Could not read circuit ${id} on ${address}: ${shortError(error)}`)
  }
}

export async function evalCircuitBatch(
  client: PublicClient,
  processor: Address,
  id: bigint,
  inputs: Hex[],
): Promise<Hex[]> {
  const outputs: Hex[] = []
  for (let offset = 0; offset < inputs.length; offset += 48) {
    const slice = inputs.slice(offset, offset + 48)
    const evaluated = await evalChunk(client, processor, id, slice)
    outputs.push(...evaluated)
  }
  return outputs
}

async function evalChunk(client: PublicClient, processor: Address, id: bigint, inputs: Hex[]): Promise<Hex[]> {
  try {
    const results = await client.multicall({
      allowFailure: false,
      batchSize: Math.max(inputs.length, 1),
      contracts: inputs.map((packed) => ({
        address: processor,
        abi: processorAbi,
        functionName: 'eval' as const,
        args: [id, packed] as const,
      })),
    })
    return results.map((item) => item as Hex)
  } catch (error) {
    if (inputs.length === 1) {
      throw new TapeoutError(`X Layer eval failed: ${shortError(error)}`)
    }
    const mid = Math.ceil(inputs.length / 2)
    const left = await evalChunk(client, processor, id, inputs.slice(0, mid))
    const right = await evalChunk(client, processor, id, inputs.slice(mid))
    return [...left, ...right]
  }
}

export function decisionFromOutput(output: Hex): [number, number] {
  const bytes = hexToBytes(output)
  const bits = unpackBits(bytes, 2)
  return [bits[0] ?? 0, bits[1] ?? 0]
}

export interface AndProbeRow {
  input: number
  output: number
}

export interface TapeoutProbe {
  chainId: number
  blockNumber: string
  rpcUrl: string
  factory: string
  cpuCount: string
  factorySealed: boolean
  beacon: string
  implementation: string
  implementationMatchesTap02: boolean
  referenceProcessor: string
  referenceCircuitId: string
  referenceNetlist: string
  referenceMatchesDocumentedAnd: boolean
  referenceInfo: { nIn: number; nOut: number; nState: number; gateCount: number }
  andTruthTable: AndProbeRow[]
  tapeoutFeeWei: string | null
  tapeoutFeeError: string | null
  isCpu: boolean
  note: string
}

export async function probeTapeout(client?: PublicClient): Promise<TapeoutProbe> {
  const rpc = createXLayerClient()
  const active = client ?? rpc
  const blockNumber = await active.getBlockNumber()
  const [cpuCount, factorySealed, implementation] = await Promise.all([
    active.readContract({ address: XLAYER_FACTORY, abi: factoryAbi, functionName: 'cpuCount' }),
    active.readContract({ address: XLAYER_FACTORY, abi: factoryAbi, functionName: 'isSealed' }),
    active.readContract({ address: XLAYER_CIRCUIT_BEACON, abi: beaconAbi, functionName: 'implementation' }),
  ])
  const info = await active.readContract({
    address: CEREBR_PROCESSOR,
    abi: processorAbi,
    functionName: 'circuitInfo',
    args: [CEREBR_AND_CIRCUIT_ID],
  })
  const netlist = await active.readContract({
    address: CEREBR_PROCESSOR,
    abi: processorAbi,
    functionName: 'netlist',
    args: [CEREBR_AND_CIRCUIT_ID],
  })
  const isCpu = await active.readContract({
    address: XLAYER_FACTORY,
    abi: factoryAbi,
    functionName: 'isCPU',
    args: [CEREBR_PROCESSOR],
  })
  const table = await evalCircuitBatch(
    active,
    CEREBR_PROCESSOR,
    CEREBR_AND_CIRCUIT_ID,
    ['0x00', '0x01', '0x02', '0x03'],
  )
  let tapeoutFeeWei: string | null = null
  let tapeoutFeeError: string | null = null
  try {
    tapeoutFeeWei = (await readProcessorFee(active, CEREBR_PROCESSOR)).toString()
  } catch (error) {
    tapeoutFeeError = error instanceof Error ? error.message : 'fee read failed'
  }
  const referenceMatchesDocumentedAnd = netlist.toLowerCase() === DOCUMENTED_AND_HEX.toLowerCase()
  return {
    chainId: xLayer.id,
    blockNumber: blockNumber.toString(),
    rpcUrl: process.env.XLAYER_RPC || DEFAULT_XLAYER_RPC,
    factory: XLAYER_FACTORY,
    cpuCount: cpuCount.toString(),
    factorySealed,
    beacon: XLAYER_CIRCUIT_BEACON,
    implementation,
    implementationMatchesTap02: implementation.toLowerCase() === XLAYER_CIRCUIT_IMPLEMENTATION.toLowerCase(),
    referenceProcessor: CEREBR_PROCESSOR,
    referenceCircuitId: CEREBR_AND_CIRCUIT_ID.toString(),
    referenceNetlist: netlist,
    referenceMatchesDocumentedAnd,
    referenceInfo: { nIn: info[0], nOut: info[1], nState: info[2], gateCount: info[3] },
    andTruthTable: table.map((output, input) => ({
      input,
      output: hexToBytes(output)[0] ?? 0,
    })),
    tapeoutFeeWei,
    tapeoutFeeError,
    isCpu,
    note: referenceMatchesDocumentedAnd
      ? 'Reference eval is Cerebr circuit #1, a published 2-NAND AND. It is not a TapeLab strategy circuit.'
      : 'Cerebr circuit #1 no longer matches the documented AND netlist. Raw bytes are returned without treating them as AND.',
  }
}

export function tapeoutCalldata(netlist: Hex, nIn: number, nOut: number): Hex {
  return encodeFunctionData({
    abi: processorAbi,
    functionName: 'tapeout',
    args: [netlist, nIn, nOut],
  })
}

export function decodeEvalOutput(data: Hex): Hex {
  return decodeFunctionResult({
    abi: processorAbi,
    functionName: 'eval',
    data,
  })
}

function shortError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.replace(/\s+/g, ' ')
    return message.length > 280 ? `${message.slice(0, 280)}…` : message
  }
  return 'unknown chain error'
}
