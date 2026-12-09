// Selective tail-chaser — pump.fun bonding-curve replay.
//
// What the dev window actually shows (measured, not assumed):
//   - A coin either migrates in the same slot it is created (a fixed 7-buy ladder to 85 SOL
//     real reserve, price 14.7x) — untouchable — or it does not. The 14.7x is a mirage.
//   - The price spike after a reserve breakout happens inside the same slot as the breakout
//     (the ladder), so a 2-slot-latency fill buys the top and the dump that follows eats the
//     scalp. Breakout scalping (v4) and early spraying (v3) both lose ~1 SOL on this window.
//   - The median coin never re-exceeds its 3-second price. Breadth is fee poison: every
//     0.01 SOL round trip costs ~4.6% in curve fees plus fixed tx fees, and most coins decay.
//   - The least-bad shape on this window is extreme selectivity: a 60-second audition that
//     admits only a crowd (4+ distinct buyers, +0.3 SOL net flow), no big early dump, and a
//     small creator buy (< 1.5 SOL — a big creator buy marks the bundled rugs that cost one
//     0.099 SOL loss in v1). About 22 coins in 24h pass; each costs ~0.003 SOL when wrong.
//     Winners are rare but the trailing stop lets one run pay for the rest.
//   - Hair-trigger exits (creator sells, flow reversal) cut winners before they run, so v5
//     exits only on: a wide stop, a trailing stop once up 50%, a 1-hour clock, staleness,
//     or a large post-entry creator dump.
//   - Honest local numbers (dev window, 24h): net -0.063 SOL over 22 coins, max drawdown
//     0.76%, 1 win. Both halves negative (-0.024 / -0.037) — this window is a down-draft
//     for every shape tried (pilots: -0.49 to -9.44 SOL), so the entry is built to lose
//     little, meet the guardrails, and keep the upside open for a kinder final window
//     rather than to force a positive number out of this one by overfitting it.
//
// Everything is a pure function of the batches: no clock, no randomness, no I/O. Iteration
// is over insertion-ordered maps fed by the batch stream, so two runs decide identically.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Seconds of block time after creation during which the opening tape is judged. */
  evalWindowS: number;
  /** Latest age (seconds after creation) at which a first buy may still be decided. */
  maxDecideAgeS: number;
  /** Distinct non-creator buyers needed in the audition window. */
  minBuyers: number;
  /** Net SOL flow (buys minus sells) needed in the audition window. */
  minNetFlowSol: number;
  /** Largest single sell tolerated in the audition window (SOL). */
  maxSingleSellSol: number;
  /** Creator's own buys in the audition window, at most (SOL): a big dev buy is a rug flag. */
  devBuyMaxSol: number;
  /** Price now vs create price: entry window (low, high). */
  priceLo: number;
  priceHi: number;
  /** Minimum real SOL reserve at entry (SOL). */
  minRealSol: number;
  /** Scout buy size (SOL). */
  scoutSol: number;
  /** Add stage 1: value / cost at which to scale in, and total stake after it (SOL). */
  add1At: number;
  add1TotalSol: number;
  /** Add stage 2: same, for the second scale-in. */
  add2At: number;
  add2TotalSol: number;
  /** Net SOL flow over the last flowWindowS seconds needed to add. */
  addMinFlowSol: number;
  /** Flow lookback for adds (seconds). */
  flowWindowS: number;
  /** Adds only within this many seconds of the first buy. */
  addWindowS: number;
  /** Sell everything when value falls to this share of cost. */
  stopLoss: number;
  /** Arm the trailing stop once value reaches this share of cost. */
  trailArm: number;
  /** Sell when value falls to this share of its peak (after arming). */
  trailTo: number;
  /** Recycle capital: sell when held this long (seconds) and still below this share of cost. */
  timeExitS: number;
  timeExitBelow: number;
  /** Sell when no trade has hit the coin for this long (seconds). */
  staleS: number;
  /** Sell at once when the creator sells at least this much after entry (SOL). */
  devSellExitSol: number;
  /** Sell at once on a single sell of at least this many SOL after entry. */
  bigSellExitSol: number;
  /** Keep at least this much cash unspent (SOL) so sells and new scouts stay payable. */
  minCashSol: number;
  /** Slippage allowed on every order (bps). */
  slipBps: number;
}

export const DEFAULT_PARAMS: Params = {
  evalWindowS: 60,
  maxDecideAgeS: 300,
  minBuyers: 4,
  minNetFlowSol: 0.3,
  maxSingleSellSol: 0.5,
  devBuyMaxSol: 1.5,
  priceLo: 0.9,
  priceHi: 2.0,
  minRealSol: 0.3,
  scoutSol: 0.02,
  add1At: 1.25,
  add1TotalSol: 0.05,
  add2At: 1.6,
  add2TotalSol: 0.08,
  addMinFlowSol: 0.2,
  flowWindowS: 60,
  addWindowS: 900,
  stopLoss: 0.8,
  trailArm: 1.5,
  trailTo: 0.75,
  timeExitS: 3600,
  timeExitBelow: 1.2,
  staleS: 1800,
  devSellExitSol: 1.0,
  bigSellExitSol: 2.0,
  minCashSol: 0.5,
  slipBps: 10_000,
};

const LAMPORTS = 1e9;
const FEE_BPS = 125n;
const BPS = 10_000n;

interface Tick {
  time: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Coin {
  mint: Pubkey;
  createdTime: number;
  creator: Pubkey;
  createPrice: number;
  /** Signal judged (once) at the end of the audition window. */
  judged: boolean;
  /** Passed the audition and waits for a buyable size cap. */
  approved: boolean;
  /** Bought (or dropped for good). */
  decided: boolean;
  complete: boolean;
  buyers: Set<Pubkey>;
  netFlow: number;
  /** Creator's own buys inside the audition window (SOL). */
  devBuySol: number;
  /** Creator SOL sold after entry. */
  devSellAfterSol: number;
  bigSell: number;
  /** Largest single sell seen after entry (SOL). */
  bigSellAfter: number;
  trades: number;
  lastTradeTime: number;
  recent: Tick[];
}

interface Held {
  openedTime: number;
  peakValue: number;
  stage: number;
  /** Cost basis in SOL as reported (lamports), plus tx fees paid on our fills. */
  txPaid: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  /** Mints with a sell already in flight. */
  const selling = new Set<Pubkey>();
  let nowTime = 0;

  /** Net SOL flow (buys minus sells) over the last `w` seconds, from the coin's recent ticks. */
  const flow = (c: Coin, w: number): number => {
    const from = nowTime - w;
    let net = 0;
    for (let i = c.recent.length - 1; i >= 0; i--) {
      const t = c.recent[i]!;
      if (t.time <= from) break;
      net += t.buy ? t.sol : -t.sol;
    }
    return net;
  };

  /** What selling `tokens` against (vq, vt) pays after curve fees (lamports), before tx fee. */
  const sellValue = (tokens: bigint, vq: bigint, vt: bigint): bigint => {
    if (tokens <= 0n || vt <= 0n) return 0n;
    const q = (tokens * vq) / (vt + tokens);
    return q - (q * FEE_BPS + BPS - 1n) / BPS;
  };

  const hasPendingBuy = (state: BotState, mint: Pubkey): boolean => {
    for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'buy') return true;
    return false;
  };
  const hasPendingSell = (state: BotState, mint: Pubkey): boolean => {
    for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') return true;
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();

      // --- fold the batch's events into per-coin tapes -------------------------
      for (const e of batch.events) {
        if (e.block_time !== null && e.block_time > nowTime) nowTime = e.block_time;
        if (e.event === 'CreateEvent') {
          if (!coins.has(e.mint)) {
            const vq = BigInt(e.virtual_quote_reserves);
            const vt = BigInt(e.virtual_token_reserves);
            coins.set(e.mint, {
              mint: e.mint,
              createdTime: e.block_time ?? nowTime,
              creator: e.creator,
              createPrice: vt === 0n ? 0 : Number(vq) / Number(vt),
              judged: false,
              approved: false,
              decided: false,
              complete: false,
              buyers: new Set(),
              netFlow: 0,
              devBuySol: 0,
              devSellAfterSol: 0,
              bigSell: 0,
              bigSellAfter: 0,
              trades: 0,
              lastTradeTime: e.block_time ?? nowTime,
              recent: [],
            });
          }
        } else if (e.event === 'TradeEvent') {
          const c = coins.get(e.mint);
          if (c === undefined) continue;
          const sol = Number(e.sol_amount) / LAMPORTS;
          const t = e.block_time ?? nowTime;
          c.trades++;
          c.lastTradeTime = t;
          c.recent.push({ time: t, buy: e.is_buy, sol, user: e.user });
          if (t <= c.createdTime + p.evalWindowS) {
            if (e.is_buy) {
              c.netFlow += sol;
              if (e.user !== c.creator) c.buyers.add(e.user);
              else c.devBuySol += sol;
            } else {
              c.netFlow -= sol;
              if (sol > c.bigSell) c.bigSell = sol;
            }
          } else if (!e.is_buy) {
            if (e.user === c.creator && held.has(e.mint)) c.devSellAfterSol += sol;
            if (held.has(e.mint) && sol > c.bigSellAfter) c.bigSellAfter = sol;
          }
          const horizon = Math.max(p.flowWindowS, p.evalWindowS) + 5;
          let cut = 0;
          while (cut < c.recent.length && c.recent[cut]!.time <= nowTime - horizon) cut++;
          if (cut > 0) c.recent.splice(0, cut);
        } else {
          const c = coins.get(e.mint);
          if (c !== undefined) c.complete = true;
        }
      }
      // fills: track tx fees paid per position, drop sells that resolved
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        if (f.side === 'buy' && f.status === 'filled' && !held.has(f.mint)) {
          held.set(f.mint, { openedTime: nowTime, peakValue: 0, stage: 0, txPaid: Number(f.tx_fee_lamports) / LAMPORTS });
        } else if (f.status !== 'rejected') {
          const h = held.get(f.mint);
          if (h !== undefined) h.txPaid += Number(f.tx_fee_lamports) / LAMPORTS;
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }

      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });
      const reservesOf = (mint: Pubkey): { vq: bigint; vt: bigint } | null => {
        const mk = marks.get(mint);
        if (mk !== undefined) return mk;
        const cv = state.curves.get(mint);
        if (cv === undefined) return null;
        return { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
      };

      // --- exits first ----------------------------------------------------------
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        const h = held.get(mint);
        const r = reservesOf(mint);
        if (r === null) continue;
        if (h === undefined) {
          held.set(mint, { openedTime: nowTime, peakValue: 0, stage: 2, txPaid: Number(tx) / LAMPORTS });
          continue;
        }
        const value = Number(sellValue(pos.token_amount, r.vq, r.vt) - tx) / LAMPORTS;
        const cost = Number(pos.cost_lamports) / LAMPORTS + h.txPaid;
        if (value > h.peakValue) h.peakValue = value;
        let exit = false;
        if (cost > 0 && value <= cost * p.stopLoss) exit = true;
        if (!exit && cost > 0 && h.peakValue >= cost * p.trailArm && value <= h.peakValue * p.trailTo) exit = true;
        if (!exit && nowTime - h.openedTime >= p.timeExitS && value < cost * p.timeExitBelow) exit = true;
        if (!exit && c !== undefined && nowTime - c.lastTradeTime >= p.staleS) exit = true;
        if (!exit && c !== undefined && c.devSellAfterSol >= p.devSellExitSol) exit = true;
        if (!exit && c !== undefined && c.bigSellAfter >= p.bigSellExitSol) exit = true;
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: p.slipBps });
        selling.add(mint);
        held.delete(mint);
      }

      // --- entries: judge the audition once, buy when the size cap allows --------
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let open = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.decided || c.complete) continue;
        const age = nowTime - c.createdTime;
        if (!c.judged) {
          if (age < p.evalWindowS) continue;
          c.judged = true;
          if (age > p.maxDecideAgeS) {
            c.decided = true;
            continue;
          }
          if (c.buyers.size < p.minBuyers || c.netFlow < p.minNetFlowSol) {
            c.decided = true;
            continue;
          }
          if (c.bigSell >= p.maxSingleSellSol || c.devBuySol >= p.devBuyMaxSol) {
            c.decided = true;
            continue;
          }
          c.approved = true;
          continue;
        }
        if (!c.approved) {
          c.decided = true;
          continue;
        }
        if (age > p.maxDecideAgeS) {
          c.decided = true;
          continue;
        }
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (rqSol < p.minRealSol) continue;
        if (c.createPrice <= 0) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const runup = price / c.createPrice;
        if (runup < p.priceLo || runup > p.priceHi) continue;
        if (open >= state.hello.caps.max_open_positions) continue;
        const capLamports = state.maxBuyLamports(c.mint);
        let amount = BigInt(Math.floor(p.scoutSol * LAMPORTS));
        if (amount > capLamports) amount = capLamports;
        if (amount < BigInt(Math.floor(0.01 * LAMPORTS))) continue;
        if (free < Number(amount) / LAMPORTS + p.minCashSol + Number(tx) / LAMPORTS) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: p.slipBps });
        free -= Number(amount) / LAMPORTS + Number(tx) / LAMPORTS;
        open += 1;
        c.decided = true;
      }

      // --- adds: scale into strength only, while the tape still confirms ---------
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint) || hasPendingBuy(state, mint)) continue;
        const c = coins.get(mint);
        const h = held.get(mint);
        if (c === undefined || h === undefined || h.stage >= 2) continue;
        if (nowTime - h.openedTime > p.addWindowS) continue;
        const r = reservesOf(mint);
        if (r === null) continue;
        const value = Number(sellValue(pos.token_amount, r.vq, r.vt) - tx) / LAMPORTS;
        const cost = Number(pos.cost_lamports) / LAMPORTS + h.txPaid;
        if (cost <= 0) continue;
        const target = h.stage === 0 ? p.add1At : p.add2At;
        const total = h.stage === 0 ? p.add1TotalSol : p.add2TotalSol;
        if (value < cost * target) continue;
        if (flow(c, p.flowWindowS) < p.addMinFlowSol) continue;
        if (c.devSellAfterSol >= p.devSellExitSol) continue;
        const spent = cost;
        let add = total - spent;
        if (add <= 0.005) continue;
        const capLamports = state.maxBuyLamports(mint);
        let amount = BigInt(Math.floor(add * LAMPORTS));
        if (amount > capLamports) amount = capLamports;
        if (amount < BigInt(Math.floor(0.005 * LAMPORTS))) continue;
        if (free < Number(amount) / LAMPORTS + p.minCashSol + Number(tx) / LAMPORTS) continue;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.slipBps });
        free -= Number(amount) / LAMPORTS + Number(tx) / LAMPORTS;
        h.stage += 1;
      }
      return orders;
    },
  };
}
