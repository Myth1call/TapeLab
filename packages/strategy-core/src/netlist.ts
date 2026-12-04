export interface NandGate {
  a: number
  b: number
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '0x'
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex
  if (clean.length % 2 !== 0) throw new Error('Invalid hex length')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function encodeNands(gates: NandGate[]): Uint8Array {
  const bytes = new Uint8Array(gates.length * 7)
  gates.forEach((gate, index) => {
    const offset = index * 7
    bytes[offset] = 0x00
    writeU24(bytes, offset + 1, gate.a)
    writeU24(bytes, offset + 4, gate.b)
  })
  return bytes
}

function writeU24(bytes: Uint8Array, offset: number, value: number) {
  if (value < 0 || value > 0xffffff) throw new Error('Signal index does not fit in 24 bits')
  bytes[offset] = (value >> 16) & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
  bytes[offset + 2] = value & 0xff
}

function readU24(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2]
}

export function decodeNands(bytes: Uint8Array): NandGate[] {
  if (bytes.length % 7 !== 0) throw new Error('NAND netlist length is not a multiple of 7')
  const gates: NandGate[] = []
  for (let offset = 0; offset < bytes.length; offset += 7) {
    if (bytes[offset] !== 0x00) throw new Error('Only NAND records are supported by this evaluator')
    gates.push({ a: readU24(bytes, offset + 1), b: readU24(bytes, offset + 4) })
  }
  return gates
}

/**
 * One combinational beat, TAP-02 §4.
 * Signal 0 is constant 0, signal 1 is constant 1, inputs start at 2.
 * Outputs are the last `nOut` signals.
 */
export function evalNetlist(netlist: Uint8Array, nIn: number, nOut: number, inputs: number[]): number[] {
  const gates = decodeNands(netlist)
  const signalCount = 2 + nIn + gates.length
  if (signalCount < 2 + nIn + nOut) throw new Error('too few signals for outputs')
  const signals = new Uint8Array(signalCount)
  signals[1] = 1
  for (let i = 0; i < nIn; i++) signals[2 + i] = inputs[i] ? 1 : 0
  gates.forEach((gate, index) => {
    const out = 2 + nIn + index
    if (gate.a >= out || gate.b >= out) throw new Error('NAND: future signal')
    signals[out] = 1 - (signals[gate.a] & signals[gate.b])
  })
  const outputs: number[] = []
  for (let i = 0; i < nOut; i++) outputs.push(signals[signalCount - nOut + i])
  return outputs
}

export function packBits(bits: Array<number | boolean>): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8))
  bits.forEach((bit, index) => {
    if (bit) bytes[index >> 3] |= 1 << (index & 7)
  })
  return bytes
}

export function unpackBits(bytes: Uint8Array, count: number): number[] {
  const bits: number[] = []
  for (let i = 0; i < count; i++) {
    const byte = bytes[i >> 3] ?? 0
    bits.push((byte >> (i & 7)) & 1)
  }
  return bits
}

/** AND as published by Cerebr circuit #1 and described in the TapeOut netlist notes. */
export const DOCUMENTED_AND_HEX = '0x0000000300000200000004000004'
