import {
  extractTechSignals,
  inferSeniority,
  inferRemoteType,
  extractSalaryFromText,
  stripHtml
} from "./tech_dictionary.mjs";

const DEFAULT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; MultiATSHiringSignalBot/1.0)",
  "Accept": "application/json, text/html;q=0.9,*/*;q=0.8"
};

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      headers: { ...DEFAULT_HEADERS, ...(options.headers || {}) },
      signal: controller.signal
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

export function cleanDomain(raw = "") {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0];
}

function candidateSlugsFromDomain(domain) {
  const host = cleanDomain(domain);
  const base = host.split(".")[0] || "";
  const slugs = new Set();
  if (base) slugs.add(base);
  // Strip common suffixes like hq, app, io, labs, ai
  const stripped = base.replace(/(hq|app|labs|inc|tech)$/i, "");
  if (stripped && stripped.length >= 3) slugs.add(stripped);
  const noHyphen = base.replace(/-/g, "");
  if (noHyphen && noHyphen !== base) slugs.add(noHyphen);
  return Array.from(slugs);
}

const ATS_URL_PATTERNS = [
  { ats: "greenhouse", regex: /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board\?for=)?([a-z0-9_-]+)/i },
  { ats: "greenhouse", regex: /boards-api\.greenhouse\.io\/v1\/boards\/([a-z0-9_-]+)/i },
  { ats: "ashby", regex: /jobs\.ashbyhq\.com\/([a-z0-9_.-]+)/i },
  { ats: "lever", regex: /jobs\.lever\.co\/([a-z0-9_-]+)/i },
  { ats: "smartrecruiters", regex: /jobs\.smartrecruiters\.com\/([a-z0-9_-]+)/i },
  { ats: "workable", regex: /apply\.workable\.com\/([a-z0-9_-]+)/i },
  { ats: "recruitee", regex: /https?:\/\/([a-z0-9-]+)\.recruitee\.com/i }
];

function extractAtsFromText(text, enabledSet) {
  if (!text) return null;
  for (const { ats, regex } of ATS_URL_PATTERNS) {
    if (!enabledSet.has(ats)) continue;
    const match = text.match(regex);
    if (match && match[1]) {
      const slug = match[1].replace(/\/$/, "");
      if (!["embed", "jobs", "api", "v1", "careers", "www"].includes(slug.toLowerCase())) {
        return { ats, slug, discoveryMethod: "careers_html_link" };
      }
    }
  }
  return null;
}

async function probeDirectSlug(ats, slug) {
  const endpoints = {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
    lever: `https://api.lever.co/v0/postings/${slug}?mode=json`,
    smartrecruiters: `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=1`,
    workable: `https://apply.workable.com/api/v3/accounts/${slug}/jobs`,
    recruitee: `https://${slug}.recruitee.com/api/offers`
  };
  const url = endpoints[ats];
  if (!url) return false;
  try {
    const res = ats === "workable"
      ? await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "", limit: 1 }) }, 5000)
      : await fetchWithTimeout(url, {}, 5000);
    if (!res.ok) return false;
    const data = await res.json();
    if (ats === "greenhouse") return Array.isArray(data?.jobs) && data.jobs.length > 0;
    if (ats === "ashby") return Array.isArray(data?.jobs) && data.jobs.length > 0;
    if (ats === "lever") return Array.isArray(data) && data.length > 0;
    if (ats === "smartrecruiters") return Array.isArray(data?.content) && data.content.length > 0;
    if (ats === "workable") return Array.isArray(data?.results) && data.results.length > 0;
    if (ats === "recruitee") return Array.isArray(data?.offers) && data.offers.length > 0;
    return false;
  } catch {
    return false;
  }
}

export async function resolveDomainToAts(domain, enabledPlatforms = ["greenhouse", "ashby", "lever", "smartrecruiters", "workable", "recruitee"]) {
  const host = cleanDomain(domain);
  const enabledSet = new Set(enabledPlatforms);

  // Step 1: Fast direct-slug probe on top 3 high-hit ATSs (Greenhouse, Ashby, Lever)
  const slugs = candidateSlugsFromDomain(host);
  const fastOrder = ["greenhouse", "ashby", "lever", "smartrecruiters", "workable", "recruitee"].filter((a) => enabledSet.has(a));
  for (const slug of slugs) {
    const probes = await Promise.all(
      fastOrder.slice(0, 3).map(async (ats) => ((await probeDirectSlug(ats, slug)) ? { ats, slug, discoveryMethod: "direct_slug_probe" } : null))
    );
    const hit = probes.find(Boolean);
    if (hit) return { domain: host, ...hit };
  }

  // Step 2: Inspect /careers and /jobs redirects + HTML for embedded ATS board URLs
  for (const path of ["/careers", "/jobs", ""]) {
    try {
      const res = await fetchWithTimeout(`https://${host}${path}`, { redirect: "follow" }, 6000);
      const fromFinalUrl = extractAtsFromText(res.url, enabledSet);
      if (fromFinalUrl) return { domain: host, ...fromFinalUrl, discoveryMethod: "careers_redirect" };
      if (res.ok) {
        const html = (await res.text()).slice(0, 200000);
        const fromHtml = extractAtsFromText(html, enabledSet);
        if (fromHtml) return { domain: host, ...fromHtml };
      }
    } catch {
      // Try next path
    }
  }

  // Step 3: Remaining direct-slug probes (SmartRecruiters, Workable, Recruitee)
  for (const slug of slugs) {
    const probes = await Promise.all(
      fastOrder.slice(3).map(async (ats) => ((await probeDirectSlug(ats, slug)) ? { ats, slug, discoveryMethod: "direct_slug_probe" } : null))
    );
    const hit = probes.find(Boolean);
    if (hit) return { domain: host, ...hit };
  }

  return null;
}

function normalizeJob({
  companyDomain,
  ats,
  slug,
  jobId,
  title,
  department,
  location,
  publishedAt,
  updatedAt,
  timestampQuality,
  applyUrl,
  rawHtmlOrText,
  explicitSalary,
  customTechKeywords,
  includeDescriptionText
}) {
  const cleanText = stripHtml(rawHtmlOrText || "");
  const { techMentions, intentTriggers } = extractTechSignals(`${title} ${cleanText}`, customTechKeywords);
  const salary = explicitSalary || extractSalaryFromText(cleanText);
  const nowMs = Date.now();
  const pubMs = publishedAt ? Date.parse(publishedAt) : NaN;
  const ageHours = Number.isFinite(pubMs) ? Math.max(0, Math.round(((nowMs - pubMs) / 3600000) * 10) / 10) : null;

  const record = {
    company_domain: companyDomain || null,
    ats,
    board_slug: slug,
    job_id: String(jobId),
    title: title || "",
    department: department || null,
    seniority: inferSeniority(title),
    location: location || null,
    remote_type: inferRemoteType(location, title, cleanText),
    salary_min: salary?.min ?? null,
    salary_max: salary?.max ?? null,
    salary_currency: salary?.currency ?? null,
    published_at: publishedAt || null,
    updated_at: updatedAt || null,
    timestamp_quality: timestampQuality,
    age_hours: ageHours,
    is_new_24h: ageHours !== null ? ageHours <= 24 : false,
    tech_mentions: techMentions,
    intent_triggers: intentTriggers,
    apply_url: applyUrl || null
  };

  if (includeDescriptionText) {
    record.description_text = cleanText.slice(0, 4000);
  }
  return record;
}

export async function fetchAtsJobs(ats, slug, opts = {}) {
  const { companyDomain = null, customTechKeywords = [], includeDescriptionText = false } = opts;

  if (ats === "greenhouse") {
    const res = await fetchWithTimeout(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`, {}, 12000);
    if (!res.ok) throw new Error(`Greenhouse HTTP ${res.status}`);
    const data = await res.json();
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.map((j) =>
      normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.id,
        title: j.title,
        department: j.departments?.[0]?.name || null,
        location: j.location?.name || null,
        publishedAt: j.first_published || j.updated_at || null,
        updatedAt: j.updated_at || null,
        timestampQuality: j.first_published ? "created_at" : "updated_at_fallback",
        applyUrl: j.absolute_url,
        rawHtmlOrText: j.content,
        customTechKeywords,
        includeDescriptionText
      })
    );
  }

  if (ats === "ashby") {
    const res = await fetchWithTimeout(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`, {}, 12000);
    if (!res.ok) throw new Error(`Ashby HTTP ${res.status}`);
    const data = await res.json();
    const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
    return jobs.map((j) => {
      let explicitSalary = null;
      const tier = j.compensation?.compensationTiers?.[0] || j.compensation?.summaryComponents?.[0];
      if (tier?.minValue && tier?.maxValue) {
        explicitSalary = {
          min: Number(tier.minValue),
          max: Number(tier.maxValue),
          currency: tier.currencyCode || "USD"
        };
      }
      return normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.id,
        title: j.title,
        department: j.department || j.team || null,
        location: j.location || (j.isRemote ? "Remote" : null),
        publishedAt: j.publishedAt || null,
        updatedAt: j.publishedAt || null,
        timestampQuality: j.publishedAt ? "created_at" : "missing",
        applyUrl: j.jobUrl || j.applyUrl,
        rawHtmlOrText: j.descriptionPlain || j.descriptionHtml,
        explicitSalary,
        customTechKeywords,
        includeDescriptionText
      });
    });
  }

  if (ats === "lever") {
    const res = await fetchWithTimeout(`https://api.lever.co/v0/postings/${slug}?mode=json`, {}, 12000);
    if (!res.ok) throw new Error(`Lever HTTP ${res.status}`);
    const jobs = await res.json();
    if (!Array.isArray(jobs)) return [];
    return jobs.map((j) => {
      const createdIso = j.createdAt ? new Date(j.createdAt).toISOString() : null;
      const explicitSalary =
        j.salaryRange?.min && j.salaryRange?.max
          ? { min: Number(j.salaryRange.min), max: Number(j.salaryRange.max), currency: j.salaryRange.currency || "USD" }
          : null;
      return normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.id,
        title: j.text,
        department: j.categories?.department || j.categories?.team || null,
        location: j.categories?.location || null,
        publishedAt: createdIso,
        updatedAt: createdIso,
        timestampQuality: createdIso ? "created_at" : "missing",
        applyUrl: j.hostedUrl || j.applyUrl,
        rawHtmlOrText: `${j.descriptionPlain || ""} ${(j.lists || []).map((l) => l.content).join(" ")}`,
        explicitSalary,
        customTechKeywords,
        includeDescriptionText
      });
    });
  }

  if (ats === "smartrecruiters") {
    const allJobs = [];
    let offset = 0;
    const limit = 100;
    while (offset < 1000) {
      const res = await fetchWithTimeout(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=${limit}&offset=${offset}`, {}, 12000);
      if (!res.ok) throw new Error(`SmartRecruiters HTTP ${res.status}`);
      const data = await res.json();
      const batch = Array.isArray(data?.content) ? data.content : [];
      allJobs.push(...batch);
      if (batch.length < limit) break;
      offset += limit;
    }
    return allJobs.map((j) =>
      normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.id,
        title: j.name,
        department: j.department?.label || null,
        location: [j.location?.city, j.location?.region, j.location?.country].filter(Boolean).join(", "),
        publishedAt: j.releasedDate || null,
        updatedAt: j.releasedDate || null,
        timestampQuality: j.releasedDate ? "created_at" : "missing",
        applyUrl: `https://jobs.smartrecruiters.com/${slug}/${j.id}`,
        rawHtmlOrText: `${j.name || ""} ${j.department?.label || ""}`,
        customTechKeywords,
        includeDescriptionText
      })
    );
  }

  if (ats === "workable") {
    const res = await fetchWithTimeout(
      `https://apply.workable.com/api/v3/accounts/${slug}/jobs`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "", limit: 250 }) },
      12000
    );
    if (!res.ok) throw new Error(`Workable HTTP ${res.status}`);
    const data = await res.json();
    const jobs = Array.isArray(data?.results) ? data.results : [];
    return jobs.map((j) =>
      normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.shortcode || j.id,
        title: j.title,
        department: Array.isArray(j.department) ? j.department[0] : j.department || null,
        location: [j.location?.city, j.location?.region, j.location?.country].filter(Boolean).join(", "),
        publishedAt: j.published || null,
        updatedAt: j.published || null,
        timestampQuality: j.published ? "created_at" : "missing",
        applyUrl: `https://apply.workable.com/${slug}/j/${j.shortcode}/`,
        rawHtmlOrText: `${j.title || ""} ${(j.department || []).join(" ")}`,
        customTechKeywords,
        includeDescriptionText
      })
    );
  }

  if (ats === "recruitee") {
    const res = await fetchWithTimeout(`https://${slug}.recruitee.com/api/offers`, {}, 12000);
    if (!res.ok) throw new Error(`Recruitee HTTP ${res.status}`);
    const data = await res.json();
    const jobs = Array.isArray(data?.offers) ? data.offers : [];
    return jobs.map((j) =>
      normalizeJob({
        companyDomain,
        ats,
        slug,
        jobId: j.id,
        title: j.title,
        department: j.department || null,
        location: j.location || (j.remote ? "Remote" : null),
        publishedAt: j.published_at || j.created_at || null,
        updatedAt: j.updated_at || null,
        timestampQuality: j.published_at || j.created_at ? "created_at" : "updated_at_fallback",
        applyUrl: j.careers_url,
        rawHtmlOrText: `${j.description || ""} ${j.requirements || ""}`,
        customTechKeywords,
        includeDescriptionText
      })
    );
  }

  throw new Error(`Unsupported ATS platform: ${ats}`);
}
