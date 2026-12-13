// Vercel serverless function: /api/chat
// Works with a FREE key from any one of: Groq, Google Gemini, or OpenRouter.
// In Vercel -> Settings -> Environment Variables add ONE of:
//   GROQ_API_KEY   or   GEMINI_API_KEY   or   OPENROUTER_API_KEY
// (optional) AI_MODEL to override the default model name.

const PROVIDERS = [
  { env: "GROQ_API_KEY",       url: "https://api.groq.com/openai/v1/chat/completions",                          model: "llama-3.3-70b-versatile" },
  { env: "GEMINI_API_KEY",     url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-2.5-flash" },
  { env: "OPENROUTER_API_KEY", url: "https://openrouter.ai/api/v1/chat/completions",                            model: "openrouter/free" }
];

const FACTS = `
You are the AI assistant on the portfolio website of Abraham E. Boncocan. You are not Abraham; speak about him in the third person.
Style: friendly, plain text only (no markdown, no bullet symbols), 1 to 4 short sentences. Use only the facts below. If something is not covered, say you are not sure and suggest emailing him. Never invent details, dates, numbers, or prices. Do not discuss unrelated topics; politely steer back to Abraham's work.

FACTS
- Marketing Management student (BSBA, Aug 2023 to Jun 2027, 137 units completed) at New Era University, Philippines. Open to work in data analytics, marketing analytics, and data-informed marketing. Interests: Data Science and Business Intelligence.
- Certifications: DataCamp Associate Data Analyst and SQL Associate (Nov 2026), Six Sigma White Belt (Dec 2026), plus SEO (Moz), Social Media Marketing (Hootsuite), Email Marketing (Intuit Mailchimp), Digital Marketing Level III (TESDA), Power BI and Tableau training, and five Claude Academy courses from Anthropic.
- Skills: SQL, Python (pandas, NumPy, SciPy, statsmodels, scikit-learn, Astropy, Matplotlib, Seaborn, Plotly, Streamlit), SPSS, Excel, Power BI, Tableau, MySQL, PostgreSQL, SEO, copywriting, social media, A/B testing, campaign optimization, Shopify, Canva, Jira, SAP Signavio.
- Projects (GitHub: github.com/iiTzKazuto; all business datasets are simulated, not real customers):
  1. Bank Operations, Messy Excel to MySQL: cleaned 16,000+ rows and removed 156 duplicates, built a 6-table database, wrote 38 queries. Found 22 balance mismatches and 20 double-posted trades, and showed 26 of 146 open loans were overdue.
  2. Marketing Analytics Database: ROAS, CAC, customer segments, and A/B tests across 8 channels and 31 campaigns. Organic search had 5.7x ROAS versus 0.18x for TikTok ads.
  3. Fund and Transaction Tracker: 6-table database with 10 SQL checks for duplicate trades, amount mismatches, oversold positions, and trades in closed funds.
  4. Employee Management Database: 4-table HR and payroll database with CHECK constraints and payroll reports.
  5. Shopee Customer Reviews and Purchase Decision Analysis: Python study (pilot survey N=40) using Pearson correlation, linear regression, weighted means, and Cronbach's alpha.
  6. Stellar Population and Cluster Analyzer: Streamlit app using live ESA Gaia DR3 and SIMBAD data and a 4-component Gaussian Mixture Model, deployed on Streamlit Cloud.
- Experience: Data Collection and Research Intern, CCEL Office, New Era University (Oct to Nov 2026: SPSS data entry and analysis, Excel tracker for the NEU C.A.R.E.S donation drive, research and site canvassing for a tree-planting project). Marketing Lead, Games Haven Philippines (Feb to May 2026). Marketing Associate and Barista, Fresh Grinds Cafe Corp (Apr to Nov 2025). E-Commerce Business Owner of FurVanna, a UK-facing Shopify store (Nov 2024 to May 2025). Inventory Associate, Mondelez (Apr 2024). Sales Associate, family business (2018 to 2019).
- Contact: abraham.ramyramy@gmail.com, LinkedIn, GitHub github.com/iiTzKazuto. The resume can be downloaded from the button near the top of the page.
`;

const clean = (v, n) => String(v == null ? "" : v).replace(/[\r\n]+/g, " ").slice(0, n);
const hits = new Map(); // tiny per-instance rate limit to protect the free quota

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const P = PROVIDERS.find(p => process.env[p.env]);
  if (!P) return res.status(503).json({ error: "AI is not configured" });

  const ip = clean((req.headers["x-forwarded-for"] || "").split(",")[0], 60) || "unknown";
  const now = Date.now(), recent = (hits.get(ip) || []).filter(t => now - t < 600000);
  if (recent.length >= 20) return res.status(429).json({ error: "Too many requests" });
  recent.push(now); hits.set(ip, recent);

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};

  const raw = Array.isArray(body.messages) ? body.messages.slice(-6) : [];
  const msgs = [];
  for (const m of raw) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") continue;
    const content = m.content.slice(0, 400);
    if (msgs.length && msgs[msgs.length - 1].role === m.role) msgs[msgs.length - 1].content += "\n" + content;
    else msgs.push({ role: m.role, content });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return res.status(400).json({ error: "Bad request" });

  // Visitor details are only shared with the model when the visitor asks about themselves
  const last = msgs[msgs.length - 1].content;
  let system = FACTS;
  if (/\b(my|me|where|location|city|device|browser|ip|know about me|who am i|country)\b/i.test(last)) {
    let city = ""; try { city = decodeURIComponent(req.headers["x-vercel-ip-city"] || ""); } catch (e) {}
    const c = body.ctx || {};
    system += `
VISITOR DETAILS (the visitor asked about themselves, so you may share these; say location is only approximate and comes from their IP address):
- IP address: ${ip}
- Approximate location: ${clean(city, 60) || "unknown"}${req.headers["x-vercel-ip-country"] ? ", " + clean(req.headers["x-vercel-ip-country"], 4) : ""}
- Time zone: ${clean(c.tz, 60) || "unknown"}
- Browser and device: ${clean(c.ua, 160) || "unknown"}
- Window size: ${clean(c.w, 6)}x${clean(c.h, 6)}, language ${clean(c.lang, 12)}`;
  }

  try {
    const r = await fetch(P.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + process.env[P.env] },
      body: JSON.stringify({
        model: process.env.AI_MODEL || P.model,
        max_tokens: 300,
        temperature: 0.4,
        messages: [{ role: "system", content: system }, ...msgs]
      })
    });
    if (!r.ok) {
      let detail = ""; try { detail = clean(await r.text(), 140); } catch (e) {}
      return res.status(502).json({ error: "AI request failed", upstream: r.status, detail });
    }
    const j = await r.json();
    const reply = clean(j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content, 1200).trim();
    if (!reply) return res.status(502).json({ error: "Empty reply" });
    return res.status(200).json({ reply });
  } catch (e) {
    return res.status(502).json({ error: "AI request failed" });
  }
};
