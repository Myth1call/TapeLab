import {
  LIMITS,
  fillSizeFrom,
  startRuleRun,
  usesSequential,
  decodeDecision,
  inputBits,
  packBits,
  bytesToHex,
  runBacktest,
  type Candle,
  type CandleBook,
  type Decision,
  type StrategyIR,
  type StrategySettings,
} from '@tapelab/strategy-core'
import {
  TapeoutError,
  decisionFromOutput,
  evalCircuitBatch,
  readCircuit,
  type XLayerClient,
} from '@tapelab/tapeout'
import type { Hex } from 'viem'

function orderLabels(ir: StrategyIR, positionSize: number) {
  const buy = ir.entry?.sizeMode === 'quote' && ir.entry.size != null
    ? `${ir.entry.size} USDT`
    : `${ir.entry?.sizeMode === 'percent' && ir.entry.size != null ? ir.entry.size : positionSize * 100}%`
  const sell = ir.exit?.sizeMode === 'quote' && ir.exit.size != null
    ? `${ir.exit.size} USDT`
    : `${ir.exit?.sizeMode === 'percent' && ir.exit.size != null ? ir.exit.size : 100}%`
  return { buySize: buy, sellSize: sell }
}

export class BacktestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'BacktestError'
  }
}

export async function simulateStrategy(input: {
  ir: StrategyIR
  settings: StrategySettings
  candles: Candle[]
  book?: CandleBook
  mode: 'demo' | 'tapeout'
  netlistHex: string
  nIn: number
  nOut: number
  gateCount: number
  processorAddress: string | null
  circuitId: string | null
  client: XLayerClient
}) {
  if (input.candles.length < 2) {
    throw new BacktestError('The price feed returned fewer than two candles for that range.', 400, 'NO_CANDLES')
  }
  if (input.candles.length > LIMITS.maxCandles) {
    throw new BacktestError(
      `This range has ${input.candles.length} candles. TapeLab caps a run at ${LIMITS.maxCandles}. Shorten the history or use a higher timeframe on the blocks.`,
      400,
      'TOO_MANY_CANDLES',
    )
  }

  const executionBase = {
    netlist: input.netlistHex,
    nIn: input.nIn,
    nOut: input.nOut,
    gateCount: input.gateCount,
    processor: input.processorAddress,
    circuitId: input.circuitId,
  }

  if (input.mode === 'demo') {
    const simulation = runBacktest({
      candles: input.candles,
      ir: input.ir,
      book: input.book,
      initialCapital: input.settings.initialCapital,
      feeRate: input.settings.feeRate,
      positionSize: input.settings.positionSize,
      entrySize: fillSizeFrom(input.ir.entry),
      exitSize: fillSizeFrom(input.ir.exit),
      entryRepeat: input.ir.entry?.repeat === true,
      exitRepeat: input.ir.exit?.repeat !== false,
      entryLimit: input.ir.entry?.repeatLimit,
      exitLimit: input.ir.exit?.repeatLimit,
    })
    return {
      ...simulation,
      execution: {
        ...executionBase,
        ...orderLabels(input.ir, input.settings.positionSize),
        mode: 'demo' as const,
        sampleSource: 'local-simulator' as const,
        evalCalls: 0,
        chunks: 0,
        blockNumber: null,
        sampleInput: null,
        sampleOutput: null,
        note: 'Demo mode. Buy, sell and hold came from the local TAP-02 NAND simulator in this process. No X Layer eth_call evaluated this strategy.',
      },
    }
  }

  if (!input.processorAddress || !input.circuitId) {
    throw new BacktestError(
      'This strategy has no published TapeOut circuit. Demo mode can run the same netlist locally. Publishing requires a wallet, NAND transistors and the live tape-out fee.',
      409,
      'CIRCUIT_NOT_PUBLISHED',
      executionBase,
    )
  }
  if (input.candles.length > LIMITS.maxTapeoutCandles) {
    throw new BacktestError(
      `TapeOut mode evaluates every warmed-up candle with eth_call. This range has ${input.candles.length} candles; the cap is ${LIMITS.maxTapeoutCandles}. Narrow the range, raise a block timeframe, or run Demo mode.`,
      400,
      'TAPEOUT_RANGE',
    )
  }

  let chain
  try {
    chain = await readCircuit(input.client, input.processorAddress, input.circuitId)
  } catch (error) {
    throw new BacktestError(error instanceof Error ? error.message : 'Chain read failed', 502, 'CHAIN_READ')
  }
  if (chain.nState !== 0) {
    throw new BacktestError('The published circuit has latches. TapeLab only evaluates combinational circuits with eval().', 400, 'HAS_LATCH')
  }
  if (chain.netlist.toLowerCase() !== input.netlistHex.toLowerCase() || chain.nIn !== input.nIn || chain.nOut !== input.nOut) {
    throw new BacktestError(
      'The on-chain netlist does not match the strategy compiled in TapeLab. Publish again after editing the graph.',
      409,
      'NETLIST_MISMATCH',
      { chainNetlist: chain.netlist, localNetlist: input.netlistHex },
    )
  }

  const sizing = {
    initialCapital: input.settings.initialCapital,
    feeRate: input.settings.feeRate,
    positionSize: input.settings.positionSize,
    entrySize: fillSizeFrom(input.ir.entry),
    exitSize: fillSizeFrom(input.ir.exit),
    entryRepeat: input.ir.entry?.repeat === true,
    exitRepeat: input.ir.exit?.repeat !== false,
    entryLimit: input.ir.entry?.repeatLimit,
    exitLimit: input.ir.exit?.repeatLimit,
  }

  if (usesSequential(input.ir)) {
    const run = startRuleRun({ candles: input.candles, ir: input.ir, book: input.book, ...sizing })
    let evalCalls = 0
    let sampleInput: Hex | undefined
    let sampleOutput: Hex | undefined
    for (let index = 0; index < input.candles.length - 1; index++) {
      const preview = run.bitsAt(index)
      let signal: Decision = 'HOLD'
      if (preview.bits) {
        const packedOne = bytesToHex(packBits(preview.bits)) as Hex
        let outputs: Hex[]
        try {
          outputs = await evalCircuitBatch(input.client, chain.processor, BigInt(input.circuitId), [packedOne])
        } catch (error) {
          const message = error instanceof TapeoutError ? error.message : 'TapeOut eval failed'
          throw new BacktestError(message, 502, 'EVAL_FAILED')
        }
        if (outputs.length !== 1) {
          throw new BacktestError('The processor returned a different number of results than TapeLab sent.', 502, 'EVAL_LENGTH')
        }
        const [buy, sell] = decisionFromOutput(outputs[0])
        signal = decodeDecision([buy, sell])
        evalCalls += 1
        sampleInput ??= packedOne
        sampleOutput ??= outputs[0]
      }
      run.apply(index, signal, preview.lotSell)
    }
    if (evalCalls === 0 || !sampleInput || !sampleOutput) {
      throw new BacktestError('Indicators never left their warmup period. Use a longer history or a shorter indicator period.', 400, 'WARMUP')
    }
    const simulation = run.finish()
    return {
      ...simulation,
      execution: {
        ...executionBase,
        ...orderLabels(input.ir, input.settings.positionSize),
        mode: 'tapeout' as const,
        sampleSource: 'xlayer-eth_call' as const,
        evalCalls,
        chunks: evalCalls,
        blockNumber: chain.blockNumber,
        processor: chain.processor,
        sampleInput,
        sampleOutput,
        note: `TapeOut mode. ${evalCalls} combinational eval() calls ran on X Layer at block ${chain.blockNumber}, one candle at a time, because take profit, stop loss, and PnL depend on earlier fills. These are view calls, not paid transactions. Indicator math stayed off-chain; the circuit only combined the boolean signals.`,
      },
    }
  }

  const rows = inputBits(input.candles, input.ir, input.book)
  if (rows.length === 0) {
    throw new BacktestError('Indicators never left their warmup period. Use a longer history or a shorter indicator period.', 400, 'WARMUP')
  }
  const packed = rows.map((row) => bytesToHex(packBits(row.bits)) as Hex)
  let outputs: Hex[]
  try {
    outputs = await evalCircuitBatch(input.client, chain.processor, BigInt(input.circuitId), packed)
  } catch (error) {
    const message = error instanceof TapeoutError ? error.message : 'TapeOut eval failed'
    throw new BacktestError(message, 502, 'EVAL_FAILED')
  }
  if (outputs.length !== rows.length) {
    throw new BacktestError('The processor returned a different number of results than TapeLab sent.', 502, 'EVAL_LENGTH')
  }

  const decisions: Decision[] = input.candles.map(() => 'HOLD')
  outputs.forEach((output, index) => {
    const [buy, sell] = decisionFromOutput(output)
    decisions[rows[index].index] = decodeDecision([buy, sell])
  })
  const simulation = runBacktest({
    candles: input.candles,
    decisions,
    ...sizing,
  })
  return {
    ...simulation,
    execution: {
      ...executionBase,
      ...orderLabels(input.ir, input.settings.positionSize),
      mode: 'tapeout' as const,
      sampleSource: 'xlayer-eth_call' as const,
      evalCalls: rows.length,
      chunks: Math.ceil(rows.length / 48),
      blockNumber: chain.blockNumber,
      processor: chain.processor,
      sampleInput: packed[0],
      sampleOutput: outputs[0],
      note: `TapeOut mode. ${rows.length} combinational eval() calls ran on X Layer at block ${chain.blockNumber} through Multicall3. These are view calls, not paid transactions. Indicator math stayed off-chain; the circuit only combined the boolean signals.`,
    },
  }
}
