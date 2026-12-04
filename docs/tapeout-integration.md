# TapeOut integration

TapeLab compiles a strategy into a combinational NAND netlist and, when that netlist has been taped out, evaluates it with the processor's `eval` function on X Layer. The local simulator implements the same beat rules and is labeled Demo. It is not presented as an on-chain result.

## What was checked

Sources:

- [TAP-02](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-02.md) — netlist bytes, signal numbering, bit packing, and the read-only processor ABI.
- TAP-02 deployment table for X Layer: factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`, circuit beacon `0xf70d1ed4f62CF3780157B0b421b7E2F45bD0991C`, implementation `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2`.
- Cerebr's published processor, used only as a public reference circuit: `0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF`.

Read-only calls against `https://rpc.xlayer.tech` (chain id `196`) while this repository was built:

| Call | Result |
|---|---|
| `eth_chainId` | `196` |
| Factory `cpuCount()` | `485` |
| Factory `isSealed()` | `false` |
| Beacon `implementation()` | `0x977f217887E085D298Cb3819cDAD5A0ee35F29B2` (matches the TAP-02 listing) |
| Cerebr `circuitInfo(1)` | `nIn = 2`, `nOut = 1`, `nState = 0`, `gateCount = 2` |
| Cerebr `netlist(1)` | `0x0000000300000200000004000004` |
| Cerebr `eval(1, input)` | `00 → 0`, `01 → 0`, `10 → 0`, `11 → 1` |
| Multicall3 `0xcA11…CA11` | bytecode present |

The netlist is the AND example from the TapeOut format notes: `NAND(input1, input0)` then `NAND` of that signal with itself. The truth table was returned by `eth_call`, not by the local simulator. The dashboard probe repeats this read on each visit.

TAP-02 itself says its exhaustive mainnet comparison was done on BNB Smart Chain, and that X Layer had not yet been compared with the text. The beacon address and this AND circuit now match the spec on X Layer. Processors were frozen on 2026-10-22; the factory is still not sealed, so the processor registry can still change.

## Circuit format

A TapeLab circuit is combinational NAND only.

- Signal `0` is constant 0, signal `1` is constant 1, inputs start at `2`.
- Each record is 7 bytes: opcode `0x00`, then two big-endian 24-bit signal indexes.
- A gate output is `NOT (a AND b)`.
- Outputs are the last `nOut` signals. TapeLab always uses `nOut = 2`: bit 0 is BUY, bit 1 is SELL. Both bits clear, or both set, means HOLD.
- Bits are packed least-significant-bit first, which is TAP-02 §5.

Comparisons are not gates. RSI, SMA, EMA, MACD, price change and volume are computed in TypeScript from candles up to the current bar. Each comparison becomes one boolean input. The circuit only combines those booleans with AND, OR and NOT. Crosses use the previous bar and the current bar.

`tapeout(bytes,uint32,uint32)` is selector `0x7bd3ac1d`. It is payable. TAP-02 says `msg.value` must equal `TAPEOUT_FEE()` exactly, then the contract checks the netlist and burns one NAND transistor per top-level gate. TapeLab reads `TAPEOUT_FEE()` from the processor the user names. It does not hard-code the fee. A read against the Cerebr processor at block 77,645,582 returned `1300000000000000` wei, which is 0.0013 OKB. The dashboard shows the live value, because the fee is part of the implementation and can change.

There is no TapeLab processor address in this repository. Publishing uses a processor the user already created through the TapeOut factory. The reference Cerebr processor is read for the AND probe and is not the default publish target.

## How a backtest calls the chain

The processor has no batch method. `eval(uint256 id, bytes inputs)` is a view (`0x934d06ea`). A historical run does not send one transaction per candle.

TapeOut mode:

1. Read `circuitInfo` and `netlist` at the current block.
2. Refuse the run if `nState` is not 0 (`eval` reverts with `has latch: use step` for latched circuits).
3. Refuse the run if the on-chain netlist, `nIn` or `nOut` differ from the netlist compiled from the saved graph.
4. Pack one input byte-string per candle that has finished indicator warmup. Warmup candles are HOLD and are not sent.
5. Send those `eval` calls through Multicall3, 48 at a time, as `eth_call`. If a chunk reverts, it is split down to a single call.
6. Decode bit 0 and bit 1 into BUY, SELL or HOLD.
7. The trade simulator then fills on the next candle's open.

The cap is 1,500 candles. A longer range has to use Demo mode or a higher timeframe. Demo mode runs the same netlist in the local TAP-02 evaluator and records `evalCalls: 0`. The results page says which source produced the decisions.

`step` and `beat` are in the ABI because TAP-02 defines them. TapeLab strategies do not use latches, so historical runs do not call them.

## What this MVP does not do

- It does not invent a circuit id. A strategy shows a circuit id only after `netlist(id)` matches the compiled bytes.
- It does not send thousands of state-changing transactions.
- It does not trade, and a local backtest does not ask the wallet to sign.
- It does not mint transistors on the user's behalf. If the wallet holds no NAND balance, `tapeout` reverts at the burn and the wallet shows that revert.
- It does not claim the factory is immutable. `isSealed()` was false at the time of the probe.
