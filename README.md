# Multi-ATS 24-Hour Hiring Signal & Tech-Intent Enricher (Greenhouse, Lever, Ashby + MCP)

Stop paying $300-$800/month for Clay/Apollo seats or burning 20,000 LLM tokens scraping raw job HTML.

This **pure-HTTP, zero-proxy** Apify Actor auto-discovers public ATS boards from a list of company domains, removes the 200-job cap, filters strictly for **true last-24-hour newly posted jobs**, and deterministically extracts **B2B tech-stack mentions, buying triggers, seniority, remote status, and salary bands** into compact `<350-token` JSON.

Supports **Batch Runs (Clay, n8n, Make)** AND **Always-On Standby Mode (REST API + MCP Server)** for AI sales and recruiting agents.

## Supported Public JSON ATS Platforms (No Browser Scraping)
- **Greenhouse** (`boards-api.greenhouse.io`) - No 200-job cap; uses true `first_published` timestamp
- **Ashby** (`api.ashbyhq.com`) - Includes structured `compensation` tiers when published
- **Lever** (`api.lever.co`) - Uses true `createdAt` timestamp + `salaryRange`
- **SmartRecruiters** (`api.smartrecruiters.com`) - Full pagination + `releasedDate`
- **Workable** (`apply.workable.com`) - Public v3 job board API
- **Recruitee** (`*.recruitee.com/api/offers`) - Public offers JSON

## Why GTM Engineers & Recruiters Use This Instead of Generic Job Scrapers
1. **Domain-to-ATS Auto-Discovery:** Pass 1,000 company domains (`stripe.com`, `linear.app`, `brex.com`) with zero manual slug hunting.
2. **True 24-Hour Delta Filtering:** Uses `first_published` / `createdAt` (never silently confusing a minor edit with a new job).
3. **Zero Token Bonfire:** Deterministic regex extraction pulls 100+ B2B tools (`Salesforce`, `HubSpot`, `Snowflake`, `Databricks`, `SOC 2`, `Klaviyo`, `OpenAI`) and buying triggers (`first hire`, `migration`, `greenfield`, `IPO readiness`) without an LLM call.
4. **Pay-Per-Event (PPE) Fairness:** You are only billed for active boards with live jobs (`board-scanned`) and matched signals (`new-job-signal`). Nonexistent/empty boards cost `$0`.

## Example Input (Batch Mode)
```json
{
  "domains": ["stripe.com", "linear.app", "brex.com", "datadoghq.com"],
  "postedWithinHours": 24,
  "roleKeywords": ["RevOps", "Data", "Product Manager", "Security"],
  "customTechKeywords": ["Clay", "Snowflake", "HubSpot"],
  "includeDescriptionText": false
}
```

## Example Output Record
```json
{
  "company_domain": "brex.com",
  "ats": "greenhouse",
  "board_slug": "brex",
  "job_id": "8967970002",
  "title": "Senior Product Manager, Travel",
  "department": "Product",
  "seniority": "lead_manager",
  "location": "San Francisco, California, United States",
  "remote_type": "unspecified",
  "salary_min": 184000,
  "salary_max": 230000,
  "salary_currency": "USD",
  "published_at": "2026-12-01T20:34:07-05:00",
  "updated_at": "2026-12-01T20:34:07-05:00",
  "timestamp_quality": "created_at",
  "age_hours": 12.5,
  "is_new_24h": true,
  "tech_mentions": ["Outreach"],
  "intent_triggers": [],
  "apply_url": "https://www.brex.com/careers/8967970002?gh_jid=8967970002"
}
```

## Standby Mode (REST API & MCP Server)
When Standby Mode is enabled in Apify Console:
- **REST API:** `POST https://<your-actor>.apify.actor/api/hiring-signals`
- **Quick GET:** `GET https://<your-actor>.apify.actor/api/hiring-signals?domains=stripe.com,linear.app&hours=24`
- **MCP Endpoint:** `POST https://<your-actor>.apify.actor/mcp` (exposes tool `get_recent_hiring_signals`)

## Recommended Pay-Per-Event (PPE) Setup in Apify Console
- `board-scanned`: `$0.002` per active ATS board scanned (`$2.00 / 1,000 boards`)
- `new-job-signal`: `$0.003` per matched hiring signal returned (`$3.00 / 1,000 signals`)
