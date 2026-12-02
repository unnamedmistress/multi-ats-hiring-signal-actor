// Deterministic B2B tech-stack & buying-intent dictionary for job descriptions.
// Zero LLM tokens required.

export const B2B_TECH_DICTIONARY = {
  crm_revops: [
    "Salesforce", "HubSpot", "Marketo", "Pardot", "Clay", "Apollo", "Outreach",
    "Salesloft", "Gong", "Clari", "Chili Piper", "6sense", "Demandbase",
    "ZoomInfo", "Clearbit", "LeanData", "CPQ", "NetSuite", "Zendesk", "Intercom",
    "Gainsight", "Braze", "Klaviyo", "Attentive", "Customer.io", "Segment"
  ],
  data_cloud: [
    "Snowflake", "Databricks", "BigQuery", "Redshift", "dbt", "Airflow", "Fivetran",
    "Airbyte", "Kafka", "Spark", "Looker", "Tableau", "Power BI", "Sigma",
    "ClickHouse", "PostgreSQL", "MongoDB", "Redis", "Elasticsearch", "AWS",
    "GCP", "Azure", "Terraform", "Kubernetes", "Docker", "Datadog", "Grafana"
  ],
  security_compliance: [
    "SOC 2", "SOC2", "ISO 27001", "HIPAA", "FedRAMP", "GDPR", "PCI-DSS", "PCI DSS",
    "Okta", "CrowdStrike", "Wiz", "Snyk", "Vanta", "Drata", "Splunk", "SentinelOne",
    "Cloudflare", "IAM", "SSO", "SAML", "Zero Trust"
  ],
  ai_engineering: [
    "OpenAI", "Anthropic", "Claude", "LangChain", "LangGraph", "PyTorch",
    "Hugging Face", "RAG", "Vector Database", "Pinecone", "Weaviate", "MCP",
    "LLM", "Fine-tuning", "MLOps", "vLLM", "Ray"
  ],
  ecommerce_payments: [
    "Shopify", "Shopify Plus", "Stripe", "Adyen", "Recharge", "Yotpo", "Gorgias",
    "Triple Whale", "Loop Returns", "Magento", "WooCommerce", "SAP", "ERP"
  ],
  buying_triggers: [
    "greenfield", "first hire", "build from scratch", "migration", "replatform",
    "IPO readiness", "SOX compliance", "scale from", "0 to 1", "zero to one",
    "implementing Salesforce", "implementing HubSpot", "implementing NetSuite"
  ]
};

const COMPILED_PATTERNS = [];
for (const [category, terms] of Object.entries(B2B_TECH_DICTIONARY)) {
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`, "i");
    COMPILED_PATTERNS.push({ category, term, regex });
  }
}

export function extractTechSignals(text, customKeywords = []) {
  if (!text) return { techMentions: [], intentTriggers: [] };
  const techSet = new Set();
  const triggerSet = new Set();

  for (const { category, term, regex } of COMPILED_PATTERNS) {
    if (regex.test(text)) {
      if (category === "buying_triggers") triggerSet.add(term);
      else techSet.add(term);
    }
  }

  for (const kw of customKeywords) {
    if (!kw || typeof kw !== "string") continue;
    const escaped = kw.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escaped && new RegExp(`(?<![a-zA-Z0-9])${escaped}(?![a-zA-Z0-9])`, "i").test(text)) {
      techSet.add(kw.trim());
    }
  }

  return {
    techMentions: Array.from(techSet),
    intentTriggers: Array.from(triggerSet)
  };
}

export function inferSeniority(title = "") {
  const t = title.toLowerCase();
  if (/\b(chief|ceo|cto|cfo|cro|cmo|ciso|coo|vp|vice president|svp|evp|head of)\b/.test(t)) return "executive";
  if (/\b(director|dir\.?)\b/.test(t)) return "director";
  if (/\b(staff|principal|architect|distinguished|lead|manager|mgr)\b/.test(t)) return "lead_manager";
  if (/\b(senior|sr\.?|iii|iv)\b/.test(t)) return "senior";
  if (/\b(intern|junior|jr\.?|entry|associate|new grad)\b/.test(t)) return "junior";
  return "mid";
}

export function inferRemoteType(location = "", title = "", desc = "") {
  const combined = `${location} ${title}`.toLowerCase();
  if (/\bremote\b/.test(combined)) return "remote";
  if (/\bhybrid\b/.test(combined)) return "hybrid";
  if (/\b(on-site|onsite|in-office|in person)\b/.test(combined)) return "onsite";
  if (/\bremote\b/.test((desc || "").slice(0, 600).toLowerCase())) return "remote_mentioned";
  return "unspecified";
}

export function extractSalaryFromText(text = "") {
  if (!text) return null;
  // Matches patterns like "$150,000 - $210,000" or "$150k - $200k"
  const rangeMatch = text.match(/\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}k)\s*(?:-|to|–|—)\s*\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}k)/i);
  if (!rangeMatch) return null;
  const parseVal = (raw) => {
    const clean = raw.toLowerCase().replace(/,/g, "");
    if (clean.endsWith("k")) return parseInt(clean.slice(0, -1), 10) * 1000;
    return parseInt(clean, 10);
  };
  const min = parseVal(rangeMatch[1]);
  const max = parseVal(rangeMatch[2]);
  if (min >= 30000 && max <= 1000000 && max >= min) {
    return { min, max, currency: "USD" };
  }
  return null;
}

export function stripHtml(html = "") {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}
