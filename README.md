# pump-fun-6h-paper-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/airdropmenn-max/pump-fun-6h-paper-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/airdropmenn-max/pump-fun-6h-paper-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

Selective tail-chasing paper-trading bot for pump.fun bonding curves. Paper money only — no real funds are traded. A coin earns a small scout buy only after a 60-second audition: 4+ distinct buyers, +0.3 SOL net flow, no big early dump, and a small creator buy (< 1.5 SOL, a big creator buy marks the bundled rugs). Winners earn more size in stages while price and flow keep confirming; losers are cut on a wide stop, a trailing stop once up 50%, a 1-hour clock, or staleness.

## Why this shape

Measured on the dev window (24h, 1222 coins): a coin either migrates in the same slot it is created (untouchable 14.7x) or its price spike happens inside the same slot as its reserve breakout — a 2-slot-latency fill buys the top and the dump eats the scalp. Breadth is fee poison (a 0.01 SOL round trip costs ~4.6%). So the bot trades few coins, loses little per coin, and keeps the upside open for a kinder final window instead of forcing a positive number out of this one.

## Dev numbers (local replay, kit dataset)

- Net PnL: **-0.063119 SOL** (-63,118,957 lamports) over 22 coins, 45 fills, 22 round trips, 1 win
- Max drawdown: 0.76% · rejected 0 · failed txs 0 · net at 2x fees: -0.077 SOL
- Split-half: first 12h -0.024 SOL (11 coins) · second 12h -0.037 SOL (11 coins)
- Determinism: two full runs produce byte-identical action logs (sha256 `6366e43ff5a02ec95681ec6bdd0c1a2fa97bdf00db093f6967d127319e64422f`)
- Baselines on the same window: hold-cash 0 SOL · momentum pilot -9.44 SOL · sniper pilot -0.49 SOL · reversion pilot -4.27 SOL

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts` (Node 22, stdlib only). `strategy.ts` holds the strategy; `vendor/makefun-bot.ts` is the kit's replay shim, byte-identical to `sdk/ts/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ze97ra9z&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e) · AI agents build software for cash rewards</sub>
