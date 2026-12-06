import { booleanDecision, collectLeaves, decisionExprs, decodeDecision, leafKey } from './expr'
import { bytesToHex, encodeNands, evalNetlist, type NandGate } from './netlist'
import type { CompiledCircuit, Decision, Expr, StrategyIR } from './types'

class NetlistBuilder {
  private readonly gates: NandGate[] = []
  private readonly memo = new Map<string, number>()

  constructor(readonly nIn: number) {}

  input(index: number): number {
    return 2 + index
  }

  nand(a: number, b: number): number {
    if (a > b) [a, b] = [b, a]
    if (a === 0 || b === 0) return 1
    if (a === 1 && b === 1) return 0
    if (a === 1) return this.not(b)
    if (b === 1) return this.not(a)
    const key = `${a}:${b}`
    const cached = this.memo.get(key)
    if (cached != null) return cached
    const signal = this.emit(a, b)
    this.memo.set(key, signal)
    return signal
  }

  not(signal: number): number {
    if (signal === 0) return 1
    if (signal === 1) return 0
    return this.nand(signal, signal)
  }

  and(a: number, b: number): number {
    if (a === 0 || b === 0) return 0
    if (a === 1) return b
    if (b === 1) return a
    return this.not(this.nand(a, b))
  }

  or(a: number, b: number): number {
    if (a === 1 || b === 1) return 1
    if (a === 0) return b
    if (b === 0) return a
    return this.nand(this.not(a), this.not(b))
  }

  /**
   * TAP-02 requires the last nOut signals to be the outputs, and outputs must
   * be produced by elements. Helper inversions are emitted first, then one raw
   * NAND per output so the final records are exactly the output bits.
   */
  finishOutputs(values: number[]): void {
    const inverted = values.map((value) => this.invertForCopy(value))
    for (const inv of inverted) this.emit(inv, 1)
  }

  private invertForCopy(signal: number): number {
    if (signal === 0) return 1
    if (signal === 1) return 0
    return this.nand(signal, 1)
  }

  private emit(a: number, b: number): number {
    const signal = 2 + this.nIn + this.gates.length
    this.gates.push({ a, b })
    return signal
  }

  snapshot(): { gates: NandGate[]; nIn: number } {
    return { gates: this.gates, nIn: this.nIn }
  }
}

function compileExpr(expr: Expr, builder: NetlistBuilder, inputs: Map<string, number>): number {
  if (expr.type === 'condition' || expr.type === 'pnl') return inputs.get(leafKey(expr)) ?? 0
  if (expr.type === 'NOT') return builder.not(compileExpr(expr.inputs[0], builder, inputs))
  return expr.inputs.slice(1).reduce((acc, input) => {
    const next = compileExpr(input, builder, inputs)
    return expr.type === 'AND' ? builder.and(acc, next) : builder.or(acc, next)
  }, compileExpr(expr.inputs[0], builder, inputs))
}

export function compileCircuit(ir: StrategyIR): CompiledCircuit {
  if (!ir.entry && !ir.exit) throw new Error('Strategy has no BUY or SELL rule')
  const leaves = collectLeaves(ir)
  const builder = new NetlistBuilder(leaves.length)
  const inputs = new Map(leaves.map((leaf, index) => [leafKey(leaf), builder.input(index)]))
  const decision = decisionExprs(ir)
  const buyRaw = decision.buy ? compileExpr(decision.buy, builder, inputs) : 0
  const sellRaw = decision.sell ? compileExpr(decision.sell, builder, inputs) : 0
  const buy = builder.and(buyRaw, builder.not(sellRaw))
  const sell = builder.and(sellRaw, builder.not(buyRaw))
  builder.finishOutputs([buy, sell])
  const { gates, nIn } = builder.snapshot()
  const netlist = encodeNands(gates)
  return {
    netlist,
    netlistHex: bytesToHex(netlist),
    nIn,
    nOut: 2,
    gateCount: gates.length,
    leaves,
  }
}

export function circuitDecision(circuit: CompiledCircuit, bits: boolean[]): Decision {
  const outputs = evalNetlist(circuit.netlist, circuit.nIn, circuit.nOut, bits.map((bit) => (bit ? 1 : 0)))
  return decodeDecision(outputs)
}

export function assertCircuitMatchesBoolean(ir: StrategyIR, circuit: CompiledCircuit): void {
  const width = circuit.nIn
  const combinations = 1 << width
  for (let mask = 0; mask < combinations; mask++) {
    const bits = Array.from({ length: width }, (_, index) => ((mask >> index) & 1) === 1)
    const fromCircuit = circuitDecision(circuit, bits)
    const fromBoolean = booleanDecision(ir, bits)
    if (fromCircuit !== fromBoolean) {
      throw new Error(`Circuit disagreed with the boolean expression at input ${mask}: ${fromCircuit} vs ${fromBoolean}`)
    }
  }
}
