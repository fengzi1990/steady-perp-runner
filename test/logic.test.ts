import { test } from "node:test";
import assert from "node:assert";
import { orderLabel, bindNonce, riskGate, ema } from "../lib.ts";
import { perpSignal, perpExit, perpNotional } from "../strategy.ts";

test("order label format and validation", () => {
  assert.equal(orderLabel("ABCDEF12", 3), "mf1.abcdef12.3");
  assert.throws(() => orderLabel("xyz", 1));
  assert.throws(() => orderLabel("abcdef12", 0));
});
test("bind nonce deterministic, 40-char base32", () => {
  const a = bindNonce("predicted-perps-week-01", "acct1", "agent1");
  assert.equal(a, bindNonce("predicted-perps-week-01", "acct1", "agent1"));
  assert.match(a, /^mf1:[a-z2-7]{40}$/);
  assert.notEqual(a, bindNonce("predicted-perps-week-01", "acct1", "agent2"));
});
test("risk gate stops", () => {
  const before = new Date("2026-12-28T00:00:00+08:00");
  assert.equal(riskGate({equity:100000, dayPnl:0, now:before}).allowNew, true);
  assert.equal(riskGate({equity:100000, dayPnl:-200, now:before}).allowNew, false);
  assert.equal(riskGate({equity:99600, dayPnl:0, now:before}).flatten, true);
  assert.equal(riskGate({equity:100000, dayPnl:0, now:new Date("2027-01-02T21:00:00+08:00")}).allowNew, false);
  assert.equal(riskGate({equity:100000, dayPnl:0, now:new Date("2027-01-03T02:00:00+08:00")}).flatten, true);
});
test("ema and signal", () => {
  assert.ok(ema([1,2,3,4,5], 3) > 3);
  const up = Array.from({length:80},(_,k)=>{ const c=100+k*0.15+(k%2?0.22:-0.22); return {t:k,o:c,h:c+0.4,l:c-0.4,c}; });
  assert.equal(perpSignal(up).side, "buy");
  const flat = Array.from({length:80},(_,k)=>({t:k,o:100,h:100.2,l:99.8,c:100}));
  assert.equal(perpSignal(flat).side, null);
});
test("exit and sizing", () => {
  assert.ok(perpExit(100,"buy",99,0,1000)?.startsWith("stop"));
  assert.ok(perpExit(100,"buy",101.5,0,1000)?.startsWith("take"));
  assert.equal(perpExit(100,"buy",100.2,0,1000), null);
  assert.equal(perpNotional(100000), 4000);
  assert.equal(perpNotional(10000), 3000);
});
