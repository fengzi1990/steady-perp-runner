import { ema, atr, realizedVolPct } from "./lib.ts";

export const PERP = {
  symbols: ["BTC-PERP.HYPERLIQUID", "ETH-PERP.HYPERLIQUID"],
  coins: ["BTC", "ETH"],
  notionalMin: 3000, notionalMax: 5000, equityFrac: 0.04,
  stopPct: -0.8, takePct: 1.2, maxHoldHours: 24,
  emaFast: 12, emaSlow: 48, trendAtrMult: 0.3,
  volMinPct: 0.05, volMaxPct: 0.6, // 1h realized vol band (mid-low)
};

export type Candle = { t:number; o:number; h:number; l:number; c:number };

export function perpSignal(candles: Candle[]): {side:"buy"|"sell"|null; reason:string; price:number} {
  const closes = candles.map(c=>c.c);
  const price = closes[closes.length-1];
  if (candles.length < 60) return { side:null, reason:"insufficient candles", price };
  const fast = ema(closes, PERP.emaFast), slow = ema(closes, PERP.emaSlow);
  const a = atr(candles), vol = realizedVolPct(closes);
  if (!isFinite(a) || a <= 0) return { side:null, reason:"no atr", price };
  if (vol < PERP.volMinPct || vol > PERP.volMaxPct) return { side:null, reason:`vol ${vol.toFixed(3)}% outside band`, price };
  const gap = fast - slow;
  if (Math.abs(gap) <= PERP.trendAtrMult * a) return { side:null, reason:"trend too weak (chop)", price };
  return { side: gap > 0 ? "buy" : "sell", reason:`ema gap ${gap.toFixed(2)} vs atr ${a.toFixed(2)}, vol ${vol.toFixed(3)}%`, price };
}

export function perpExit(entryPrice:number, side:"buy"|"sell", price:number, openedAtMs:number, nowMs:number): string|null {
  const pnlPct = (side === "buy" ? (price-entryPrice)/entryPrice : (entryPrice-price)/entryPrice) * 100;
  if (pnlPct <= PERP.stopPct) return `stop ${pnlPct.toFixed(2)}%`;
  if (pnlPct >= PERP.takePct) return `take ${pnlPct.toFixed(2)}%`;
  if (nowMs - openedAtMs >= PERP.maxHoldHours*3600_000) return "max hold 24h";
  return null;
}

export function perpNotional(equity:number): number {
  return Math.min(PERP.notionalMax, Math.max(PERP.notionalMin, equity * PERP.equityFrac));
}

export async function fetchCandles(coin:string): Promise<Candle[]> {
  const end = Date.now(), start = end - 96*3600_000;
  const res = await fetch("https://api.hyperliquid.xyz/info", {
    method:"POST", headers:{"content-type":"application/json"},
    body: JSON.stringify({ type:"candleSnapshot", req:{ coin, interval:"1h", startTime:start, endTime:end } }),
  });
  if (!res.ok) throw new Error(`hyperliquid ${res.status}`);
  const rows:any[] = await res.json();
  return rows.map(r=>({ t:r.t, o:+r.o, h:+r.h, l:+r.l, c:+r.c })).filter(c=>isFinite(c.c));
}
