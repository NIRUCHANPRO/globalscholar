const FILE_PATH = "data/scholarships.json";

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store"
};

const DEFAULT_ADS = {
  enabled: true,
  bannerTop: "",
  bannerTopSize: "728x90",
  nativeMid: "",
  bannerBottom: "",
  bannerBottomSize: "300x250",
  socialBar: "",
  smartlinkUrl: "",
  smartlinkTitle: "Explore Free Study Abroad Prep & Exam Resources"
};

function respond(statusCode, body) {
  return { statusCode, headers, body: JSON.stringify(body) };
}

function getGitHubConfig() {
  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || "main";
  if (!token || !owner || !repo) {
    throw new Error("GitHub environment variables missing (GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO).");
  }
  return { token, owner, repo, branch };
}

async function readDB() {
  const { token, owner, repo, branch } = getGitHubConfig();
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${FILE_PATH}?ref=${branch}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "GlobalScholar-AI"
    }
  });

  if (res.status === 404) {
    return { sha: null, data: { approved: [], pending: [], subscribers: [], ads: { ...DEFAULT_ADS } } };
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub read error (${res.status}): ${errText}`);
  }

  const file = await res.json();
  const decoded = Buffer.from(file.content, "base64").toString("utf8");
  const parsed = JSON.parse(decoded || "{}");

  return {
    sha: file.sha,
    data: {
      approved: Array.isArray(parsed.approved) ? parsed.approved : [],
      pending: Array.isArray(parsed.pending) ? parsed.pending : [],
      subscribers: Array.isArray(parsed.subscribers) ? parsed.subscribers : [],
      ads: { ...DEFAULT_ADS, ...(parsed.ads || {}) }
    }
  };
}

async function writeDB(data, sha, commitMessage) {
  const { token, owner, repo, branch } = getGitHubConfig();
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${FILE_PATH}`;
  const contentBase64 = Buffer.from(JSON.stringify(data, null, 2), "utf8").toString("utf8");
  const encoded = Buffer.from(contentBase64, "utf8").toString("base64");

  const payload = { message: commitMessage, content: encoded, branch };
  if (sha) payload.sha = sha;

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "GlobalScholar-AI",
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`GitHub write error (${res.status}): ${errText}`);
  }
  return await res.json();
}

function sanitizeScholarship(input, isApproved = false) {
  const clean = (v, max = 300) => String(v || "").trim().slice(0, max);
  const docs = Array.isArray(input.documents)
    ? input.documents.map((d) => clean(d, 100)).filter(Boolean)
    : clean(input.documents, 600)
        .split(",")
        .map((d) => d.trim())
        .filter(Boolean);

  return {
    id: input.id || `sch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: clean(input.title, 140),
    country: clean(input.country, 60),
    degree: clean(input.degree, 60) || "Bachelor's",
    field: clean(input.field, 80) || "All Fields",
    funding: clean(input.funding, 50) || "Fully Funded",
    type: clean(input.type, 50) || "Government",
    openDate: clean(input.openDate, 20),
    deadline: clean(input.deadline, 20),
    officialUrl: clean(input.officialUrl, 300),
    imageUrl: clean(input.imageUrl, 400),
    stipend: clean(input.stipend, 140),
    eligibility: clean(input.eligibility, 600),
    description: clean(input.description, 1000),
    documents: docs.length
      ? docs
      : ["Valid Passport", "Academic Transcripts", "Statement of Purpose (SOP)", "2 Letters of Recommendation (LOR)", "Language Proficiency Proof"],
    submittedBy: clean(input.submittedBy, 80) || "Community",
    verified: isApproved,
    createdAt: input.createdAt || new Date().toISOString()
  };
}

function sanitizeAds(input = {}) {
  const cap = (v, max = 5000) => String(v || "").trim().slice(0, max);
  return {
    enabled: Boolean(input.enabled),
    bannerTop: cap(input.bannerTop),
    bannerTopSize: cap(input.bannerTopSize, 20) || "728x90",
    nativeMid: cap(input.nativeMid),
    bannerBottom: cap(input.bannerBottom),
    bannerBottomSize: cap(input.bannerBottomSize, 20) || "300x250",
    socialBar: cap(input.socialBar),
    smartlinkUrl: cap(input.smartlinkUrl, 500),
    smartlinkTitle: cap(input.smartlinkTitle, 140) || DEFAULT_ADS.smartlinkTitle
  };
}

function verifyAdmin(password) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) throw new Error("ADMIN_PASSWORD is not configured in Netlify environment variables.");
  return String(password || "") === String(expected);
}

// ==================== PER-MODEL AI DISCOVERY & EXECUTION ====================

function extractJSON(raw, requiredKey) {
  if (!raw || typeof raw !== "string") throw new Error("Empty AI response");
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Invalid JSON in AI response");
  }

  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (requiredKey && !parsed[requiredKey]) {
    throw new Error(`AI response missing required field: ${requiredKey}`);
  }
  return parsed;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`Timed out after ${(timeoutMs / 1000).toFixed(1)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function buildRoadmapPrompt(profile, targets) {
  const today = new Date().toISOString().split("T")[0];
  return `You are an expert foreign scholarship advisor. Build a personalized, practical, date-wise scholarship roadmap for this student.
Today: ${today}
Student: ${JSON.stringify(profile)}
Directory Scholarships: ${JSON.stringify(targets)}

Instructions:
- If Directory Scholarships is empty, use customTargets or targetCountries + targetDegree to target real top foreign scholarships (e.g. MEXT, GKS, Stipendium Hungaricum, DAAD, Italy DSU, CSC, etc.) with realistic upcoming YYYY-MM-DD dates after ${today}.
- Provide 6 to 8 chronological milestones sorted by date (YYYY-MM-DD) covering exams, Bonafide/MOI/Transcripts/Apostille, SOP & LORs, Application Open Date, Final Submission, and Interview prep.
- Provide 4 specific insider strategyTips and 8-10 required documentsChecklist items.
- Output ONLY strict raw JSON (no markdown, no extra text):
{
  "summary": "2-3 sentence personalized strategy summary",
  "strategyTips": ["tip 1", "tip 2", "tip 3", "tip 4"],
  "documentsChecklist": ["doc 1", "doc 2"],
  "milestones": [
    {
      "scholarship": "Scholarship Name",
      "country": "Country",
      "phase": "Phase Label",
      "date": "YYYY-MM-DD",
      "title": "Action Title",
      "details": "2 concise sentences on exact documents/actions to complete."
    }
  ]
}`;
}

function buildSopPrompt(sopData) {
  return `You are an elite international scholarship admissions committee reviewer.
Evaluate this student's Statement of Purpose / Study Plan for the target scholarship and return strict JSON ONLY.

Target Scholarship / Country: ${sopData.target || "International Fully Funded Scholarship"}
Target Degree & Field: ${sopData.degreeField || "Undergraduate / Graduate"}
Draft Text:
"""
${String(sopData.draft || "").slice(0, 4500)}
"""

Return ONLY raw valid JSON (no markdown, no text outside JSON):
{
  "score": 82,
  "verdict": "Short 1-sentence overall verdict",
  "strengths": ["specific strength 1", "specific strength 2", "specific strength 3"],
  "improvements": ["specific weakness & exact fix 1", "specific weakness & exact fix 2", "specific weakness & exact fix 3", "specific weakness & exact fix 4"],
  "rewrittenOpening": "A stronger, compelling 3-4 sentence opening hook tailored to this student's draft and target scholarship."
}`;
}

function scoreGeminiModel(id) {
  const lower = id.toLowerCase();
  if (/embed|imagen|veo|tts|audio|image|robotics|computer-use|deep-research|lyria|aqa|vision|dialog|transcribe|live|native/i.test(lower)) {
    return -1;
  }
  if (!/^(gemini|gemma)/.test(lower)) return -1;

  if (lower.startsWith("gemma")) {
    const gm = lower.match(/gemma-(\d+)/);
    return 50 + (gm ? parseInt(gm[1], 10) * 5 : 0);
  }

  const vm = lower.match(/gemini-(\d+(?:\.\d+)?)/);
  let score = vm ? parseFloat(vm[1]) * 100 : 280;

  if (lower === "gemini-flash-latest") score = 460;
  if (lower === "gemini-flash-lite-latest") score = 450;

  if (lower.includes("flash-lite") || lower.includes("lite")) score += 55;
  else if (lower.includes("flash")) score += 60;
  else if (lower.includes("pro")) score += 15;

  if (lower.includes("thinking") || lower.includes("exp")) score -= 25;
  return score;
}

async function discoverAllCandidates() {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  const openRouterKey = (process.env.OPENROUTER_API_KEY || "").trim();

  if (!geminiKey && !groqKey && !openRouterKey) {
    throw new Error("No AI API key configured. Please add GEMINI_API_KEY or GROQ_API_KEY in Netlify Environment Variables.");
  }

  const notes = [];
  const tasks = [];

  if (geminiKey) {
    tasks.push(
      (async () => {
        try {
          const res = await fetchWithTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models?key=${geminiKey}&pageSize=100`,
            { method: "GET" },
            3500
          );
          if (!res.ok) {
            const txt = await res.text();
            notes.push(`Gemini ListModels HTTP ${res.status}: ${txt.slice(0, 120)}`);
            return [
              { provider: "gemini", model: "gemini-flash-latest" },
              { provider: "gemini", model: "gemini-flash-lite-latest" }
            ];
          }
          const data = await res.json();
          const list = (data.models || [])
            .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
            .map((m) => m.name.replace(/^models\//, ""))
            .map((id) => ({ id, score: scoreGeminiModel(id) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score)
            .map((x) => x.id);

          const unique = [...new Set(list)].slice(0, 7);
          if (!unique.length) notes.push("Gemini API key is active, but no compatible text generation models were returned.");
          return unique.map((model) => ({ provider: "gemini", model }));
        } catch (err) {
          notes.push(`Gemini discovery error: ${err.message}`);
          return [{ provider: "gemini", model: "gemini-flash-latest" }];
        }
      })()
    );
  }

  if (groqKey) {
    tasks.push(
      (async () => {
        const fallback = ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"];
        try {
          const res = await fetchWithTimeout(
            "https://api.groq.com/openai/v1/models",
            { headers: { Authorization: `Bearer ${groqKey}` } },
            3000
          );
          if (!res.ok) {
            const txt = await res.text();
            notes.push(`Groq ListModels HTTP ${res.status}: ${txt.slice(0, 100)}`);
            return fallback.map((model) => ({ provider: "groq", model }));
          }
          const data = await res.json();
          const ids = (data.data || [])
            .map((m) => m.id)
            .filter((id) => !/whisper|guard|tts|playai|orpheus|compound|vision/i.test(id));
          const ordered = [
            ...fallback.filter((d) => ids.includes(d)),
            ...ids.filter((id) => /llama|qwen|gpt-oss|deepseek|mixtral|gemma/i.test(id) && !fallback.includes(id))
          ];
          const finalIds = ordered.length ? ordered.slice(0, 5) : fallback;
          return finalIds.map((model) => ({ provider: "groq", model }));
        } catch (err) {
          notes.push(`Groq discovery error: ${err.message}`);
          return fallback.map((model) => ({ provider: "groq", model }));
        }
      })()
    );
  }

  if (openRouterKey) {
    tasks.push(
      Promise.resolve([
        { provider: "openrouter", model: "openrouter/free" },
        { provider: "openrouter", model: "meta-llama/llama-3.3-70b-instruct:free" }
      ])
    );
  }

  const results = await Promise.all(tasks);
  return { candidates: results.flat(), notes };
}

async function runPromptOnModel(provider, model, prompt, requiredKey) {
  if (provider === "gemini") {
    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) throw new Error("GEMINI_API_KEY missing");
    const cleanId = model.replace(/^models\//, "");
    const isGemma = cleanId.toLowerCase().startsWith("gemma");

    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${cleanId}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: isGemma
            ? { temperature: 0.5, maxOutputTokens: 2200 }
            : { temperature: 0.5, maxOutputTokens: 2200, responseMimeType: "application/json" }
        })
      },
      8200
    );

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 150)}`);
    }
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = extractJSON(text, requiredKey);
    parsed.engine = `Gemini AI (${cleanId})`;
    return parsed;
  }

  if (provider === "groq") {
    const apiKey = (process.env.GROQ_API_KEY || "").trim();
    if (!apiKey) throw new Error("GROQ_API_KEY missing");

    const payload = {
      model,
      temperature: 0.45,
      max_tokens: 2200,
      messages: [
        { role: "system", content: "You are a foreign scholarship advisor. Output ONLY raw valid JSON without markdown." },
        { role: "user", content: prompt }
      ]
    };
    if (/llama/i.test(model)) {
      payload.response_format = { type: "json_object" };
    }

    const res = await fetchWithTimeout(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(payload)
      },
      8200
    );

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 150)}`);
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || "";
    const parsed = extractJSON(text, requiredKey);
    parsed.engine = `Groq AI (${model})`;
    return parsed;
  }

  if (provider === "openrouter") {
    const apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
    if (!apiKey) throw new Error("OPENROUTER_API_KEY missing");

    const res = await fetchWithTimeout(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "https://globalscholar.ai",
          "X-Title": "GlobalScholar AI"
        },
        body: JSON.stringify({
          model,
          temperature: 0.45,
          messages: [
            { role: "system", content: "Output ONLY strict valid JSON. No markdown." },
            { role: "user", content: prompt }
          ]
        })
      },
      8200
    );

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 150)}`);
    }
    const json = await res.json();
    const text = json?.choices?.[0]?.message?.content || "";
    const parsed = extractJSON(text, requiredKey);
    parsed.engine = `OpenRouter AI (${model})`;
    return parsed;
  }

  throw new Error(`Unsupported provider: ${provider}`);
}

// ==================== MAIN NETLIFY HANDLER ====================

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  try {
    if (event.httpMethod === "GET") {
      const { data } = await readDB();
      return respond(200, { ok: true, approved: data.approved, ads: data.ads });
    }

    if (event.httpMethod !== "POST") {
      return respond(405, { ok: false, error: "Method not allowed" });
    }

    const body = JSON.parse(event.body || "{}");
    const { action } = body;

    if (action === "submit") {
      const item = sanitizeScholarship(body.scholarship || {}, false);
      if (!item.title || !item.country || !item.officialUrl) {
        return respond(400, { ok: false, error: "Scholarship title, country, and official link are required." });
      }
      const { data, sha } = await readDB();
      data.pending.unshift(item);
      await writeDB(data, sha, `Submission received: ${item.title}`);
      return respond(200, { ok: true, message: "Submitted for admin review!", id: item.id });
    }

    if (action === "subscribe") {
      const email = String(body.email || "").trim().toLowerCase();
      if (!email || !email.includes("@")) {
        return respond(400, { ok: false, error: "Please enter a valid email address." });
      }
      const { data, sha } = await readDB();
      if (!data.subscribers.includes(email)) {
        data.subscribers.push(email);
        await writeDB(data, sha, `New subscriber added`);
      }
      return respond(200, { ok: true, message: "Subscribed successfully!" });
    }

    if (action === "ai_models") {
      const { candidates, notes } = await discoverAllCandidates();
      return respond(200, { ok: true, candidates, notes });
    }

    if (action === "generate_roadmap_model") {
      const prompt = buildRoadmapPrompt(body.profile || {}, body.scholarships || []);
      const roadmap = await runPromptOnModel(body.provider, body.model, prompt, "milestones");
      return respond(200, { ok: true, roadmap });
    }

    if (action === "review_sop_model") {
      if (!body.sop?.draft || String(body.sop.draft).trim().length < 50) {
        return respond(400, { ok: false, error: "Please paste at least 50 characters of your SOP draft." });
      }
      const prompt = buildSopPrompt(body.sop);
      const review = await runPromptOnModel(body.provider, body.model, prompt, "score");
      return respond(200, { ok: true, review });
    }

    if (action && action.startsWith("admin_")) {
      if (!verifyAdmin(body.password)) {
        return respond(401, { ok: false, error: "Incorrect Admin Password." });
      }

      const { data, sha } = await readDB();

      if (action === "admin_login") {
        return respond(200, {
          ok: true,
          approved: data.approved,
          pending: data.pending,
          ads: data.ads,
          subscribersCount: data.subscribers.length
        });
      }

      if (action === "admin_approve") {
        const idx = data.pending.findIndex((s) => s.id === body.id);
        if (idx === -1) return respond(404, { ok: false, error: "Pending scholarship not found." });
        const [approvedItem] = data.pending.splice(idx, 1);
        approvedItem.verified = true;
        approvedItem.approvedAt = new Date().toISOString();
        data.approved.unshift(approvedItem);
        await writeDB(data, sha, `Admin approved: ${approvedItem.title}`);
        return respond(200, { ok: true, approved: data.approved, pending: data.pending });
      }

      if (action === "admin_reject") {
        data.pending = data.pending.filter((s) => s.id !== body.id);
        await writeDB(data, sha, `Admin rejected submission ${body.id}`);
        return respond(200, { ok: true, approved: data.approved, pending: data.pending });
      }

      if (action === "admin_save") {
        const item = sanitizeScholarship(body.scholarship || {}, true);
        if (!item.title || !item.country) {
          return respond(400, { ok: false, error: "Title and Country are required." });
        }
        const existingIdx = data.approved.findIndex((s) => s.id === item.id);
        if (existingIdx !== -1) {
          data.approved[existingIdx] = item;
        } else {
          data.approved.unshift(item);
        }
        await writeDB(data, sha, `Admin saved: ${item.title}`);
        return respond(200, { ok: true, approved: data.approved, pending: data.pending });
      }

      if (action === "admin_delete") {
        data.approved = data.approved.filter((s) => s.id !== body.id);
        await writeDB(data, sha, `Admin deleted scholarship ${body.id}`);
        return respond(200, { ok: true, approved: data.approved, pending: data.pending });
      }

      if (action === "admin_save_ads") {
        data.ads = sanitizeAds(body.ads || {});
        await writeDB(data, sha, "Admin updated Adsterra ad slots");
        return respond(200, { ok: true, ads: data.ads });
      }
    }

    return respond(400, { ok: false, error: "Unknown action" });
  } catch (err) {
    return respond(500, { ok: false, error: err.message || "Server error" });
  }
};
