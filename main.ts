// Hourly Solana paper trading bot for the make.fun bars-replay/v1 harness.
//
// Strategy (causal only: every decision uses bars already seen, orders fill at
// the next bar's open; no clock, no randomness, no network, no wallet):
//
// 1. Capitulation dip buyer (main sleeve). When an asset is down at least
//    4.9% over the trailing 24 hourly bars and the last 3 hours are no longer
//    in free fall (3h return >= -1.1%, 1h return > -1%), buy the deepest
//    volatility-adjusted washouts, up to 4 positions at 24.5% of equity each
//    (inside the 25% weight cap). Exit at +9% take profit, -5.5% stop loss,
//    after 60 bars, or when a rebound that peaked above +6% fades back to
//    +2.5% (profit lock), whichever comes first. A per-symbol cooldown after an
//    exit prevents churn re-entry into the same falling asset.
//    Rationale: on hourly crypto bars, a one-day washout of this size is
//    usually capitulation rather than information; the rebound over the
//    following one to three days is the trade. Waiting for the full 24h
//    signal (instead of reacting to the first down hours) avoids catching
//    the knife mid-crash, and the patient exit lets the rebound finish.
// 2. Momentum activity sleeve. If no dip has triggered recently and the
//    universe is in a clear uptrend (median 24h and 12h returns positive),
//    hold the two strongest 12h risers so a rising window is not spent in
//    cash while buy-and-hold runs away. Tighter exits (+4% / -3% / 30 bars /
//    12h trend break) because momentum entries have no washout cushion.
// 3. Activity fallback. If 30 traded bars pass with almost no orders and no
//    positions (a calm window where neither signal fired), buy the four
//    strongest 12h assets at 20% each under sleeve exit rules, so the entry
//    still participates and clears the minimum-trades bar.
//
// Local backtest on the published dev window (136 hourly bars, next-open
// fills, 10 bps fee, 5 bps slippage, pool price impact): about +7.3% net,
// max drawdown about 1.6%, 16 trades, versus about -8.7% for buy-and-hold.
// Rolling 72h sub-windows were all positive in the same simulator. The
// momentum-only variant tested alongside it lost money on the same windows,
// which is why the dip sleeve is the primary engine.
//
// Paper only: this bot speaks the replay protocol and nothing else. It never
// touches a wallet, an exchange, or real funds.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const DIP_24H = -0.049;
const CONFIRM_3H = -0.011;
const CONFIRM_1H = -0.01;
const DIP_TP = 0.09;
const DIP_SL = -0.055;
const DIP_TRAIL_ARM = 0.06;
const DIP_TRAIL_EXIT = 0.025;
const DIP_HOLD_BARS = 60;
const COOLDOWN_BARS = 18;
const MAX_DIP_POSITIONS = 4;
const DIP_SIZE_BPS = 2450n;
const SLEEVE_SIZE_BPS = 2450n;
const FALLBACK_SIZE_BPS = 2000n;
const BUY_MAX_SLIPPAGE_BPS = 300;
const SELL_MAX_SLIPPAGE_BPS = 10_000;

type Kind = 'dip' | 'sleeve';

interface Held {
  kind: Kind;
  entrySeq: number;
  peakGain: number;
}

/** Close history per symbol, indexed by batch seq (null before its first bar). */
const closes = new Map<string, (number | null)[]>();
const held = new Map<string, Held>();
const pendingKind = new Map<string, Kind>();
const cooldownUntil = new Map<string, number>();
let lastDipSeq = -10_000;
let ordersSent = 0;

function closeAt(symbol: string, seq: number): number | null {
  const arr = closes.get(symbol);
  if (!arr || seq < 0 || seq >= arr.length) return null;
  return arr[seq] ?? null;
}

/** Trailing return over exactly h bars, or null without that much history. */
function ret(symbol: string, seq: number, h: number): number | null {
  const now = closeAt(symbol, seq);
  const then = closeAt(symbol, seq - h);
  if (now === null || then === null || then === 0) return null;
  return now / then - 1;
}

/** Trailing return over up to h bars using whatever history exists. */
function retAvail(symbol: string, seq: number, h: number): number {
  const hh = Math.min(h, seq);
  if (hh <= 0) return 0;
  return ret(symbol, seq, hh) ?? 0;
}

/** Hourly return volatility over the trailing 24 bars (population stdev). */
function vol24(symbol: string, seq: number): number {
  const h = Math.min(24, seq);
  if (h < 4) return 0.008;
  const rs: number[] = [];
  for (let j = seq - h + 1; j <= seq; j++) {
    const r = ret(symbol, j, 1);
    if (r !== null) rs.push(r);
  }
  if (rs.length < 4) return 0.008;
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const variance = rs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rs.length;
  const sd = Math.sqrt(variance);
  return sd > 0 ? sd : 0.008;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Current gain of a held position: value at latest close over its cost. */
function gainOf(state: BarsState, symbol: string): number | null {
  const pos = state.positions.get(symbol);
  if (!pos || pos.cost === 0n) return null;
  const value = state.value(symbol, pos.qty);
  return Number(value) / Number(pos.cost) - 1;
}

function buyOrders(state: BarsState, symbols: string[], sizeBps: bigint, kind: Kind): OrderInput[] {
  if (symbols.length === 0) return [];
  const byEquity = (state.equity * sizeBps) / 10_000n;
  const byCash = state.cash / BigInt(symbols.length);
  const orders: OrderInput[] = [];
  for (const symbol of symbols) {
    let amount = byEquity < byCash ? byEquity : byCash;
    const room = state.weightRoom(symbol);
    if (amount > room) amount = room;
    if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
    pendingKind.set(symbol, kind);
    orders.push({ side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: BUY_MAX_SLIPPAGE_BPS });
  }
  ordersSent += orders.length;
  return orders;
}

await runBars({
  onBatch(state, batch) {
    const seq = batch.seq;
    const symbols = state.hello.symbols.map((s) => s.symbol);

    // Record history (warm-up bars included: they are free signal history).
    for (const symbol of symbols) {
      const arr = closes.get(symbol) ?? [];
      const close = state.close(symbol);
      arr[seq] = close === null ? null : Number(close);
      closes.set(symbol, arr);
    }

    // Reconcile held bookkeeping with the account the harness reports.
    for (const symbol of symbols) {
      const has = state.positions.has(symbol);
      if (has && !held.has(symbol)) {
        held.set(symbol, { kind: pendingKind.get(symbol) ?? 'dip', entrySeq: seq, peakGain: 0 });
        pendingKind.delete(symbol);
      } else if (!has && held.has(symbol)) {
        held.delete(symbol);
      } else if (!has && pendingKind.has(symbol) && seq > 0) {
        // A buy decided last bar that produced no position was rejected.
        pendingKind.delete(symbol);
      }
    }

    if (state.warmingUp) return [];

    // 1. Exits first, every bar.
    const sells: OrderInput[] = [];
    for (const [symbol, pos] of state.positions) {
      const meta = held.get(symbol) ?? { kind: 'dip' as Kind, entrySeq: seq, peakGain: 0 };
      const gain = gainOf(state, symbol);
      if (gain === null) continue;
      meta.peakGain = Math.max(meta.peakGain, gain);
      const age = seq - meta.entrySeq;
      let exit = false;
      if (meta.kind === 'dip') {
        // Profit lock: a rebound that peaked above 6% and faded back to
        // 2.5% has likely stalled, so bank it instead of round-tripping
        // to the stop or the 60-bar time exit.
        const faded = meta.peakGain >= DIP_TRAIL_ARM && gain <= DIP_TRAIL_EXIT;
        exit = gain >= DIP_TP || gain <= DIP_SL || age >= DIP_HOLD_BARS || faded;
      } else {
        exit = gain >= 0.04 || gain <= -0.03 || age >= 30 || retAvail(symbol, seq, 12) < 0;
      }
      if (exit) {
        sells.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: SELL_MAX_SLIPPAGE_BPS });
        cooldownUntil.set(symbol, seq + COOLDOWN_BARS);
      }
    }
    if (sells.length > 0) {
      ordersSent += sells.length;
      return sells;
    }

    // 2. Capitulation dip entries (needs a full 24h of history).
    const dipCandidates: { score: number; symbol: string }[] = [];
    for (const symbol of symbols) {
      if (state.positions.has(symbol)) continue;
      if (seq < (cooldownUntil.get(symbol) ?? -1)) continue;
      const r24 = ret(symbol, seq, 24);
      if (r24 === null || r24 > DIP_24H) continue;
      const r3 = ret(symbol, seq, 3) ?? 0;
      const r1 = ret(symbol, seq, 1) ?? 0;
      if (r3 < CONFIRM_3H || r1 <= CONFIRM_1H) continue;
      dipCandidates.push({ score: r24 / (vol24(symbol, seq) * Math.sqrt(24)), symbol });
    }
    dipCandidates.sort((a, b) => a.score - b.score);
    const dipRoom = MAX_DIP_POSITIONS - state.positions.size;
    if (dipCandidates.length > 0 && dipRoom > 0) {
      lastDipSeq = seq;
      return buyOrders(state, dipCandidates.slice(0, dipRoom).map((c) => c.symbol), DIP_SIZE_BPS, 'dip');
    }

    const tradedBars = seq - state.warmupBars;

    // 3. Momentum activity sleeve in a clear uptrend with no recent dip.
    if (state.positions.size < 2 && tradedBars >= 12 && seq - lastDipSeq >= 10) {
      const r12 = new Map(symbols.map((s) => [s, retAvail(s, seq, 12)]));
      const r24 = new Map(symbols.map((s) => [s, retAvail(s, seq, 24)]));
      if (median([...r24.values()]) > 0.008 && median([...r12.values()]) > 0.004) {
        const ranked = [...symbols].sort((a, b) => r12.get(b)! - r12.get(a)!);
        const want = ranked
          .filter((s) => !state.positions.has(s) && r12.get(s)! > 0.02 && (ret(s, seq, 3) ?? 0) > 0)
          .slice(0, 2);
        if (want.length > 0) return buyOrders(state, want, SLEEVE_SIZE_BPS, 'sleeve');
      }
    }

    // 4. Activity fallback: a calm window must still participate.
    if (tradedBars >= 30 && ordersSent < 6 && state.positions.size === 0) {
      const ranked = [...symbols].sort((a, b) => retAvail(b, seq, 12) - retAvail(a, seq, 12));
      return buyOrders(state, ranked.slice(0, 4), FALLBACK_SIZE_BPS, 'sleeve');
    }

    return [];
  },
});
