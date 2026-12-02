import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDomainToAts, fetchAtsJobs } from "../src/ats_adapters.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 200 cold B2B SaaS, AI, DevTools, FinTech, Data, Security & E-Com domains (no pre-known slugs)
const BENCHMARK_200_DOMAINS = [
  "stripe.com", "linear.app", "vercel.com", "datadoghq.com", "figma.com",
  "notion.so", "airtable.com", "anthropic.com", "openai.com", "ramp.com",
  "brex.com", "rippling.com", "gusto.com", "deel.com", "lattice.com",
  "plaid.com", "chime.com", "coinbase.com", "robinhood.com", "carta.com",
  "mercury.com", "benchling.com", "vanta.com", "drata.com", "snyk.io",
  "wiz.io", "cloudflare.com", "fastly.com", "netlify.com", "supabase.com",
  "planetscale.com", "neon.tech", "render.com", "fly.io", "railway.app",
  "retool.com", "webflow.com", "framer.com", "miro.com", "loom.com",
  "canva.com", "calendly.com", "zapier.com", "make.com", "n8n.io",
  "clay.com", "apollo.io", "gong.io", "clari.com", "outreach.io",
  "salesloft.com", "6sense.com", "demandbase.com", "hubspot.com", "intercom.com",
  "zendesk.com", "freshworks.com", "gorgias.com", "klaviyo.com", "attentive.com",
  "braze.com", "customer.io", "segment.com", "amplitude.com", "mixpanel.com",
  "posthog.com", "heap.io", "fullstory.com", "hotjar.com", "pendo.io",
  "snowflake.com", "databricks.com", "fivetran.com", "airbyte.com", "getdbt.com",
  "astronomer.io", "prefect.io", "dagster.io", "hex.tech", "sigmacomputing.com",
  "thoughtspot.com", "monte-carlo-data.com", "hightouch.com", "census.dev", "rudderstack.com",
  "launchdarkly.com", "statsig.com", "optimizely.com", "contentful.com", "sanity.io",
  "algolia.com", "elasticsearch.co", "pinecone.io", "weaviate.io", "qdrant.tech",
  "cohere.com", "mistral.ai", "perplexity.ai", "scale.com", "weightsandbiases.com",
  "huggingface.co", "replicate.com", "modal.com", "together.ai", "fireworks.ai",
  "elevenlabs.io", "runwayml.com", "midjourney.com", "cursor.com", "replit.com",
  "sourcegraph.com", "sierra.ai", "harvey.ai", "glean.com", "hebbia.ai",
  "writer.com", "jasper.ai", "copy.ai", "descript.com", "synthesia.io",
  "heygen.com", "loom.com", "mux.com", "cloudinary.com", "twilio.com",
  "postmarkapp.com", "resend.com", "sendgrid.com", "mailgun.com", "okta.com",
  "auth0.com", "clerk.com", "workos.com", "stytch.com", "descope.com",
  "1password.com", "bitwarden.com", "tailscale.com", "teleport.com", "chainguard.dev",
  "semgrep.dev", "lacework.com", "orca.security", "cribl.io", "chronosphere.io",
  "honeycomb.io", "sentry.io", "pagerduty.com", "incident.io", "rootly.com",
  "linearb.io", "jellyfish.co", "swarmia.com", "coder.com", "gitpod.io",
  "postman.com", "insomnia.rest", "mintlify.com", "readme.com", "stoplight.io",
  "shopify.com", "rechargepayments.com", "yotpo.com", "loopreturns.com", "triplewhale.com",
  "northbeam.io", "postscript.io", "okendo.io", "rebuyengine.com", "skio.com",
  "fairing.co", "malomo.com", "shipbob.com", "flexport.com", "project44.com",
  "samsara.com", "motive.com", "procore.com", "servicetitan.com", "jobber.com",
  "housecallpro.com", "toasttab.com", "mindbodyonline.com", "vagaro.com", "jane.app",
  "podium.com", "birdeye.com", "checkr.com", "persona.com", "alloy.com",
  "sardine.ai", "unit.co", "modern-treasury.com", "lithic.com", "marqeta.com",
  "adyen.com", "checkout.com", "mollie.com", "paddle.com", "chargebee.com"
];

const UNIQUE_DOMAINS = Array.from(new Set(BENCHMARK_200_DOMAINS)).slice(0, 200);
const CONCURRENCY = 12;

async function runPool(items, limit, fn) {
  const out = [];
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

const startedAt = Date.now();
console.log(`Starting live 200-domain cold probe (${UNIQUE_DOMAINS.length} unique domains, concurrency=${CONCURRENCY})...`);

const stats = {
  totalDomains: UNIQUE_DOMAINS.length,
  resolvedCount: 0,
  byAts: {},
  byDiscoveryMethod: {},
  totalJobs: 0,
  boardsOver200Jobs: 0,
  jobsWithCreatedAt: 0,
  jobsUpdatedFallback: 0,
  jobsNew24h: 0,
  jobsNew7d: 0,
  jobsWithTechMentions: 0,
  jobsWithSalary: 0,
  errors: 0,
  sampleSignals: []
};

const perDomainResults = await runPool(UNIQUE_DOMAINS, CONCURRENCY, async (domain) => {
  const t0 = Date.now();
  try {
    const match = await resolveDomainToAts(domain);
    if (!match) return { domain, found: false, ms: Date.now() - t0 };

    stats.resolvedCount++;
    stats.byAts[match.ats] = (stats.byAts[match.ats] || 0) + 1;
    stats.byDiscoveryMethod[match.discoveryMethod] = (stats.byDiscoveryMethod[match.discoveryMethod] || 0) + 1;

    const jobs = await fetchAtsJobs(match.ats, match.slug, { companyDomain: domain });
    stats.totalJobs += jobs.length;
    if (jobs.length > 200) stats.boardsOver200Jobs++;

    let new24h = 0;
    let new7d = 0;
    for (const j of jobs) {
      if (j.timestamp_quality === "created_at") stats.jobsWithCreatedAt++;
      else if (j.timestamp_quality === "updated_at_fallback") stats.jobsUpdatedFallback++;
      if (j.is_new_24h) {
        stats.jobsNew24h++;
        new24h++;
        if (stats.sampleSignals.length < 10 && j.tech_mentions.length > 0) {
          stats.sampleSignals.push(j);
        }
      }
      if (j.age_hours !== null && j.age_hours <= 168) {
        stats.jobsNew7d++;
        new7d++;
      }
      if (j.tech_mentions.length > 0) stats.jobsWithTechMentions++;
      if (j.salary_min !== null) stats.jobsWithSalary++;
    }

    return {
      domain,
      found: true,
      ats: match.ats,
      slug: match.slug,
      discoveryMethod: match.discoveryMethod,
      totalJobs: jobs.length,
      new24h,
      new7d,
      ms: Date.now() - t0
    };
  } catch (err) {
    stats.errors++;
    return { domain, found: false, error: err.message, ms: Date.now() - t0 };
  }
});

const elapsedSec = Math.round(((Date.now() - startedAt) / 1000) * 10) / 10;
const estCuPer1k = Math.round((((elapsedSec / 3600) * 0.25) * (1000 / UNIQUE_DOMAINS.length)) * 10000) / 10000;
const estCostPer1kUsd = Math.round(estCuPer1k * 0.20 * 10000) / 10000;

const summary = {
  ranAt: new Date().toISOString(),
  elapsedSeconds: elapsedSec,
  hitRatePct: Math.round((stats.resolvedCount / stats.totalDomains) * 1000) / 10,
  createdAtCoveragePct: stats.totalJobs ? Math.round((stats.jobsWithCreatedAt / stats.totalJobs) * 1000) / 10 : 0,
  techSignalCoveragePct: stats.totalJobs ? Math.round((stats.jobsWithTechMentions / stats.totalJobs) * 1000) / 10 : 0,
  salaryCoveragePct: stats.totalJobs ? Math.round((stats.jobsWithSalary / stats.totalJobs) * 1000) / 10 : 0,
  estComputeUnitsPer1kDomains_256MB: estCuPer1k,
  estApifyComputeCostPer1kDomainsUsd: estCostPer1kUsd,
  ...stats
};

const outPath = path.join(__dirname, "..", "probe_results.json");
fs.writeFileSync(outPath, JSON.stringify({ summary, perDomainResults }, null, 2));

console.log("\n=== 200-DOMAIN VALIDATION PROBE SUMMARY ===");
console.log(JSON.stringify({ ...summary, sampleSignals: summary.sampleSignals.slice(0, 3) }, null, 2));
console.log(`\nFull receipt saved to: ${outPath}`);
