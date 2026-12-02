import http from "node:http";
import { Actor, log } from "apify";
import { resolveDomainToAts, fetchAtsJobs, cleanDomain } from "./ats_adapters.mjs";

const DEFAULT_PLATFORMS = ["greenhouse", "ashby", "lever", "smartrecruiters", "workable", "recruitee"];

async function processQueue(items, limit, workerFn) {
  const results = [];
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      results.push(await workerFn(current));
    }
  });
  await Promise.all(workers);
  return results;
}

async function safeCharge(eventName, count = 1) {
  if (!count || count <= 0) return;
  try {
    await Actor.charge({ eventName, count });
  } catch {
    // Safe no-op when running locally without Apify PPE configured
  }
}

export async function runHiringSignalsQuery(params = {}) {
  const {
    domains = [],
    boardSlugs = [],
    atsPlatforms = DEFAULT_PLATFORMS,
    postedWithinHours = 24,
    roleKeywords = [],
    customTechKeywords = [],
    includeDescriptionText = false,
    concurrency = 10
  } = params;

  const targets = [];

  for (const item of boardSlugs) {
    const [ats, slug] = String(item).split(":");
    if (ats && slug) {
      targets.push({ ats: ats.trim().toLowerCase(), slug: slug.trim(), domain: null, discoveryMethod: "explicit_slug" });
    }
  }

  const uniqueDomains = Array.from(new Set((Array.isArray(domains) ? domains : []).map(cleanDomain).filter(Boolean)));
  const roleRegexes = (Array.isArray(roleKeywords) ? roleKeywords : [])
    .filter(Boolean)
    .map((kw) => new RegExp(String(kw).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));

  const resolvedFromDomains = await processQueue(uniqueDomains, concurrency, async (domain) => {
    const match = await resolveDomainToAts(domain, atsPlatforms);
    return match || null;
  });

  for (const match of resolvedFromDomains) {
    if (match) targets.push(match);
  }

  const allMatched = [];
  const boardSummaries = [];

  await processQueue(targets, concurrency, async (target) => {
    try {
      await safeCharge("board-scanned", 1);

      const jobs = await fetchAtsJobs(target.ats, target.slug, {
        companyDomain: target.domain,
        customTechKeywords,
        includeDescriptionText
      });

      const filtered = jobs.filter((job) => {
        if (postedWithinHours > 0) {
          if (job.age_hours === null || job.age_hours > postedWithinHours) return false;
        }
        if (roleRegexes.length > 0) {
          if (!roleRegexes.some((rx) => rx.test(job.title))) return false;
        }
        return true;
      });

      if (filtered.length > 0) {
        allMatched.push(...filtered);
        await safeCharge("new-job-signal", filtered.length);
      }

      boardSummaries.push({
        domain: target.domain,
        ats: target.ats,
        slug: target.slug,
        totalOpenJobs: jobs.length,
        matchedSignals: filtered.length
      });
    } catch (err) {
      boardSummaries.push({
        domain: target.domain,
        ats: target.ats,
        slug: target.slug,
        error: err.message
      });
    }
  });

  return {
    scannedBoards: targets.length,
    unresolvedDomains: uniqueDomains.length - resolvedFromDomains.filter(Boolean).length,
    totalMatchedSignals: allMatched.length,
    boardSummaries,
    signals: allMatched
  };
}

const MCP_TOOLS = [
  {
    name: "get_recent_hiring_signals",
    description:
      "Auto-discover public ATS boards (Greenhouse, Ashby, Lever, SmartRecruiters, Workable, Recruitee) from company domains and return newly posted jobs with B2B tech-stack mentions, buying triggers, seniority, and salary bands.",
    inputSchema: {
      type: "object",
      properties: {
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Company domains (e.g., ['stripe.com', 'linear.app'])."
        },
        boardSlugs: {
          type: "array",
          items: { type: "string" },
          description: "Optional explicit slugs in 'ats:slug' format (e.g., ['greenhouse:stripe'])."
        },
        postedWithinHours: {
          type: "integer",
          default: 24,
          description: "Filter for jobs published within the last N hours (0 = all open jobs)."
        },
        roleKeywords: {
          type: "array",
          items: { type: "string" },
          description: "Optional job title keywords (e.g., ['RevOps', 'Data Engineer'])."
        },
        customTechKeywords: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra tech keywords to detect in job descriptions."
        }
      }
    }
  }
];

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"
  });
  res.end(body);
}

export function startStandbyServer(port) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization"
      });
      return res.end();
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    // Apify Standby readiness probe & info
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return sendJson(res, 200, {
        status: "ok",
        service: "multi-ats-hiring-signal-enricher",
        mode: "standby",
        endpoints: {
          rest: "POST /api/hiring-signals",
          restGet: "GET /api/hiring-signals?domains=stripe.com,linear.app&hours=24",
          mcp: "POST /mcp"
        }
      });
    }

    // REST GET/POST for n8n, Clay, Make, or direct API calls
    if (url.pathname === "/api/hiring-signals") {
      try {
        let params;
        if (req.method === "GET") {
          const domainsParam = url.searchParams.get("domains") || "";
          const slugsParam = url.searchParams.get("boardSlugs") || "";
          const hoursParam = url.searchParams.get("hours");
          const rolesParam = url.searchParams.get("roles") || "";
          params = {
            domains: domainsParam ? domainsParam.split(",").map((s) => s.trim()).filter(Boolean) : [],
            boardSlugs: slugsParam ? slugsParam.split(",").map((s) => s.trim()).filter(Boolean) : [],
            postedWithinHours: hoursParam !== null ? Number(hoursParam) : 24,
            roleKeywords: rolesParam ? rolesParam.split(",").map((s) => s.trim()).filter(Boolean) : []
          };
        } else if (req.method === "POST") {
          params = await readJsonBody(req);
        } else {
          return sendJson(res, 405, { error: "Method not allowed" });
        }

        const result = await runHiringSignalsQuery(params);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // Streamable HTTP JSON-RPC 2.0 MCP Server endpoint
    if (req.method === "POST" && url.pathname === "/mcp") {
      try {
        const rpc = await readJsonBody(req);
        const { id = null, method, params = {} } = rpc;

        if (method === "initialize") {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "multi-ats-hiring-signal-enricher", version: "1.0.0" }
            }
          });
        }

        if (method === "notifications/initialized") {
          return sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
        }

        if (method === "tools/list") {
          return sendJson(res, 200, { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } });
        }

        if (method === "tools/call") {
          const toolName = params.name;
          const args = params.arguments || {};
          if (toolName !== "get_recent_hiring_signals") {
            return sendJson(res, 200, {
              jsonrpc: "2.0",
              id,
              error: { code: -32601, message: `Unknown tool: ${toolName}` }
            });
          }
          const result = await runHiringSignalsQuery(args);
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(result) }],
              isError: false
            }
          });
        }

        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${method}` }
        });
      } catch (err) {
        return sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: err.message }
        });
      }
    }

    return sendJson(res, 404, { error: "Not found" });
  });

  server.listen(port, () => {
    log.info(`Standby HTTP + MCP server listening on port ${port}`);
  });
  return server;
}

const isDirectRun = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());

if (isDirectRun) {
  await Actor.init();

  const isStandby = process.env.APIFY_META_ORIGIN === "STANDBY" || process.env.LOCAL_STANDBY === "1";
  if (isStandby) {
    const port = Number(process.env.ACTOR_STANDBY_PORT || process.env.APIFY_CONTAINER_PORT || 4321);
    startStandbyServer(port);
  } else {
    const input = (await Actor.getInput()) || {};
    log.info("Starting batch Multi-ATS hiring signal scan...");
    const result = await runHiringSignalsQuery(input);
    if (result.signals.length > 0) {
      await Actor.pushData(result.signals);
    }
    log.info(
      `Done. Scanned ${result.scannedBoards} active boards (${result.unresolvedDomains} unresolved domains), pushed ${result.totalMatchedSignals} hiring signals.`
    );
    await Actor.exit();
  }
}
