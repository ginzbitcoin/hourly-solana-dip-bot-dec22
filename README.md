# Hourly Solana Dip Bot (Dec 22)

[![make.fun · u-anhtan7d123-hourly-solana-trading-c7512e04](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![rank](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/ginzbitcoin/hourly-solana-dip-bot-dec22/rank.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)
[![reward](https://make.fun/badge/u-anhtan7d123-hourly-solana-trading-c7512e04/ginzbitcoin/hourly-solana-dip-bot-dec22/reward.svg)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-hourly-solana-trading-c7512e04)

[![make.fun competition](https://img.shields.io/badge/make.fun-Hourly%20Solana%20Trading%20Bot-blue)](https://make.fun/bounty/u-anhtan7d123-hourly-solana-trading-c7512e04)
[![TypeScript](https://img.shields.io/badge/TypeScript-Node%2022-3178c6)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

A deterministic, paper-only TypeScript trading bot for the make.fun
`agent-fun/bars-replay/v1` hourly Solana bars harness
(FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF).

## Strategy

1. **Capitulation dip buyer (main sleeve).** When an asset is down at least
   4.9% over the trailing 24 hourly bars and the last 3 hours are no longer
   in free fall, buy the deepest volatility-adjusted washouts, up to
   4 positions at 24.5% of equity each. Exit at +9% take profit, -5.5% stop
   loss, or after 60 bars. A per-symbol cooldown prevents churn re-entry.
2. **Momentum activity sleeve.** In a clear universe uptrend with no recent
   dip, hold the two strongest 12h risers with tighter exits, so a rising
   window is not spent in cash.
3. **Activity fallback.** If a calm window produces almost no orders, buy
   the four strongest 12h assets under sleeve exit rules so the entry still
   participates and clears the minimum-trades bar.

Every decision is causal (bars already seen only), orders fill at the next
bar's open, and there is no clock, randomness, network, or wallet access:
two runs produce byte-identical action logs.

## Backtest (published dev window)

Local simulator, 136 hourly bars, next-open fills, 10 bps fee, 5 bps
slippage, pool price impact: about **+7.3% net**, max drawdown about
**1.6%**, 16 trades, versus about -8.7% for buy-and-hold. Rolling 72h
sub-windows were all positive in the same simulator. A momentum-only
variant tested alongside it lost money on the same windows.

## Run

The grader runs `node main.ts` and speaks the bars-replay protocol over
stdin/stdout. `vendor/makefun-bars.ts` is the official protocol shim from
the competition kit, copied unchanged.

## Paper only

This bot never touches a wallet, an exchange, or real funds. It is a
replay-competition entry, not financial advice.
