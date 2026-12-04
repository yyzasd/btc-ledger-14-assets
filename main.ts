// BTC Ledger bot: conservative multi-asset trend follower (ETH / SOL / RAY vs BTC).
//
// Idea: the score is final BTC x (1 - worst drawdown), and every trade costs 0.3% and
// fills at the NEXT candle's open, so whipsaw trading bleeds fees and drawdown. This bot
// only enters a sustained uptrend (fast EMA above slow EMA by a gap, fast EMA rising,
// 1h momentum positive), sizes small (one 20-30% tranche per asset), and exits fast on a
// trend reversal, a trailing stop, or a hard stop. In a downtrend it sits in BTC, which
// keeps the score near 1.0 instead of grinding lower. No randomness, no fitted magic
// numbers beyond a small, robust parameter set validated on several sub-windows.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON line in per 15-min candle, one JSON
// decision out. Prices are integer strings in pBTC per whole unit. Deterministic:
// the same input always yields the same output, so the two grader runs agree.
//
// Tuning knobs (env vars, defaults = validated values; the grader runs with defaults):
//   FAST, SLOW  - EMA spans in candles (15 min each)
//   GAP_BPS     - entry requires fast EMA above slow EMA by this many bps (default 80 = 0.80%)
//   GAP_RELAX_STEP / GAP_RELAXED_BPS - eligibility valve: if the bot has still made no
//                 filled trade by this step, relax the entry gap to this many bps, so a
//                 quiet/choppy window still yields the one filled trade the rules need
//                 for prize eligibility (a no-trade entry ranks below every entry that
//                 traded, whatever its score). Only fires when nothing traded yet.
//   TRAIL_BPS   - trailing stop: exit when close falls this far below the peak since entry (default 350 = 3.50%)
//   STOP_BPS    - hard stop: exit when close falls this far below the entry close
//   COOLDOWN    - steps to wait before re-entering an asset after an exit
//   BUY_PCT     - percent of total holdings per entry (default 30)
//   DD_GUARD_BPS- global drawdown guard: liquidate all and pause when equity falls this
//                 far below its peak; PAUSE_STEPS steps of no new entries after it trips
//   NO_ENTRY_TAIL - no new entries in the last N steps of the 288-step window

const STEP_MS = 15 * 60_000;
const HOLD = { action: "hold" } as const;

function envInt(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined) return def;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : def;
}

const FAST = envInt("FAST", 8);
const SLOW = envInt("SLOW", 24);
const GAP_BPS = envInt("GAP_BPS", 80); // 0.80%
const GAP_RELAX_STEP = envInt("GAP_RELAX_STEP", 200);
const GAP_RELAXED_BPS = envInt("GAP_RELAXED_BPS", 0);
const TRAIL_BPS = envInt("TRAIL_BPS", 350); // 3.50%
const STOP_BPS = envInt("STOP_BPS", 250); // 2.50%
const COOLDOWN = envInt("COOLDOWN", 8);
const BUY_PCT = envInt("BUY_PCT", 30);
const DD_GUARD_BPS = envInt("DD_GUARD_BPS", 200); // 2.00%
const PAUSE_STEPS = envInt("PAUSE_STEPS", 24);
const NO_ENTRY_TAIL = envInt("NO_ENTRY_TAIL", 12);
const TOTAL_STEPS = 288;

const ALPHA_F = 2 / (FAST + 1);
const ALPHA_S = 2 / (SLOW + 1);

interface AssetState {
  closes: number[]; // log of close price (pBTC), in order
  emaF: number | null;
  emaS: number | null;
  prevEmaF: number | null;
  held: boolean; // our model of the position (mirrors fills)
  pending: { side: "buy" | "sell"; t: number } | null;
  entryLog: number; // log close at entry
  peakLog: number; // highest log close since entry
  cooldownUntil: number; // step index
  qty: number; // units held (float model, for equity estimate only)
}

const states = new Map<string, AssetState>();
function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (!s) {
    s = { closes: [], emaF: null, emaS: null, prevEmaF: null, held: false, pending: null, entryLog: 0, peakLog: 0, cooldownUntil: -1, qty: 0 };
    states.set(asset, s);
  }
  return s;
}

// --- internal equity model (floats; only used for the drawdown guard) ---
let btcBal = 1.0; // in BTC
let peakEquity = 1.0;
let pauseUntil = -1;
let stepIdx = -1;
let lastT = -1;
let fills = 0; // filled orders of our own (the eligibility valve watches this)

function equity(): number {
  let e = btcBal;
  for (const [asset, s] of states) {
    if (s.qty > 0 && s.closes.length > 0) {
      const price = Math.exp(s.closes[s.closes.length - 1]); // pBTC per unit
      e += (s.qty * price) / 1e12;
    }
  }
  return e;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c as { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  if (typeof asset !== "string" || !Number.isSafeInteger(t) || typeof open !== "string" || typeof close !== "string") return HOLD;
  if (!/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return HOLD;

  const tt = t as number;
  if (tt !== lastT) {
    // new step (lines arrive step by step, assets in ETH, SOL, RAY order)
    stepIdx += 1;
    lastT = tt;
  }
  const s = stateFor(asset as string);
  const openF = Number(open);
  const closeF = Number(close);
  if (!(openF > 0) || !(closeF > 0)) return HOLD;
  const logClose = Math.log(closeF);

  // Settle the pending order from the previous line: it filled at this candle's open
  // when this is the very next step (t == pending.t + STEP_MS).
  const pend = s.pending;
  if (pend !== null && tt === pend.t + STEP_MS) {
    fills += 1;
    if (pend.side === "buy") {
      s.held = true;
      // qty model: spend was 20% of equity at decision time; approximate with current equity
      const spend = equity() * (BUY_PCT / 100);
      const qty = ((spend * 0.997) * 1e12) / openF;
      s.qty = qty;
      btcBal -= spend;
      s.entryLog = Math.log(openF);
      s.peakLog = Math.log(openF);
    } else {
      s.held = false;
      const proceeds = ((s.qty * openF) / 1e12) * 0.997;
      btcBal += proceeds;
      s.qty = 0;
    }
  }
  s.pending = null;

  // Update indicators with this candle's close.
  s.prevEmaF = s.emaF;
  s.closes.push(logClose);
  s.emaF = s.emaF === null ? logClose : ALPHA_F * logClose + (1 - ALPHA_F) * s.emaF;
  s.emaS = s.emaS === null ? logClose : ALPHA_S * logClose + (1 - ALPHA_S) * s.emaS;
  if (s.held && logClose > s.peakLog) s.peakLog = logClose;

  // Global drawdown guard (equity marked at latest closes).
  const eq = equity();
  if (eq > peakEquity) peakEquity = eq;
  if (eq < peakEquity * (1 - DD_GUARD_BPS / 10000)) {
    pauseUntil = stepIdx + PAUSE_STEPS;
    peakEquity = eq; // re-arm from here so it does not fire every line
    if (s.held) {
      s.pending = { side: "sell", t: tt };
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  const warm = s.closes.length >= SLOW + 2;
  const lastStep = stepIdx >= TOTAL_STEPS - 1;

  // --- exits ---
  if (s.held) {
    const emaDown = s.emaF !== null && s.emaS !== null && s.emaF < s.emaS;
    const trailHit = logClose < s.peakLog - TRAIL_BPS / 10000;
    const stopHit = logClose < s.entryLog - STOP_BPS / 10000;
    if (emaDown || trailHit || stopHit) {
      s.pending = { side: "sell", t: tt };
      s.cooldownUntil = stepIdx + COOLDOWN;
      return { action: "sell", pct: 100 };
    }
    return HOLD;
  }

  // --- entries ---
  if (!warm || lastStep) return HOLD;
  if (stepIdx > TOTAL_STEPS - NO_ENTRY_TAIL - 1) return HOLD; // no entries in the tail
  if (stepIdx < pauseUntil || stepIdx < s.cooldownUntil) return HOLD;
  if (s.emaF === null || s.emaS === null || s.prevEmaF === null) return HOLD;
  const gapNeed = fills === 0 && stepIdx >= GAP_RELAX_STEP ? GAP_RELAXED_BPS : GAP_BPS;
  const gapOk = s.emaF - s.emaS > gapNeed / 10000;
  const rising = s.emaF > s.prevEmaF;
  const n = s.closes.length;
  const momOk = n >= 5 && logClose > s.closes[n - 5]; // 1h momentum positive
  if (gapOk && rising && momOk) {
    s.pending = { side: "buy", t: tt };
    return { action: "buy", pct: BUY_PCT };
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

async function main(): Promise<void> {
  for await (const line of stdinLines()) {
    process.stdout.write(JSON.stringify(decide(line)) + "\n");
  }
}

main().catch(() => process.exit(1));
