import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PredictedClient, loadApiKey, orderLabel, riskGate, assertAssetClass } from "./lib.ts";
import { PERP, perpSignal, perpExit, perpNotional, fetchCandles } from "./strategy.ts";

// Entry behavior required by make.fun: copy PREDICTED.json to the output dir when present.
// Source is resolved from MAKEFUN_BOT_DIR or this file's directory, never the cwd,
// so the grader can run the bot from any working directory.
export function copyPredicted(): boolean {
  const botDir = process.env.MAKEFUN_BOT_DIR || dirname(fileURLToPath(import.meta.url));
  const src = join(botDir, "PREDICTED.json");
  if (!existsSync(src)) { console.log("PREDICTED.json not present yet (bind step pending)"); return false; }
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  const dest = join(outDir, "PREDICTED.json");
  try { mkdirSync(outDir, { recursive:true }); copyFileSync(src, dest); chmodSync(dest, 0o644); return true; }
  catch (e) { console.log(`copy to ${dest} failed (local run?):`, String(e)); return false; }
}

type State = { n:number; day:string; dayStartEquity:number; open:null|{symbol:string;side:"buy"|"sell";entry:number;openedAt:number;qty:string} };
function loadState(dir:string): State {
  try { return JSON.parse(readFileSync(`${dir}/state.json`,"utf8")); }
  catch { return { n:0, day:"", dayStartEquity:100000, open:null }; }
}
function saveState(dir:string, s:State) {
  try { mkdirSync(dir,{recursive:true}); writeFileSync(`${dir}/state.json`, JSON.stringify(s,null,2)); }
  catch (e) { console.log("saveState failed (read-only fs?):", String(e)); }
}

export async function runOnce(opts:{dryRun:boolean; offline:boolean}) {
  const commit8 = process.env.COMMIT8 || "00000000";
  const stateDir = process.env.STATE_DIR || "./state";
  const state = loadState(stateDir);
  const client = new PredictedClient(loadApiKey(), opts.dryRun);
  let equity = 100000;
  if (!client.dryRun) {
    const acct:any = await client.account();
    equity = Number(acct.equity ?? acct.cash ?? equity);
    const pos:any = await client.positions();
    console.log("positions:", JSON.stringify(pos).slice(0,500));
  }
  const today = new Date().toISOString().slice(0,10);
  if (state.day !== today) { state.day = today; state.dayStartEquity = equity; }
  const gate = riskGate({ equity, dayPnl: equity - state.dayStartEquity });
  console.log(`equity=${equity} gate=${gate.reason} dryRun=${client.dryRun}`);

  // Evaluate both symbols; pick first valid signal. Offline mode uses synthetic uptrend candles.
  for (let i=0;i<PERP.coins.length;i++) {
    const candles = opts.offline
      ? Array.from({length:80},(_,k)=>{ const c=100+k*0.15+(k%2?0.22:-0.22); return {t:k,o:c,h:c+0.4,l:c-0.4,c}; })
      : await fetchCandles(PERP.coins[i]).catch(e=>{ console.log("market data failed, skip:",String(e)); return []; });
    if (!candles.length) continue;
    const sig = perpSignal(candles);
    console.log(PERP.symbols[i], sig.side ?? "flat", sig.reason, "@", sig.price);

    if (state.open && state.open.symbol === PERP.symbols[i]) {
      const why = gate.flatten ? gate.reason : perpExit(state.open.entry, state.open.side, sig.price, state.open.openedAt, Date.now());
      if (why) {
        assertAssetClass("crypto", "crypto");
        state.n += 1;
        await client.placeOrder({ client_order_id: orderLabel(commit8, state.n), symbol: state.open.symbol,
          asset_class:"crypto", side: state.open.side==="buy"?"sell":"buy", qty: state.open.qty,
          type:"market", time_in_force:"gtc", position_effect:"close" });
        console.log("close:", why); state.open = null;
      }
      continue;
    }
    if (!state.open && gate.allowNew && sig.side) {
      assertAssetClass("crypto", "crypto");
      const notional = perpNotional(equity);
      state.n += 1;
      const res:any = await client.placeOrder({ client_order_id: orderLabel(commit8, state.n), symbol: PERP.symbols[i],
        asset_class:"crypto", side: sig.side, notional: String(notional), type:"market", time_in_force:"gtc", position_effect:"open" });
      if (!client.dryRun) state.open = { symbol:PERP.symbols[i], side:sig.side, entry:sig.price, openedAt:Date.now(), qty:String(notional/sig.price) };
      console.log("open", sig.side, notional, JSON.stringify(res).slice(0,200));
      break; // max 1 position
    }
  }
  saveState(stateDir, state);
  return state;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  copyPredicted();
  // Grader mode: an output dir is provided but no run flags, so only copy and exit.
  if (process.env.MAKEFUN_OUTPUT_DIR
    && !process.argv.includes("--once")
    && !process.argv.includes("--dry-run")
    && !process.argv.includes("--offline")) {
    // copy-only; fall through to exit 0 without trading or network access
  } else {
    const dryRun = process.argv.includes("--dry-run") || !loadApiKey();
    const offline = process.argv.includes("--offline");
    if (process.argv.includes("--once") || dryRun) {
      runOnce({ dryRun, offline }).then(()=>console.log("cycle done")).catch(e=>{ console.error(e); process.exit(1); });
    } else {
      console.log("Usage: node main.ts --once [--dry-run] [--offline]. Live mode requires PREDICTED_API_KEY or PREDICTED_KEY_FILE and COMMIT8 env.");
    }
  }
}
