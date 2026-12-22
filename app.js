const API_URL = "/.netlify/functions/api";

const state = {
  scholarships: [],
  filtered: [],
  carouselIdx: 0,
  savedIds: JSON.parse(localStorage.getItem("gs_saved") || "[]"),
  reminders: JSON.parse(localStorage.getItem("gs_reminders") || "[]"),
  checkedDocs: JSON.parse(localStorage.getItem("gs_checked_docs") || "{}"),
  adminPassword: "",
  adminPending: [],
  adminApproved: [],
  lastRoadmap: null
};

// ==================== HELPERS ====================
function $(id) { return document.getElementById(id); }

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const box = $("toastContainer");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + "T23:59:59");
  if (isNaN(target.getTime())) return null;
  const diff = Math.ceil((target.getTime() - Date.now()) / 86400000);
  return diff;
}

function formatDate(dateStr) {
  if (!dateStr) return "TBA";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function openModal(id) { $(id).classList.add("open"); }
function closeModal(id) { $(id).classList.remove("open"); }

window.openSubmitModal = () => openModal("submitModal");
window.openAdminModal = () => openModal("adminModal");
window.openSavedModal = () => {
  renderSavedModal();
  openModal("savedModal");
};
window.closeModal = closeModal;

// ==================== API FETCHING ====================
async function fetchScholarships() {
  try {
    const res = await fetch(`${API_URL}?action=list`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Failed to load");
    state.scholarships = data.approved || [];
  } catch (err) {
    console.error(err);
    state.scholarships = [];
    showToast("⚠️ Backend connect nahi hua. Netlify Env Variables check karo.");
  }

  populateCountryFilter();
  applyFilters();
  renderRoadmapCheckboxes();
  renderReminders();
  updateStats();
}

function populateCountryFilter() {
  const select = $("filterCountry");
  const current = select.value;
  const countries = [...new Set(state.scholarships.map((s) => s.country).filter(Boolean))].sort();
  select.innerHTML = `<option value="all">All Countries</option>` +
    countries.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  if (countries.includes(current)) select.value = current;
}

function updateStats() {
  $("savedCountBadge").textContent = state.savedIds.length;
  $("statTotal").textContent = state.scholarships.length;
  $("statCountries").textContent = new Set(state.scholarships.map((s) => s.country)).size;
  $("statReminders").textContent = state.reminders.length;
}

// ==================== FILTER & SORT ====================
function applyFilters() {
  const q = $("globalSearchInput").value.trim().toLowerCase();
  const country = $("filterCountry").value;
  const degree = $("filterDegree").value;
  const field = $("filterField").value;
  const funding = $("filterFunding").value;
  const deadlineMode = $("filterDeadline").value;
  const type = $("filterType").value;
  const sortMode = $("sortSelect").value;

  let list = state.scholarships.filter((s) => {
    if (q) {
      const hay = `${s.title} ${s.country} ${s.degree} ${s.field} ${s.funding} ${s.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (country !== "all" && s.country !== country) return false;
    if (degree !== "all" && s.degree !== degree) return false;
    if (field !== "all" && s.field !== field && s.field !== "All Fields") return false;
    if (funding !== "all" && s.funding !== funding) return false;
    if (type !== "all" && s.type !== type) return false;

    const left = daysUntil(s.deadline);
    if (deadlineMode === "open" && left !== null && left < 0) return false;
    if (deadlineMode === "30" && (left === null || left < 0 || left > 30)) return false;
    if (deadlineMode === "90" && (left === null || left < 0 || left > 90)) return false;
    return true;
  });

  if (sortMode === "deadline") {
    list.sort((a, b) => (a.deadline || "9999-12-31").localeCompare(b.deadline || "9999-12-31"));
  } else if (sortMode === "az") {
    list.sort((a, b) => a.title.localeCompare(b.title));
  } else {
    list.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  }

  state.filtered = list;
  state.carouselIdx = 0;
  renderCarousel();
  renderGrid();
}

// ==================== CAROUSEL ====================
function renderCarousel() {
  const box = $("carouselContent");
  const dots = $("carouselDots");
  const items = state.scholarships.slice(0, 6);

  if (!items.length) {
    box.innerHTML = `
      <div style="text-align:center; padding: 18px 8px;">
        <div style="font-size:2.4rem; margin-bottom:8px;">🌍</div>
        <h3 style="margin-bottom:6px;">No Scholarships Published Yet</h3>
        <p class="muted small-text" style="margin-bottom:14px;">
          Directory abhi bilkul fresh hai! Koi bhi scholarship appeal submit karo ya Admin Panel se add karo.
        </p>
        <div class="featured-actions" style="justify-content:center;">
          <button class="btn btn-gold" onclick="openSubmitModal()">📣 Submit First Scholarship</button>
          <button class="btn btn-admin" onclick="openAdminModal()">🔒 Open Admin Panel</button>
        </div>
      </div>`;
    dots.innerHTML = "";
    return;
  }

  const s = items[state.carouselIdx % items.length];
  const isSaved = state.savedIds.includes(s.id);
  const left = daysUntil(s.deadline);
  const deadlineBadge = left === null ? "TBA" : left < 0 ? "Closed" : `${formatDate(s.deadline)} (${left}d left)`;

  box.innerHTML = `
    <div class="featured-slide">
      <div class="featured-thumb">
        <span class="verified-chip">Verified ✔</span>
        ${s.imageUrl ? `<img src="${escapeHtml(s.imageUrl)}" alt="${escapeHtml(s.title)}" />` : `<span>🎓</span>`}
      </div>
      <div>
        <h3>${escapeHtml(s.title)}</h3>
        <div class="featured-meta">
          <span>📍 ${escapeHtml(s.country)}</span>
          <span>🎓 ${escapeHtml(s.degree)}</span>
        </div>
        <p class="featured-desc">${escapeHtml(s.description)}</p>
        <div class="pill-row">
          <span class="tag-green">💰 ${escapeHtml(s.funding)}</span>
          <span class="tag-blue">📅 ${escapeHtml(deadlineBadge)}</span>
        </div>
        <div class="featured-actions">
          <button class="btn btn-primary" onclick="openDetails('${s.id}')">View Details →</button>
          <button class="btn btn-glass" onclick="toggleSave('${s.id}')">${isSaved ? "★ Saved" : "☆ Save"}</button>
        </div>
      </div>
    </div>`;

  dots.innerHTML = items
    .map((_, i) => `<button class="carousel-dot ${i === state.carouselIdx % items.length ? "active" : ""}" onclick="setSlide(${i})"></button>`)
    .join("");
}

window.setSlide = (i) => {
  state.carouselIdx = i;
  renderCarousel();
};

// ==================== SCHOLARSHIPS GRID ====================
function renderGrid() {
  const grid = $("scholarshipsGrid");
  $("resultsCount").textContent = `Showing ${state.filtered.length} of ${state.scholarships.length} verified scholarships`;

  if (!state.filtered.length) {
    grid.innerHTML = `
      <div class="glass-card empty-state">
        <div style="font-size:2.4rem; margin-bottom:8px;">🔎</div>
        <h3>No Matching Scholarships Found</h3>
        <p class="muted mt-10">Filters reset karke try karo, ya apni taraf se koi foreign scholarship suggest karo!</p>
        <button class="btn btn-gold mt-14" onclick="openSubmitModal()">📣 Submit a Scholarship</button>
      </div>`;
    return;
  }

  grid.innerHTML = state.filtered
    .map((s) => {
      const isSaved = state.savedIds.includes(s.id);
      const left = daysUntil(s.deadline);
      const statusPill =
        left === null
          ? `<span class="tag-blue">📅 TBA</span>`
          : left < 0
          ? `<span class="tag-gold">Closed</span>`
          : left <= 30
          ? `<span class="tag-gold">🔥 ${left} days left</span>`
          : `<span class="tag-blue">📅 ${formatDate(s.deadline)}</span>`;

      return `
        <article class="glass-card sch-card">
          <div>
            <div class="sch-card-top">
              <span class="tag-green">✔ ${escapeHtml(s.funding)}</span>
              ${statusPill}
            </div>
            <h3 class="sch-title">${escapeHtml(s.title)}</h3>
            <div class="sch-meta mt-10">
              <span>📍 ${escapeHtml(s.country)}</span>
              <span>🎓 ${escapeHtml(s.degree)}</span>
              <span>📚 ${escapeHtml(s.field)}</span>
            </div>
            <p class="sch-desc mt-10">${escapeHtml(s.description)}</p>
          </div>
          <div class="sch-footer">
            <button class="btn btn-primary" onclick="openDetails('${s.id}')">Details</button>
            <button class="btn btn-glass" onclick="addScholarshipReminder('${s.id}')">🔔 Remind</button>
            <button class="btn btn-glass" onclick="toggleSave('${s.id}')">${isSaved ? "★" : "☆"}</button>
          </div>
        </article>`;
    })
    .join("");
}

// ==================== DETAIL MODAL & SAVE ====================
window.openDetails = (id) => {
  const s = state.scholarships.find((x) => x.id === id);
  if (!s) return;
  const docs = (s.documents || []).map((d) => `<li>✔ ${escapeHtml(d)}</li>`).join("");

  $("detailModalBody").innerHTML = `
    <span class="tag-green">✔ Verified Foreign Scholarship</span>
    <h2 style="margin:10px 0 6px;">${escapeHtml(s.title)}</h2>
    <div class="sch-meta mb-10">
      <span>📍 ${escapeHtml(s.country)}</span>
      <span>🎓 ${escapeHtml(s.degree)}</span>
      <span>📚 ${escapeHtml(s.field)}</span>
      <span>⭐ ${escapeHtml(s.type)}</span>
    </div>
    <div class="pill-row">
      <span class="tag-blue">🟢 Opens: ${formatDate(s.openDate)}</span>
      <span class="tag-gold">⏳ Deadline: ${formatDate(s.deadline)}</span>
      ${s.stipend ? `<span class="tag-green">💰 ${escapeHtml(s.stipend)}</span>` : ""}
    </div>
    <p style="margin:12px 0; color:#e2e8f0;">${escapeHtml(s.description)}</p>
    ${s.eligibility ? `<div class="rm-summary-box"><strong>Eligibility:</strong><br/>${escapeHtml(s.eligibility)}</div>` : ""}
    <h4 style="margin:12px 0 6px;">📑 Required Documents</h4>
    <ul style="list-style:none; display:grid; gap:6px; margin-bottom:16px; color:#cbd5e1; font-size:0.9rem;">${docs}</ul>
    <div class="featured-actions">
      <a href="${escapeHtml(s.officialUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">🌐 Official Website →</a>
      <button class="btn btn-gold" onclick="addScholarshipReminder('${s.id}')">🔔 Set Reminder</button>
      <button class="btn btn-glass" onclick="toggleSave('${s.id}')">${state.savedIds.includes(s.id) ? "★ Saved" : "☆ Save"}</button>
    </div>`;
  openModal("detailModal");
};

window.toggleSave = (id) => {
  if (state.savedIds.includes(id)) {
    state.savedIds = state.savedIds.filter((x) => x !== id);
    showToast("Removed from saved list.");
  } else {
    state.savedIds.push(id);
    showToast("⭐ Scholarship saved!");
  }
  localStorage.setItem("gs_saved", JSON.stringify(state.savedIds));
  updateStats();
  renderCarousel();
  renderGrid();
};

function renderSavedModal() {
  const list = state.scholarships.filter((s) => state.savedIds.includes(s.id));
  $("savedModalBody").innerHTML = list.length
    ? list
        .map(
          (s) => `
      <div class="admin-item mb-10">
        <strong>${escapeHtml(s.title)}</strong>
        <p class="muted small-text">${escapeHtml(s.country)} • ${escapeHtml(s.degree)} • Deadline: ${formatDate(s.deadline)}</p>
        <div class="admin-item-actions">
          <button class="btn btn-primary" onclick="closeModal('savedModal'); openDetails('${s.id}')">View</button>
          <button class="btn btn-danger" onclick="toggleSave('${s.id}'); renderSavedModal();">Remove</button>
        </div>
      </div>`
        )
        .join("")
    : `<p class="muted">Abhi koi scholarship save nahi ki hai.</p>`;
}

// ==================== AI ROADMAP GENERATOR ====================
function renderRoadmapCheckboxes() {
  const box = $("rmScholarshipsList");
  if (!state.scholarships.length) {
    box.innerHTML = `<span class="muted small-text">Abhi directory mein scholarships nahi hain — neeche custom scholarship names likh sakte ho!</span>`;
    return;
  }
  box.innerHTML = state.scholarships
    .map(
      (s) => `
      <label class="check-pill">
        <input type="checkbox" name="targetSch" value="${s.id}" />
        <span>${escapeHtml(s.title)} (${escapeHtml(s.country)})</span>
      </label>`
    )
    .join("");
}

async function safePostJSON(payload) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  let data = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text.slice(0, 180) || `HTTP ${res.status}` };
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || data.errorMessage || `HTTP ${res.status}`);
  }
  return data;
}

$("roadmapForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("generateRoadmapBtn");
  btn.disabled = true;
  btn.textContent = "🔎 Finding Active AI Models...";

  const selectedIds = [...document.querySelectorAll('input[name="targetSch"]:checked')].map((el) => el.value);
  const selectedScholarships = state.scholarships.filter((s) => selectedIds.includes(s.id));

  const profile = {
    name: $("rmName").value.trim(),
    currentLevel: $("rmLevel").value,
    targetDegree: $("rmTargetDegree").value,
    field: $("rmField").value.trim(),
    score: $("rmScore").value.trim(),
    language: $("rmLanguage").value.trim(),
    targetCountries: $("rmCountries").value.trim(),
    customTargets: $("rmCustomTargets").value.trim()
  };

  $("roadmapOutput").innerHTML = `
    <div class="empty-roadmap">
      <div class="empty-icon">🤖</div>
      <h3>Connecting to AI Engine...</h3>
      <p id="aiProgressText" class="muted mt-10">Checking active Gemini / Groq models...</p>
    </div>`;

  try {
    // 1. Fetch active models list
    const discovery = await safePostJSON({ action: "ai_models" });
    const candidates = discovery.candidates || [];
    if (!candidates.length) {
      throw new Error((discovery.notes || []).join(" | ") || "Koi bhi active AI model nahi mila.");
    }

    const attemptLogs = [];
    let generatedRoadmap = null;

    // 2. Try each model one-by-one in its own fresh Netlify timeout window
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const statusMsg = `Trying AI Model ${i + 1}/${candidates.length}: ${c.provider.toUpperCase()} — ${c.model}...`;
      btn.textContent = `⏳ AI (${i + 1}/${candidates.length})...`;
      const progressEl = $("aiProgressText");
      if (progressEl) progressEl.textContent = statusMsg;

      try {
        const result = await safePostJSON({
          action: "generate_roadmap_model",
          provider: c.provider,
          model: c.model,
          profile,
          scholarships: selectedScholarships
        });
        generatedRoadmap = result.roadmap;
        break;
      } catch (modelErr) {
        attemptLogs.push(`${c.provider}[${c.model}]: ${modelErr.message}`);
      }
    }

    if (!generatedRoadmap) {
      throw new Error(`Saare ${candidates.length} models try kiye par fail rahe:\n` + attemptLogs.join(" | "));
    }

    state.lastRoadmap = generatedRoadmap;
    renderRoadmapOutput(generatedRoadmap);
    showToast(`✨ Roadmap ready via ${generatedRoadmap.engine}!`);
  } catch (err) {
    $("roadmapOutput").innerHTML = `
      <div class="empty-roadmap">
        <div class="empty-icon">⚠️</div>
        <h3>AI Roadmap Generate Nahi Ho Paya</h3>
        <p class="err-text mt-10" style="word-break:break-word;">${escapeHtml(err.message)}</p>
        <p class="muted small-text mt-10">Tip: Google AI Studio se standard <strong>AIza...</strong> key (<code>GEMINI_API_KEY</code>) aur Groq se <strong>gsk_...</strong> key (<code>GROQ_API_KEY</code>) Netlify Env mein rakho.</p>
      </div>`;
    showToast("❌ AI Error");
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ Generate Personalized AI Roadmap";
  }
});


function renderRoadmapOutput(rm) {
  const milestonesHtml = (rm.milestones || [])
    .map(
      (m, idx) => `
      <div class="rm-milestone">
        <div class="rm-milestone-head">
          <span class="tag-blue">📅 ${formatDate(m.date)}</span>
          <span class="tag-gold">${escapeHtml(m.phase || "Step")}</span>
        </div>
        <h4 style="margin:4px 0;">${escapeHtml(m.title)}</h4>
        <p class="muted small-text">${escapeHtml(m.details)}</p>
        <div class="mt-10">
          <button class="link-btn" onclick="saveMilestoneReminder(${idx})">+ Add to Reminders 🔔</button>
        </div>
      </div>`
    )
    .join("");

  const docsHtml = (rm.documentsChecklist || [])
    .map((doc) => {
      const checked = state.checkedDocs[doc] ? "checked" : "";
      return `
        <label class="rm-doc-item">
          <input type="checkbox" ${checked} onchange="toggleDocCheck('${escapeHtml(doc)}', this.checked)" />
          <span>${escapeHtml(doc)}</span>
        </label>`;
    })
    .join("");

  const tipsHtml = (rm.strategyTips || []).map((t) => `<li>💡 ${escapeHtml(t)}</li>`).join("");

  $("roadmapOutput").innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
      <span class="tag-green">🤖 ${escapeHtml(rm.engine || "AI Advisor")}</span>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-gold" onclick="saveAllRoadmapReminders()">🔔 Sync All to Reminders</button>
        <button class="btn btn-glass" onclick="downloadRoadmapTxt()">⬇️ Download Plan</button>
      </div>
    </div>
    <div class="rm-summary-box">${escapeHtml(rm.summary)}</div>
    <h4>📆 Date-Wise Action Timeline</h4>
    <div class="rm-timeline">${milestonesHtml}</div>
    <h4>📑 Document Readiness Checklist</h4>
    <div class="rm-doc-list">${docsHtml}</div>
    <h4 class="mt-14">🎯 Winning Strategy Tips</h4>
    <ul style="list-style:none; display:grid; gap:6px; margin-top:8px; font-size:0.88rem; color:#cbd5e1;">${tipsHtml}</ul>`;
}

window.toggleDocCheck = (doc, isChecked) => {
  state.checkedDocs[doc] = isChecked;
  localStorage.setItem("gs_checked_docs", JSON.stringify(state.checkedDocs));
};

window.saveMilestoneReminder = (idx) => {
  const m = state.lastRoadmap?.milestones?.[idx];
  if (!m) return;
  addReminderObj({
    id: `rm_${Date.now()}_${idx}`,
    title: m.title,
    date: m.date,
    note: m.details
  });
};

window.saveAllRoadmapReminders = () => {
  const ms = state.lastRoadmap?.milestones || [];
  ms.forEach((m, i) => {
    addReminderObj(
      {
        id: `rm_${m.date}_${i}_${m.title.slice(0, 10)}`,
        title: m.title,
        date: m.date,
        note: m.details
      },
      true
    );
  });
  showToast(`🔔 ${ms.length} roadmap reminders synced!`);
};

window.downloadRoadmapTxt = () => {
  const rm = state.lastRoadmap;
  if (!rm) return;
  let txt = `GLOBALSCHOLAR AI — PERSONALIZED SCHOLARSHIP ROADMAP\n====================================================\n\n`;
  txt += `SUMMARY:\n${rm.summary}\n\nTIMELINE:\n`;
  (rm.milestones || []).forEach((m) => {
    txt += `- [${m.date}] ${m.title} (${m.phase})\n  ${m.details}\n\n`;
  });
  txt += `DOCUMENTS CHECKLIST:\n` + (rm.documentsChecklist || []).map((d) => `[ ] ${d}`).join("\n");
  const blob = new Blob([txt], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "GlobalScholar-AI-Roadmap.txt";
  a.click();
};

// ==================== REMINDERS & CALENDAR (.ICS / GOOGLE) ====================
function addReminderObj(rem, silent = false) {
  if (!state.reminders.some((r) => r.title === rem.title && r.date === rem.date)) {
    state.reminders.push(rem);
    state.reminders.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    localStorage.setItem("gs_reminders", JSON.stringify(state.reminders));
    renderReminders();
    updateStats();
  }
  if (!silent) showToast("🔔 Reminder added!");
}

window.addScholarshipReminder = (id) => {
  const s = state.scholarships.find((x) => x.id === id);
  if (!s) return;
  if (s.openDate) {
    addReminderObj({ id: `${s.id}_open`, title: `Opens: ${s.title}`, date: s.openDate, note: `Application portal opens for ${s.title}` }, true);
  }
  addReminderObj({ id: `${s.id}_dead`, title: `Deadline: ${s.title}`, date: s.deadline, note: `Final submission deadline for ${s.title} (${s.officialUrl})` });
};

window.deleteReminder = (id) => {
  state.reminders = state.reminders.filter((r) => r.id !== id);
  localStorage.setItem("gs_reminders", JSON.stringify(state.reminders));
  renderReminders();
  updateStats();
};

function googleCalUrl(r) {
  const d = (r.date || "").replace(/-/g, "");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(r.title)}&dates=${d}/${d}&details=${encodeURIComponent(r.note || "GlobalScholar AI Reminder")}`;
}

window.downloadIcs = (id) => {
  const r = state.reminders.find((x) => x.id === id);
  if (!r || !r.date) return;
  const d = r.date.replace(/-/g, "");
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VEVENT",
    `DTSTART;VALUE=DATE:${d}`,
    `DTEND;VALUE=DATE:${d}`,
    `SUMMARY:${r.title}`,
    `DESCRIPTION:${(r.note || "").replace(/\n/g, " ")}`,
    "END:VEVENT",
    "END:VCALENDAR"
  ].join("\r\n");
  const blob = new Blob([ics], { type: "text/calendar" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${r.title.slice(0, 24).replace(/[^a-z0-9]/gi, "_")}.ics`;
  a.click();
};

function renderReminders() {
  const box = $("remindersList");
  if (!state.reminders.length) {
    box.innerHTML = `
      <div class="glass-card empty-state">
        <h3>No Active Reminders</h3>
        <p class="muted mt-10">Kisi bhi scholarship par <strong>🔔 Remind</strong> dabao ya AI Roadmap se saare dates ek saath sync kar lo.</p>
      </div>`;
    return;
  }

  box.innerHTML = state.reminders
    .map((r) => {
      const left = daysUntil(r.date);
      const badge = left === null ? "TBA" : left < 0 ? "Passed" : left === 0 ? "TODAY!" : `${left} days left`;
      return `
        <div class="glass-card reminder-card">
          <div class="sch-card-top">
            <span class="tag-gold">📅 ${formatDate(r.date)}</span>
            <span class="tag-blue">${badge}</span>
          </div>
          <h4 class="mt-10">${escapeHtml(r.title)}</h4>
          <p class="muted small-text mt-10">${escapeHtml(r.note)}</p>
          <div class="sch-footer mt-14">
            <a href="${googleCalUrl(r)}" target="_blank" rel="noopener" class="btn btn-primary">📅 Google Cal</a>
            <button class="btn btn-glass" onclick="downloadIcs('${r.id}')">⬇ .ics</button>
            <button class="btn btn-danger" onclick="deleteReminder('${r.id}')">✕</button>
          </div>
        </div>`;
    })
    .join("");
}

$("enableNotifBtn").addEventListener("click", async () => {
  if (!("Notification" in window)) return showToast("Browser notifications supported nahi hain.");
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    new Notification("GlobalScholar AI 🔔", { body: "Deadline alerts active ho gaye hain!" });
    showToast("🔔 Browser alerts enabled!");
  } else {
    showToast("Notification permission allow nahi hui.");
  }
});

// ==================== PUBLIC SCHOLARSHIP APPEAL FORM ====================
$("submitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const scholarship = Object.fromEntries(fd.entries());
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = "Submitting...";

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "submit", scholarship })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Submission failed");
    e.target.reset();
    closeModal("submitModal");
    showToast("✅ Appeal submitted! Admin verify karke publish kar dega.");
  } catch (err) {
    showToast("❌ " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Submit Appeal for Admin Review";
  }
});

// ==================== SECRET ADMIN PANEL ====================
$("adminLoginBtn").addEventListener("click", async () => {
  const pass = $("adminPassInput").value;
  $("adminLoginErr").textContent = "";
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "admin_login", password: pass })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Invalid password");

    state.adminPassword = pass;
    state.adminApproved = data.approved || [];
    state.adminPending = data.pending || [];
    $("adminStatsLine").textContent = `Live: ${state.adminApproved.length} • Pending: ${state.adminPending.length} • Subscribers: ${data.subscribersCount || 0}`;
    $("adminLoginView").classList.add("hidden");
    $("adminDashboardView").classList.remove("hidden");
    renderAdminLists();
    showToast("🛡️ Welcome Admin!");
  } catch (err) {
    $("adminLoginErr").textContent = err.message;
  }
});

$("adminLogoutBtn").addEventListener("click", () => {
  state.adminPassword = "";
  $("adminPassInput").value = "";
  $("adminDashboardView").classList.add("hidden");
  $("adminLoginView").classList.remove("hidden");
});

document.querySelectorAll(".admin-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".admin-tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    const target = tab.dataset.tab;
    $("adminTabPending").classList.toggle("hidden", target !== "pending");
    $("adminTabAdd").classList.toggle("hidden", target !== "add");
    $("adminTabLive").classList.toggle("hidden", target !== "live");
  });
});

function renderAdminLists() {
  $("pendingCountBadge").textContent = state.adminPending.length;
  $("liveCountBadge").textContent = state.adminApproved.length;

  $("adminPendingList").innerHTML = state.adminPending.length
    ? state.adminPending
        .map(
          (s) => `
      <div class="admin-item">
        <div class="sch-card-top">
          <strong>${escapeHtml(s.title)}</strong>
          <span class="tag-gold">By: ${escapeHtml(s.submittedBy)}</span>
        </div>
        <p class="muted small-text mt-10">${escapeHtml(s.country)} • ${escapeHtml(s.degree)} • ${escapeHtml(s.funding)} • Deadline: ${formatDate(s.deadline)}</p>
        <p class="small-text mt-10">${escapeHtml(s.description)}</p>
        <div class="admin-item-actions">
          <a href="${escapeHtml(s.officialUrl)}" target="_blank" class="btn btn-glass">🔗 Check Official Link</a>
          <button class="btn btn-success" onclick="adminAction('admin_approve', '${s.id}')">✅ Approve & Publish</button>
          <button class="btn btn-danger" onclick="adminAction('admin_reject', '${s.id}')">✕ Reject</button>
        </div>
      </div>`
        )
        .join("")
    : `<p class="muted">Koi pending appeal nahi hai.</p>`;

  $("adminLiveList").innerHTML = state.adminApproved.length
    ? state.adminApproved
        .map(
          (s) => `
      <div class="admin-item">
        <strong>${escapeHtml(s.title)}</strong>
        <p class="muted small-text">${escapeHtml(s.country)} • ${escapeHtml(s.degree)} • Deadline: ${formatDate(s.deadline)}</p>
        <div class="admin-item-actions">
          <button class="btn btn-glass" onclick="loadIntoAdminEdit('${s.id}')">✏️ Edit</button>
          <button class="btn btn-danger" onclick="adminAction('admin_delete', '${s.id}')">🗑️ Delete</button>
        </div>
      </div>`
        )
        .join("")
    : `<p class="muted">Abhi koi live scholarship nahi hai.</p>`;
}

window.adminAction = async (action, id) => {
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, password: state.adminPassword, id })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Action failed");

    state.adminApproved = data.approved || [];
    state.adminPending = data.pending || [];
    state.scholarships = state.adminApproved;
    renderAdminLists();
    populateCountryFilter();
    applyFilters();
    renderRoadmapCheckboxes();
    updateStats();
    showToast("✅ GitHub database updated!");
  } catch (err) {
    showToast("❌ " + err.message);
  }
};

window.loadIntoAdminEdit = (id) => {
  const s = state.adminApproved.find((x) => x.id === id);
  if (!s) return;
  const form = $("adminAddForm");
  Object.keys(s).forEach((key) => {
    if (form.elements[key]) {
      form.elements[key].value = Array.isArray(s[key]) ? s[key].join(", ") : s[key];
    }
  });
  document.querySelector('.admin-tab[data-tab="add"]').click();
};

$("adminClearFormBtn").addEventListener("click", () => {
  $("adminAddForm").reset();
  $("adminAddForm").elements.id.value = "";
});

$("adminAddForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const scholarship = Object.fromEntries(fd.entries());
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = "Saving to GitHub...";

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "admin_save", password: state.adminPassword, scholarship })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Save failed");

    state.adminApproved = data.approved || [];
    state.scholarships = state.adminApproved;
    e.target.reset();
    e.target.elements.id.value = "";
    renderAdminLists();
    populateCountryFilter();
    applyFilters();
    renderRoadmapCheckboxes();
    updateStats();
    showToast("🚀 Scholarship live on website!");
  } catch (err) {
    showToast("❌ " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "💾 Save & Publish to GitHub";
  }
});

// ==================== NEWSLETTER & EVENTS ====================
$("newsletterForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email = $("newsletterEmail").value.trim();
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "subscribe", email })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error);
    e.target.reset();
    showToast("✅ Subscribed for scholarship alerts!");
  } catch (err) {
    showToast("❌ " + err.message);
  }
});

// Event Listeners
$("mobileMenuBtn").addEventListener("click", () => $("mobileNav").classList.toggle("open"));
document.querySelectorAll(".mobile-nav-link").forEach((l) =>
  l.addEventListener("click", () => $("mobileNav").classList.remove("open"))
);
$("openAdminBtn").addEventListener("click", () => openModal("adminModal"));
$("openSavedBtn").addEventListener("click", openSavedModal);
$("openSubmitModalBtn").addEventListener("click", () => openModal("submitModal"));

$("globalSearchBtn").addEventListener("click", () => {
  applyFilters();
  $("scholarships").scrollIntoView({ behavior: "smooth" });
});
$("globalSearchInput").addEventListener("input", applyFilters);
$("applyFiltersBtn").addEventListener("click", () => {
  applyFilters();
  $("scholarships").scrollIntoView({ behavior: "smooth" });
});
$("toggleAdvancedBtn").addEventListener("click", () => {
  $("filterCard").scrollIntoView({ behavior: "smooth", block: "center" });
});
$("resetFiltersBtn").addEventListener("click", () => {
  $("globalSearchInput").value = "";
  ["filterCountry", "filterDegree", "filterField", "filterFunding", "filterDeadline", "filterType"].forEach(
    (id) => ($(id).value = "all")
  );
  applyFilters();
});
["filterCountry", "filterDegree", "filterField", "filterFunding", "filterDeadline", "filterType", "sortSelect"].forEach(
  (id) => $(id).addEventListener("change", applyFilters)
);

$("carouselPrev").addEventListener("click", () => {
  const len = Math.min(state.scholarships.length, 6);
  if (!len) return;
  state.carouselIdx = (state.carouselIdx - 1 + len) % len;
  renderCarousel();
});
$("carouselNext").addEventListener("click", () => {
  const len = Math.min(state.scholarships.length, 6);
  if (!len) return;
  state.carouselIdx = (state.carouselIdx + 1) % len;
  renderCarousel();
});

// Close modal on outside backdrop click
document.querySelectorAll(".modal-backdrop").forEach((m) => {
  m.addEventListener("click", (e) => {
    if (e.target === m) m.classList.remove("open");
  });
});

// Init
fetchScholarships();
