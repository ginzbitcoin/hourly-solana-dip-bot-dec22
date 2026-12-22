# Strategy

Capitulation dip buyer with a momentum activity sleeve, causal only.

- Dip entry: 24h return at or below -4.9%, 3h return at or above -1.1%, 1h return above -1%. Deepest volatility-adjusted washouts first, up to 4 positions at 24.5% of equity.
- Dip exit: +9% take profit, -5.5% stop loss, or 60 bars. Per-symbol cooldown 18 bars after an exit.
- Momentum sleeve: clear universe uptrend (median 24h > +0.8%, median 12h > +0.4%), no dip in the last 10 bars, hold the two strongest 12h risers above +2% with +4% / -3% / 30-bar / trend-break exits.
- Activity fallback: after 30 traded bars with almost no orders and no positions, buy the four strongest 12h assets at 20% under sleeve exits.
- Deterministic: no clock, randomness, network, or wallet. Paper only.

Dev window backtest (local simulator and grade-local): net PnL about +734 USDC on 10000, max drawdown about 1.6%, guardrails met. A momentum-only variant lost money on the same windows.
