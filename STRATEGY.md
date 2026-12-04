# STRATEGY.md — BTC Ledger bot

## The game

Start with 1 BTC of paper money. Trade ETH, SOL and RAY against BTC on 15-minute
candles. Every trade costs 0.3% and fills at the *next* candle's open. Score =
final BTC x (1 − worst drawdown). An entry with no filled trade takes no prize,
whatever its score. The final window (2026-12-11T12:15Z → 2026-12-14T12:00Z) is
recorded *after* entries close, so it is genuinely future data: nothing about the
practice window (2026-12-01 → 2026-12-04) can be trusted to repeat. The bot is
therefore built for robustness across regimes, not for the best practice-window
number.

## The core idea

Fees and drawdown punish activity. The house momentum baseline trades 440 times
on the practice window and scores 0.62 BTC despite all three assets rising 7–10%
against BTC — it pays 0.23 BTC in fees alone and suffers a 21% drawdown. This bot
does the opposite: it trades rarely, only into a confirmed uptrend, in small
tranches, and gets out fast when the trend breaks. In a downtrend it sits in BTC.

## Rules (per asset, independent)

- **Indicators.** Log-price EMAs: fast span 8 candles (2 h), slow span 24 (6 h).
  Warm-up: no entries until 26 closes are seen.
- **Entry.** Buy 30% of total holdings when *all* hold: fast EMA above slow EMA
  by more than 0.80%, fast EMA rising, and the close above the close 4 candles
  ago (1 h momentum positive). One position per asset; no pyramiding.
- **Exit.** Sell 100% when any holds: fast EMA crosses below slow EMA, the close
  falls 3.50% below the highest close since entry (trailing stop), or 2.50% below
  the entry fill (hard stop). After an exit, that asset cools down for 8 steps.
- **Global drawdown guard.** The bot mirrors its own fills and tracks equity
  (BTC balance + positions at latest closes). If equity falls 2.00% below its
  peak, it liquidates the position on the line being answered and pauses new
  entries for 24 steps.
- **Tail rule.** No new entries in the last 12 steps of the 288-step window
  (an order decided on the last step never fills).
- **Eligibility valve.** If no trade has filled by step 200, the entry gap is
  relaxed to 0 bps, so a quiet or choppy window still yields the one filled
  trade the rules require for prize eligibility. A no-trade entry ranks below
  every entry that traded, whatever its score, so sitting out entirely is worse
  than one small, cheap trade. This only fires when nothing has traded yet.

## What it does not do

- No shorting (the protocol has no short side); the bear-market stance is cash.
- No leverage, no martingale, no re-entry chasing: after an exit the asset
  rests for 8 steps.
- No randomness, no wall-clock, no network: the same candles always give the
  same decisions, so the grader's two runs agree byte for byte.
- No fitted parameters beyond the small set above. The parameters were chosen
  on the practice window *and* on sub-windows (three 24 h slices, two 36 h
  slices) *and* on the time-reversed series as a bear-market stress test, and
  the chosen set is the one that was good on all of them, not best on one.

## Validation (practice window, 2026-12-01 → 2026-12-04, exact-integer replay)

| Window | Score (BTC) | Final (BTC) | Worst DD | Trades |
| --- | --- | --- | --- | --- |
| Full 288 steps | 1.0338 | 1.0525 | 1.78% | 5 |
| Steps 0–95 | 1.0000 | 1.0000 | 0.00% | 0 |
| Steps 96–191 | 0.9928 | 0.9992 | 0.65% | 2 |
| Steps 192–287 | 1.0360 | 1.0547 | 1.78% | 3 |
| Steps 0–143 | 0.9912 | 0.9977 | 0.65% | 1 |
| Steps 144–287 | 1.0360 | 1.0547 | 1.78% | 3 |
| Reversed (bear stress) | 0.9924 | 0.9962 | 0.38% | 2 |
| Reversed 0–143 | 1.0000 | 1.0000 | 0.00% | 0 |
| Reversed 144–287 | 1.0000 | 1.0000 | 0.00% | 0 |

Mean across all nine windows: 1.0091 BTC; worst window: 0.9912 BTC. The bot
never loses more than ~0.9% in any tested window, and in a bear market it
mostly sits in BTC (score 1.0000) — the reversed full window only trades
because of the eligibility valve, at a cost of 0.76%.

House baselines for comparison (same replay): momentum 0.6209 BTC
(440 trades, 21.20% drawdown); hold 1.0000 BTC but zero trades, so not
prize-eligible.

## Risks, stated plainly

- The final window is future data. If 2026-12-11 → 2026-12-14 trends down
  hard, the best this bot can do is sit in BTC and take whatever the
  eligibility valve costs (~1%). It cannot profit from a falling market.
- If the final window is choppy with no sustained trend, the bot may trade
  once or twice and finish near 1.00 BTC. That is by design: in this scoring,
  not losing beats gambling for a trend that is not there.
