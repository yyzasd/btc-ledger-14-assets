# BTC Ledger — Conservative Trend Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/yyzasd/btc-ledger-14-assets/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/yyzasd/btc-ledger-14-assets/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A conservative trend-following bot for the [BTC Ledger](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) competition: it starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles. Score = final BTC × (1 − worst drawdown).

**Idea:** fees (0.3% per trade, filled at the next candle's open) and the drawdown multiplier punish activity. The house momentum baseline trades 440 times on the practice window and scores 0.62 BTC. This bot trades rarely — only into a confirmed uptrend, in small 30% tranches, with fast exits — and sits in BTC in a downtrend.

**Practice-window result (2026-12-01 → 2026-12-04, 288 steps):** score **1.0338 BTC**, final 1.0525 BTC, worst drawdown 1.78%, 5 trades. Validated on sub-windows and on a time-reversed bear-market stress test; worst tested window 0.9912 BTC, never worse than ~0.9% down anywhere. Full reasoning, parameters and per-window results: [STRATEGY.md](STRATEGY.md).

## How it decides

- **Entry:** fast EMA (8 candles) above slow EMA (24) by > 0.80%, fast EMA rising, 1 h momentum positive → buy 30% of total holdings. One position per asset.
- **Exit:** fast EMA crosses below slow EMA, or close falls 3.50% below the peak since entry (trailing stop), or 2.50% below entry (hard stop) → sell 100%.
- **Safety:** a global 2.00% drawdown guard liquidates and pauses entries for 24 steps; no entries in the last 12 steps; an eligibility valve relaxes the entry gap after step 200 if nothing has traded yet (a no-trade entry takes no prize).
- **Deterministic:** no randomness, no network, no clock — the same candles always give the same decisions.

## Run

```sh
node main.ts   # reads candle lines on stdin, writes one decision per line on stdout
```

Node 22+ (the grader runs Node 22.23.4). Standard library only, single file.

## License

MIT — see [LICENSE](LICENSE).
