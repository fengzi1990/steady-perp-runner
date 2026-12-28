import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";

export const RISK = {
  startEquity: 100000,
  dailyLossStop: -150,
  weeklyEquityStop: 99700,
  noNewAfterCST: "2027-01-02T20:00:00+08:00",
  flatByCST: "2027-01-03T01:00:00+08:00",
};

export function ema(values: number[], period: number): number {
  if (!values.length) return NaN;
  const k = 2 / (period + 1);
  let e = values[0];
  for (const v of values.slice(1)) e = v * k + e * (1 - k);
  return e;
}

export function atr(candles: {h:number;l:number;c:number}[], period = 14): number {
  if (candles.length < 2) return NaN;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i-1].c;
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p)));
  }
  const tail = trs.slice(-period);
  return tail.reduce((a,b)=>a+b,0) / tail.length;
}

export function realizedVolPct(closes: number[], bars = 24): number {
  const tail = closes.slice(-bars-1);
  if (tail.length < 3) return NaN;
  const rets = tail.slice(1).map((v,i)=>Math.log(v/tail[i]));
  const mean = rets.reduce((a,b)=>a+b,0)/rets.length;
  const varr = rets.reduce((a,b)=>a+(b-mean)**2,0)/rets.length;
  return Math.sqrt(varr) * 100;
}

export function orderLabel(commit8: string, n: number): string {
  if (!/^[0-9a-f]{8}$/i.test(commit8)) throw new Error("commit8 must be 8 hex chars");
  if (!Number.isInteger(n) || n < 1) throw new Error("n must be positive integer");
  return `mf1.${commit8.toLowerCase()}.${n}`;
}

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
export function base32LowerNoPad(bytes: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function bindNonce(slug: string, makefunAccountId: string, agentId: string): string {
  const digest = createHash("sha256")
    .update(`makefun predicted bind v1\n${slug}\n${makefunAccountId}\n${agentId}`)
    .digest();
  return `mf1:${base32LowerNoPad(digest.subarray(0, 25))}`; // 25 bytes -> 40 chars
}

export function loadApiKey(): string | null {
  if (process.env.PREDICTED_API_KEY) return process.env.PREDICTED_API_KEY;
  const f = process.env.PREDICTED_KEY_FILE;
  if (f && existsSync(f)) return readFileSync(f, "utf8").trim() || null;
  return null;
}

export class PredictedClient {
  base: string; key: string | null; dryRun: boolean;
  constructor(key: string | null, dryRun: boolean) {
    this.base = process.env.PREDICTED_API_BASE || "https://api.predicted.gg";
    this.key = key; this.dryRun = dryRun || !key;
  }
  async req(method: string, path: string, body?: unknown): Promise<any> {
    if (this.dryRun && method !== "GET") {
      console.log(`[dry-run] ${method} ${path}`, JSON.stringify(body));
      return { dry_run: true, order: body };
    }
    const res = await fetch(this.base + path, {
      method,
      headers: { "content-type": "application/json", ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0,300)}`);
    return json;
  }
  account() { return this.req("GET", "/v1/account"); }
  positions() { return this.req("GET", "/v1/positions"); }
  instruments(assetClass: string) { return this.req("GET", `/v1/instruments?asset_class=${assetClass}`); }
  placeOrder(order: Record<string, unknown>) { return this.req("POST", "/v1/orders", order); }
  cancelOrder(id: string) { return this.req("DELETE", `/v1/orders/${encodeURIComponent(id)}`); }
}

export function riskGate(opts: {equity:number; dayPnl:number; now?:Date}): {allowNew:boolean; flatten:boolean; reason:string} {
  const now = opts.now ?? new Date();
  if (opts.equity < RISK.weeklyEquityStop) return { allowNew:false, flatten:true, reason:"weekly equity stop" };
  if (now >= new Date(RISK.flatByCST)) return { allowNew:false, flatten:true, reason:"flat-by deadline" };
  if (now >= new Date(RISK.noNewAfterCST)) return { allowNew:false, flatten:false, reason:"no new positions after cutoff" };
  if (opts.dayPnl <= RISK.dailyLossStop) return { allowNew:false, flatten:false, reason:"daily loss stop" };
  return { allowNew:true, flatten:false, reason:"ok" };
}

export function assertAssetClass(expected: string, actual: string): void {
  if (expected !== actual) throw new Error(`asset class purity: expected ${expected}, got ${actual}`);
}
