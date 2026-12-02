import assert from "node:assert/strict";
import { startStandbyServer } from "../src/main.mjs";

const PORT = 4399;
const BASE = `http://127.0.0.1:${PORT}`;
const server = startStandbyServer(PORT);

async function runSmokeTest() {
  try {
    // 1. Apify Standby readiness probe
    const healthRes = await fetch(`${BASE}/`);
    assert.equal(healthRes.status, 200, "GET / must return 200");
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, "ok");
    console.log("PASS 1/4: GET / readiness probe ->", healthJson.status);

    // 2. MCP tools/list
    const listRes = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    });
    const listJson = await listRes.json();
    assert.equal(listJson.result.tools[0].name, "get_recent_hiring_signals");
    console.log("PASS 2/4: POST /mcp tools/list ->", listJson.result.tools[0].name);

    // 3. MCP tools/call on live domains (stripe.com + linear.app, 168h window)
    const callRes = await fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "get_recent_hiring_signals",
          arguments: { domains: ["stripe.com", "linear.app"], postedWithinHours: 168 }
        }
      })
    });
    const callJson = await callRes.json();
    const parsed = JSON.parse(callJson.result.content[0].text);
    assert.equal(parsed.scannedBoards, 2, "Expected 2 active boards scanned");
    assert.ok(parsed.boardSummaries.some((b) => b.ats === "greenhouse" && b.totalOpenJobs > 200), "Expected Stripe Greenhouse >200 jobs");
    console.log("PASS 3/4: POST /mcp tools/call ->", {
      scannedBoards: parsed.scannedBoards,
      totalMatchedSignals7d: parsed.totalMatchedSignals,
      boards: parsed.boardSummaries
    });

    // 4. REST GET /api/hiring-signals with nonexistent domain (must NOT false-positive!)
    const restRes = await fetch(`${BASE}/api/hiring-signals?domains=definitelynotarealcompanyxyz12345.com&hours=24`);
    const restJson = await restRes.json();
    assert.equal(restJson.scannedBoards, 0, "Nonexistent domain must resolve to 0 boards (no false billing)");
    console.log("PASS 4/4: REST GET nonexistent domain -> scannedBoards:", restJson.scannedBoards, "(zero false-positive billing)");

    console.log("\nALL 4 SMOKE TESTS PASSED!");
  } finally {
    server.close();
  }
}

runSmokeTest().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  server.close();
  process.exit(1);
});
