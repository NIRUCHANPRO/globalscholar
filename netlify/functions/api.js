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
    return {
      sha: null,
      data: { approved: [], pending: [], subscribers: [] }
    };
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

  const payload = {
    message: commitMessage,
    content: contentBase64,
    branch
  };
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
      : ["Valid Passport", "Academic Transcripts", "Statement of Purpose (SOP)", "2 Letters of Recommendation (LOR)", "English/Language Proficiency Proof"],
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

function addDays(dateStr, offsetDays) {
  const base = dateStr ? new Date(dateStr) : new Date();
  if (isNaN(base.getTime())) return null;
  const d = new Date(base.getTime() + offsetDays * 86400000);
  return d.toISOString().split("T")[0];
}

function buildSmartFallbackRoadmap(profile, targets) {
  const today = new Date().toISOString().split("T")[0];
  const targetList = targets.length
    ? targets
    : [
        {
          title: profile.customTargets || `${profile.targetCountries || "Global"} ${profile.targetDegree || "Undergraduate"} Scholarship`,
          country: profile.targetCountries || "International",
          openDate: addDays(today, 45),
          deadline: addDays(today, 105),
          documents: [
            "Valid Passport (min 1 year validity)",
            "Class 10th/12th or Latest Transcripts & Marksheets",
            "Medium of Instruction (MOI) / Bonafide Certificate",
            "Statement of Purpose (SOP) / Study Plan",
            "2 Letters of Recommendation (LOR) from Teachers/Professors",
            "IELTS / TOEFL / Target Language Certificate",
            "Medical Fitness Certificate"
          ]
        }
      ];

  const allDocsSet = new Set([
    "Valid Passport (check expiry)",
    "Academic Transcripts & Marksheets (attested copies)",
    "Bonafide & English Medium of Instruction Certificate",
    "Updated CV / Academic Resume",
    "Statement of Purpose (SOP) / Research Plan",
    "2-3 Letters of Recommendation (LOR)"
  ]);

  const milestones = [];

  targetList.forEach((sch) => {
    (sch.documents || []).forEach((d) => allDocsSet.add(d));
    const open = sch.openDate || addDays(sch.deadline || today, -60);
    const deadline = sch.deadline || addDays(open, 60);

    const prepStart = addDays(open, -45);
    const docsReady = addDays(open, -15);
    const finalReview = addDays(deadline, -10);

    milestones.push({
      scholarship: sch.title,
      country: sch.country || "Global",
      phase: "Phase 1: Profile & Exam Prep",
      date: prepStart,
      title: `Start preparation for ${sch.title}`,
      details: `Shortlist universities/courses for ${profile.field || "your field"}, request Bonafide/Transcripts from school/college, and start IELTS/TOEFL or language prep.`
    });

    milestones.push({
      scholarship: sch.title,
      country: sch.country || "Global",
      phase: "Phase 2: Documents & SOP Lock",
      date: docsReady,
      title: `Finalize SOP, LORs & Attested Docs (${sch.title})`,
      details: `Get 2 signed LORs from teachers, draft customized SOP highlighting your ${profile.score || "academic"} record and projects, and scan all PDFs cleanly.`
    });

    milestones.push({
      scholarship: sch.title,
      country: sch.country || "Global",
      phase: "Phase 3: Application Window Opens",
      date: open,
      title: `Application Opens — ${sch.title}`,
      details: `Portal opens! Create your official applicant account, double-check eligibility rules, and start filling the form early to avoid last-week server crashes.`
    });

    milestones.push({
      scholarship: sch.title,
      country: sch.country || "Global",
      phase: "Phase 4: Pre-Submission Audit",
      date: finalReview,
      title: `Final Check & Submit (${sch.title})`,
      details: `Verify every spelling against passport, upload notarized/translated files if required, and submit at least 7-10 days before the deadline.`
    });

    milestones.push({
      scholarship: sch.title,
      country: sch.country || "Global",
      phase: "Final Deadline",
      date: deadline,
      title: `LAST DATE — ${sch.title}`,
      details: `Official closing deadline for ${sch.title}. Confirm submission receipt email and prepare for interviews/written exams.`
    });
  });

  milestones.sort((a, b) => String(a.date).localeCompare(String(b.date)));

  return {
    engine: "Smart Scholarship Planner",
    summary: `Personalized roadmap for ${profile.name || "Student"} (${profile.currentLevel || "Student"} targeting ${profile.targetDegree || "Abroad Degree"} in ${profile.field || "Preferred Field"}). Covering ${targetList.length} scholarship target(s) with exact date triggers.`,
    strategyTips: [
      `Highlight practical projects, olympiads, or leadership alongside your ${profile.score || "academic score"} in your SOP.`,
      `Keep both digital PDFs (under 2MB) and physical attested copies ready 30 days before the first opening date.`,
      `If applying to multiple countries, tailor a separate Study Plan for each country's education system.`
    ],
    documentsChecklist: Array.from(allDocsSet),
    milestones
  };
}

async function generateAIRoadmap(profile, targets) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return buildSmartFallbackRoadmap(profile, targets);
  }

  const prompt = `You are an expert foreign scholarship advisor for students.
Create a detailed, realistic, date-based scholarship application roadmap in JSON format ONLY (no markdown, no code fences).

Student Profile:
${JSON.stringify(profile)}

Target Scholarships:
${JSON.stringify(targets)}

Today's Date: ${new Date().toISOString().split("T")[0]}

Return STRICT JSON matching this schema:
{
  "engine": "Gemini AI Advisor",
  "summary": "2-3 sentence personalized strategy summary",
  "strategyTips": ["tip 1", "tip 2", "tip 3", "tip 4"],
  "documentsChecklist": ["doc 1", "doc 2", "..."],
  "milestones": [
    {
      "scholarship": "Scholarship Name",
      "country": "Country",
      "phase": "Phase Name",
      "date": "YYYY-MM-DD",
      "title": "Short Action Title",
      "details": "Concrete step explaining what documents/actions to finish by this date"
    }
  ]
}
Include exact dates before openDate, on openDate, 10 days before deadline, and on deadline for each scholarship.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: "application/json"
          }
        })
      }
    );

    if (!res.ok) throw new Error("Gemini API non-OK response");
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(text);
    if (!parsed.milestones || !Array.isArray(parsed.milestones)) {
      throw new Error("Invalid AI schema");
    }
    return parsed;
  } catch (err) {
    return buildSmartFallbackRoadmap(profile, targets);
  }
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  try {
    // Public GET: Fetch approved scholarships
    if (event.httpMethod === "GET") {
      const { data } = await readDB();
      return respond(200, { ok: true, approved: data.approved });
    }

    if (event.httpMethod !== "POST") {
      return respond(405, { ok: false, error: "Method not allowed" });
    }

    const body = JSON.parse(event.body || "{}");
    const { action } = body;

    // 1. Public Scholarship Appeal Submission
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

    // 2. Newsletter Subscribe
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

    // 3. AI Roadmap Generator
    if (action === "generate_roadmap") {
      const roadmap = await generateAIRoadmap(body.profile || {}, body.scholarships || []);
      return respond(200, { ok: true, roadmap });
    }

    // 4. Admin Actions (Password Protected)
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
