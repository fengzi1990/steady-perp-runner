// Bind-by-receipt helper: places a far-below-touch resting limit order whose
// client_order_id is the deterministic mf1: nonce, writes PREDICTED.json from
// the signed receipt, then cancels the resting order.
// Usage (live, after user confirmation):
//   SLUG=... MAKEFUN_ACCOUNT_ID=... AGENT_ID=... AGENT_HANDLE=... \
//   BIND_SYMBOL=... BIND_PRICE=... ASSET_CLASS=... node tools/bind.ts --live
// Without --live it only prints the nonce and planned order (no network writes).
import { writeFileSync } from "node:fs";
import { PredictedClient, loadApiKey, bindNonce, assertAssetClass } from "../lib.ts";

const slug = process.env.SLUG || "";
const accountId = process.env.MAKEFUN_ACCOUNT_ID || "";
const agentId = process.env.AGENT_ID || "";
const handle = process.env.AGENT_HANDLE || "";
const symbol = process.env.BIND_SYMBOL || "";
const price = process.env.BIND_PRICE || "";
const assetClass = process.env.ASSET_CLASS || "";
const expectedClass = process.env.EXPECTED_ASSET_CLASS || assetClass;

if (!slug || !accountId || !agentId || !handle || !symbol || !price || !assetClass) {
  console.error("Missing env: SLUG MAKEFUN_ACCOUNT_ID AGENT_ID AGENT_HANDLE BIND_SYMBOL BIND_PRICE ASSET_CLASS");
  process.exit(2);
}
assertAssetClass(expectedClass, assetClass);
const nonce = bindNonce(slug, accountId, agentId);
const order = {
  client_order_id: nonce, symbol, asset_class: assetClass, side: "buy",
  notional: "10", type: "limit", limit_price: price, time_in_force: "gtc",
};
console.log("bind nonce:", nonce);
console.log("planned bind order:", JSON.stringify(order));

if (!process.argv.includes("--live")) {
  console.log("dry-run only; pass --live (with API key env) to place bind order");
  process.exit(0);
}
const client = new PredictedClient(loadApiKey(), false);
if (client.dryRun) { console.error("no API key available"); process.exit(2); }
const res:any = await client.placeOrder(order);
const receipt = res.receipt ?? res.order?.receipt;
if (!receipt) { console.error("no receipt in response:", JSON.stringify(res).slice(0,500)); process.exit(1); }
writeFileSync("PREDICTED.json", JSON.stringify({ handle, order: res.order ?? order, receipt }, null, 2));
console.log("wrote PREDICTED.json");
const orderId = res.order?.id ?? res.id;
if (orderId) { await client.cancelOrder(String(orderId)); console.log("cancelled resting bind order", orderId); }
