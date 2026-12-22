const FILE_PATH = "data/scholarships.json";

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store"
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
    return { sha: null, data: { approved: [], pending: [], subscribers: [] } };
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
      subscribers: Array.isArray(parsed.subscribers) ? parsed.subscribers : []
    }
  };
}

async function writeDB(data, sha, commitMessage) {
  const { token, owner, repo, branch } = getGitHubConfig();
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${FILE_PATH}`;
  const contentBase64 = Buffer.from(JSON.stringify(data, null, 2), "utf8").toString("base64");

  const payload = { message: commitMessage, content: contentBase64, branch };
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

function verifyAdmin(password) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) throw new Error("ADMIN_PASSWORD not set in Netlify environment variables.");
  return String(password || "") === String(expected);
}

// ==================== MULTI-MODEL AI ROADMAP ENGINE ====================

function extractJSON(raw) {
  if (!raw || typeof raw !== "string") throw new Error("Empty AI response");
  const cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI response did not contain valid JSON");
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(parsed.milestones) || parsed.milestones.length === 0) {
    throw new Error("AI JSON missing milestones array");
  }
  return parsed;
}

async function fetchWithTimeout(url, options, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function buildAIPrompt(profile, targets) {
  const today = new Date().toISOString().split("T")[0];
  return `You are an elite international scholarship mentor helping a student win fully funded foreign scholarships.
Generate a deeply personalized, practical, date-specific scholarship roadmap. DO NOT give generic filler advice — tailor every milestone, document, exam, and SOP strategy specifically to this student's academic stage, field, score, language status, and target scholarships/countries.

Today's Date: ${today}

Student Profile:
${JSON.stringify(profile, null, 2)}

Selected Scholarships from Directory (use their exact openDate, deadline, and documents if provided):
${JSON.stringify(targets, null, 2)}

Rules:
1. If directory scholarships are empty, use the student's "customTargets" or "targetCountries" + "targetDegree" to plan for the real top matching foreign scholarships (e.g., MEXT, GKS, Stipendium Hungaricum, DAAD, Italy DSU, CSC, Erasmus, etc.) with realistic upcoming YYYY-MM-DD dates after ${today}.
2. Create 6 to 10 chronological milestones sorted by date (YYYY-MM-DD), covering: Profile/Exam prep, School/College documents (Bonafide, MOI, Transcripts, Apostille/Notarization), SOP & LOR drafting, Application Opening Day action, Pre-submission audit, Final Deadline, and Interview/Written test prep.
3. Make "strategyTips" hyper-specific (4-5 killer insider tips tailored to their score, field, and target countries).
4. Make "documentsChecklist" comprehensive (8-12 exact documents needed across their target scholarships).
5. Return ONLY raw valid JSON (no markdown, no explanation outside JSON) matching this exact schema:
{
  "summary": "3-sentence personalized executive strategy for this student",
  "strategyTips": ["specific tip 1", "specific tip 2", "specific tip 3", "specific tip 4"],
  "documentsChecklist": ["doc 1", "doc 2", "doc 3"],
  "milestones": [
    {
      "scholarship": "Exact Scholarship Name",
      "country": "Country",
      "phase": "Short Phase Label",
      "date": "YYYY-MM-DD",
      "title": "Actionable Milestone Title",
      "details": "Detailed 2-3 sentence instructions on exactly what to prepare, which document to get signed/attested, and pitfalls to avoid."
    }
  ]
}`;
}

async function callGeminiModel(model, apiKey, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.55,
        responseMimeType: "application/json"
      }
    })
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 140)}`);
  }

  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const parsed = extractJSON(text);
  parsed.engine = `Gemini AI (${model})`;
  return parsed;
}

async function callGroqModel(model, apiKey, prompt) {
  const res = await fetchWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.5,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "You are an expert foreign scholarship advisor. Always respond with strict valid JSON only." },
        { role: "user", content: prompt }
      ]
    })
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 140)}`);
  }

  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content || "";
  const parsed = extractJSON(text);
  parsed.engine = `Groq AI (${model})`;
  return parsed;
}

async function callOpenRouterModel(model, apiKey, prompt) {
  const res = await fetchWithTimeout("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://globalscholar.ai",
      "X-Title": "GlobalScholar AI"
    },
    body: JSON.stringify({
      model,
      temperature: 0.5,
      messages: [
        { role: "system", content: "Respond with strict valid JSON only. No markdown." },
        { role: "user", content: prompt }
      ]
    })
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`HTTP ${res.status}: ${errBody.slice(0, 140)}`);
  }

  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content || "";
  const parsed = extractJSON(text);
  parsed.engine = `OpenRouter AI (${model})`;
  return parsed;
}

async function generateAIRoadmap(profile, targets) {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const openRouterKey = process.env.OPENROUTER_API_KEY;

  if (!geminiKey && !groqKey && !openRouterKey) {
    throw new Error(
      "Koi bhi AI API Key set nahi hai! Netlify Environment Variables mein GEMINI_API_KEY ya GROQ_API_KEY add karke redeploy karo."
    );
  }

  const prompt = buildAIPrompt(profile, targets);
  const attempts = [];

  // 1. Try Gemini Models (Priority 1)
  if (geminiKey) {
    const geminiModels = [
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash",
      "gemini-1.5-flash"
    ];
    for (const model of geminiModels) {
      try {
        return await callGeminiModel(model, geminiKey, prompt);
      } catch (err) {
        attempts.push(`Gemini[${model}]: ${err.message}`);
      }
    }
  }

  // 2. Try Groq Models (Ultra-Fast Backup)
  if (groqKey) {
    const groqModels = [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant"
    ];
    for (const model of groqModels) {
      try {
        return await callGroqModel(model, groqKey, prompt);
      } catch (err) {
        attempts.push(`Groq[${model}]: ${err.message}`);
      }
    }
  }

  // 3. Try OpenRouter Free Models (Extra Backup)
  if (openRouterKey) {
    const orModels = [
      "google/gemini-2.0-flash-exp:free",
      "meta-llama/llama-3.3-70b-instruct:free"
    ];
    for (const model of orModels) {
      try {
        return await callOpenRouterModel(model, openRouterKey, prompt);
      } catch (err) {
        attempts.push(`OpenRouter[${model}]: ${err.message}`);
      }
    }
  }

  throw new Error(`Saare AI models fail ho gaye. Details: ${attempts.join(" | ")}`);
}

// ==================== MAIN NETLIFY HANDLER ====================

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  try {
    if (event.httpMethod === "GET") {
      const { data } = await readDB();
      return respond(200, { ok: true, approved: data.approved });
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
      await writeDB(data, sha, `Appeal submitted: ${item.title}`);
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

    if (action === "generate_roadmap") {
      const roadmap = await generateAIRoadmap(body.profile || {}, body.scholarships || []);
      return respond(200, { ok: true, roadmap });
    }

    if (action && action.startsWith("admin_")) {
      if (!verifyAdmin(body.password)) {
        return respond(401, { ok: false, error: "Wrong Admin Password!" });
      }

      const { data, sha } = await readDB();

      if (action === "admin_login") {
        return respond(200, {
          ok: true,
          approved: data.approved,
          pending: data.pending,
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
        await writeDB(data, sha, `Admin rejected appeal ${body.id}`);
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
    }

    return respond(400, { ok: false, error: "Unknown action" });
  } catch (err) {
    return respond(500, { ok: false, error: err.message || "Server error" });
  }
};
