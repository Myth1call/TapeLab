# Architecture

TapeLab is a workspace with a React client, a Hono API, and two shared TypeScript packages. PostgreSQL stores strategies and backtest runs. X Layer is used only for TapeOut reads and for the optional tape-out transaction.

```text
apps/web        Builder, dashboard, results, wallet
apps/api        HTTP API, OKX provider, Prisma
packages/strategy-core
                Indicators, graph → Strategy IR, NAND compiler, trade simulator
packages/tapeout
                TAP-02 ABI, X Layer client, Multicall3 eval
packages/contracts
                Solidity interface only. Nothing here is deployed as a processor.
```

## Decision path

```text
React Flow graph
  → Strategy IR (conditions, AND / OR / NOT, BUY / SELL)
  → boolean inputs, one per comparison, computed from candles 0..i
  → NAND netlist
  → Demo: local TAP-02 evaluator
    TapeOut: processor.eval on X Layer, after the netlist is published
  → BUY / SELL / HOLD
  → one long position, fill at the next candle open, fees, mark-to-market
```

The simulator never sees a future candle. A signal at the close of candle `i` is filled at the open of candle `i + 1`. A second BUY while a position is open is ignored. SELL while flat is ignored. There is no short and no leverage. An open position at the end is marked at the last close; the exit fee is not deducted until a real SELL fill.

## Data

`OkxDataProvider` calls the public OKX candle history. No user API key. Pages of 300 candles walk backward with `after`, and HTTP 429 or OKX rate-limit code 50011 retries with backoff. Uniswap pool candles use a separate provider. Another provider can implement `DataProvider` and be registered beside it.

Runs are capped at 3,000 candles. TapeOut mode is capped at 1,500 because each warmed-up candle is an `eth_call`, batched but still limited by RPC time and gas.

## Persistence

Prisma models `Strategy` and `Backtest`. The strategy row stores the graph, the IR, the settings, the compiled netlist, and the circuit id only after a chain read confirms the bytes. Editing the graph changes the netlist and clears the circuit id.

The API seeds one example strategy, RSI(14) < 30 AND Price > SMA(50) → BUY, RSI(14) > 70 → SELL. It does not seed a backtest result.

## Wallet

wagmi and viem connect an injected wallet and can switch to X Layer (chain 196). Publishing calls `tapeout` with the exact `TAPEOUT_FEE()` value. The circuit id is taken from the ERC-721 `Transfer` log and then checked with `netlist(id)`.
