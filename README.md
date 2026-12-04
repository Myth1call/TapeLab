# TapeLab

Visual trading strategy backtester. Build a strategy from blocks, replay it on Binance history, and compile the decision logic into a TapeOut circuit on X Layer.

TapeLab does not send live orders.

## Stack

React, TypeScript, Vite, Tailwind, shadcn-style components, React Flow, Lightweight Charts, Zustand, TanStack Query, wagmi and viem. The API is Hono and can run on Bun or Node. PostgreSQL and Prisma store strategies and results. Indicators and the trade simulator live in `@tapelab/strategy-core`.

## Run

Requirements: Node 22, Docker Desktop (for PostgreSQL). Bun is optional. The API also starts under Node with `tsx`.

```bash
docker compose up -d
npm install
npm run db:push -w @tapelab/api
npm run dev
```

- App: http://localhost:5173
- API: http://localhost:8787

With Bun installed:

```bash
npm run dev:bun
```

Copy `apps/api/.env.example` if you change the database URL. The default is `postgresql://tapelab:tapelab@localhost:54329/tapelab`.

## What a run does

1. Drag indicators, comparisons, AND / OR / NOT, and BUY / SELL onto the canvas.
2. Set the pair, timeframe, capital, fee, position size and lookback. Defaults are 1,000 USDT, 0.1% fee, 100% of capital, 1h.
3. **Backtest · Demo** compiles the graph to a NAND netlist and evaluates that netlist locally with the TAP-02 rules. The results page says Demo.
4. **Tape out** sends `tapeout` from the connected wallet to a processor you already created. The fee is read from `TAPEOUT_FEE()`. Each gate burns one NAND transistor. TapeLab does not ship a processor address.
5. **Backtest · TapeOut** refuses to run until `netlist(circuitId)` on X Layer matches the compiled bytes. Decisions then come from `eval` via Multicall3. The results page says TapeOut and records the block number.

The dashboard probe evaluates Cerebr circuit `#1` (a published 2-NAND AND) on every visit and shows the raw truth table. That circuit is not your strategy.

## Tests

```bash
npm test
```

Unit tests cover RSI, SMA, EMA, price change, fees, the single-position rule, next-bar fills, drawdown, and the NAND compiler against the boolean expression. `packages/tapeout/src/live.test.ts` reads X Layer. It needs the public RPC.

## Limits

- One long position. No short, no leverage, no live trading.
- Comparisons are computed off-chain. The circuit only combines boolean signals.
- Demo is a local TAP-02 evaluator. It is not an X Layer execution.
- TapeOut history is capped at 1,500 candles. There is no native batch call on the processor; Multicall3 batches view calls.
- The TapeOut factory was not sealed at the time of the integration notes. See `docs/tapeout-integration.md`.

## Layout

```text
apps/web          interface
apps/api          Hono API, Binance, Prisma
packages/strategy-core
packages/tapeout
packages/contracts   TAP-02 interface only
docs/
```
