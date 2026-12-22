const API_URL = "/.netlify/functions/api";

const state = {
  scholarships: [],
  filtered: [],
  ads: null,
  adsMounted: false,
  carouselIdx: 0,
  savedIds: JSON.parse(localStorage.getItem("gs_saved") || "[]"),
  compareIds: [],
  reminders: JSON.parse(localStorage.getItem("gs_reminders") || "[]"),
  checkedDocs: JSON.parse(localStorage.getItem("gs_checked_docs") || "{}"),
  matchProfile: JSON.parse(localStorage.getItem("gs_match_profile") || "null"),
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
  setTimeout(() => el.remove(), 4500);
}

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + "T23:59:59");
  if (isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - Date.now()) / 86400000);
}

function formatDate(dateStr) {
  if (!dateStr) return "TBA";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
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

// ==================== DYNAMIC ADSTERRA LOADER (FROM ADMIN PANEL) ====================
function parseSize(sizeStr, fallbackW, fallbackH) {
  const m = String(sizeStr || "").match(/(\d+)\s*x\s*(\d+)/i);
  return m ? { w: parseInt(m[1], 10), h: parseInt(m[2], 10) } : { w: fallbackW, h: fallbackH };
}

// Safely runs Adsterra banners inside an isolated iframe so atOptions & document.write never clash
function mountBannerInIframe(containerEl, snippet, sizeStr) {
  containerEl.innerHTML = "";
  const { w, h } = parseSize(sizeStr, 300, 250);
  const iframe = document.createElement("iframe");
  iframe.className = "ad-banner-frame";
  iframe.width = w;
  iframe.height = h;
  iframe.scrolling = "no";
  iframe.frameBorder = "0";
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation");
  iframe.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;display:flex;justify-content:center;align-items:center;overflow:hidden;}</style></head><body>${snippet}</body></html>`;
  containerEl.appendChild(iframe);
}

// Executes async scripts & container divs natively on the page (for Native Banner & Social Bar)
function injectExecutableHtml(targetEl, snippet) {
  const tpl = document.createElement("template");
  tpl.innerHTML = snippet.trim();
  const nodes = Array.from(tpl.content.childNodes);
  nodes.forEach((node) => {
    if (node.nodeName === "SCRIPT") {
      const s = document.createElement("script");
      Array.from(node.attributes).forEach((attr) => s.setAttribute(attr.name, attr.value));
      if (node.textContent) s.textContent = node.textContent;
      targetEl.appendChild(s);
    } else {
      targetEl.appendChild(node.cloneNode(true));
    }
  });
}

function mountAdsFromConfig(ads) {
  if (!ads || !ads.enabled) {
    $("adSectionTop").classList.add("hidden");
    $("adSectionMid").classList.add("hidden");
    $("adSectionBottom").classList.add("hidden");
    $("smartlinkCard").classList.add("hidden");
    return;
  }

  // Slot 1: Top Banner
  if (ads.bannerTop && ads.bannerTop.trim()) {
    $("adSectionTop").classList.remove("hidden");
    mountBannerInIframe($("adSlotBannerTop"), ads.bannerTop, ads.bannerTopSize);
  } else {
    $("adSectionTop").classList.add("hidden");
  }

  // Slot 2: Native Banner
  if (ads.nativeMid && ads.nativeMid.trim()) {
    $("adSectionMid").classList.remove("hidden");
    const box = $("adSlotNativeMid");
    box.innerHTML = "";
    injectExecutableHtml(box, ads.nativeMid);
  } else {
    $("adSectionMid").classList.add("hidden");
  }

  // Slot 3: Bottom Banner
  if (ads.bannerBottom && ads.bannerBottom.trim()) {
    $("adSectionBottom").classList.remove("hidden");
    mountBannerInIframe($("adSlotBannerBottom"), ads.bannerBottom, ads.bannerBottomSize);
  } else {
    $("adSectionBottom").classList.add("hidden");
  }

  // Slot 5: Direct Smartlink Card
  if (ads.smartlinkUrl && ads.smartlinkUrl.trim()) {
    $("smartlinkTitleText").textContent = ads.smartlinkTitle || "Explore Free Study Abroad Prep & Exam Resources";
    $("smartlinkAnchor").href = ads.smartlinkUrl.trim();
    $("smartlinkCard").classList.remove("hidden");
  } else {
    $("smartlinkCard").classList.add("hidden");
  }

  // Slot 4: Social Bar (mount only once per page load)
  if (!state.adsMounted && ads.socialBar && ads.socialBar.trim()) {
    injectExecutableHtml(document.body, ads.socialBar);
    state.adsMounted = true;
  }
}

// ==================== INITIAL DATA FETCH ====================
async function fetchScholarships() {
  try {
    const res = await fetch(`${API_URL}?action=list`);
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "Failed to load data");
    state.scholarships = data.approved || [];
    state.ads = data.ads || null;
    mountAdsFromConfig(state.ads);
  } catch (err) {
    console.error(err);
    state.scholarships = [];
    showToast("⚠️ Could not connect to the backend. Please verify your Netlify configuration.");
  }

  restoreMatchInputs();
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
  select.innerHTML =
    `<option value="all">All Countries</option>` +
    countries.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  if (countries.includes(current)) select.value = current;
}

function updateStats() {
  $("savedCountBadge").textContent = state.savedIds.length;
  $("statTotal").textContent = state.scholarships.length;
  $("statCountries").textContent = new Set(state.scholarships.map((s) => s.country)).size;
  $("statReminders").textContent = state.reminders.length;
}

// ==================== ELIGIBILITY MATCH SCORE (%) ====================
function computeMatchScore(s) {
  const p = state.matchProfile;
  if (!p) return null;

  let score = 45; // Base eligibility
  if (p.degree) {
    if (s.degree === p.degree) score += 22;
    else score -= 18;
  }
  if (p.field) {
    if (s.field === p.field || s.field === "All Fields") score += 15;
    else score -= 8;
  }
  if (p.country) {
    const pref = p.country.toLowerCase();
    if (String(s.country || "").toLowerCase().includes(pref) || pref.includes(String(s.country || "").toLowerCase())) {
      score += 12;
    }
  }
  if (p.score) {
    const pct = parseFloat(p.score);
    if (!isNaN(pct)) {
      if (pct >= 85) score += 10;
      else if (pct >= 75) score += 6;
      else if (pct < 60) score -= 10;
    }
  }
  const left = daysUntil(s.deadline);
  if (left !== null && left < 0) score -= 25;

  return Math.max(15, Math.min(99, Math.round(score)));
}

function restoreMatchInputs() {
  if (!state.matchProfile) return;
  $("matchDegree").value = state.matchProfile.degree || "";
  $("matchField").value = state.matchProfile.field || "";
  $("matchScore").value = state.matchProfile.score || "";
  $("matchCountry").value = state.matchProfile.country || "";
}

$("calcMatchBtn").addEventListener("click", () => {
  state.matchProfile = {
    degree: $("matchDegree").value,
    field: $("matchField").value,
    score: $("matchScore").value.trim(),
    country: $("matchCountry").value.trim()
  };
  if (!state.matchProfile.degree && !state.matchProfile.field && !state.matchProfile.score && !state.matchProfile.country) {
    showToast("Please enter at least one profile detail to calculate match scores.");
    return;
  }
  localStorage.setItem("gs_match_profile", JSON.stringify(state.matchProfile));
  $("sortSelect").value = "match";
  applyFilters();
  showToast("🎯 Match scores calculated for all scholarships!");
});

$("clearMatchBtn").addEventListener("click", () => {
  state.matchProfile = null;
  localStorage.removeItem("gs_match_profile");
  $("matchDegree").value = "";
  $("matchField").value = "";
  $("matchScore").value = "";
  $("matchCountry").value = "";
  applyFilters();
  showToast("Match profile cleared.");
});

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

  if (sortMode === "match" && state.matchProfile) {
    list.sort((a, b) => (computeMatchScore(b) || 0) - (computeMatchScore(a) || 0));
  } else if (sortMode === "deadline") {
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
          The directory is freshly launched! Submit a scholarship suggestion or publish your first listing from the Admin Panel.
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

// ==================== SCHOLARSHIPS GRID & COMPARE ====================
function renderGrid() {
  const grid = $("scholarshipsGrid");
  $("resultsCount").textContent = `Showing ${state.filtered.length} of ${state.scholarships.length} verified scholarships`;

  if (!state.filtered.length) {
    grid.innerHTML = `
      <div class="glass-card empty-state">
        <div style="font-size:2.4rem; margin-bottom:8px;">🔎</div>
        <h3>No Matching Scholarships Found</h3>
        <p class="muted mt-10">Try resetting your filters, or suggest a foreign scholarship to help the community!</p>
        <button class="btn btn-gold mt-14" onclick="openSubmitModal()">📣 Submit a Scholarship</button>
      </div>`;
    return;
  }

  grid.innerHTML = state.filtered
    .map((s) => {
      const isSaved = state.savedIds.includes(s.id);
      const isCompared = state.compareIds.includes(s.id);
      const left = daysUntil(s.deadline);
      const match = computeMatchScore(s);
      const matchCls = match >= 80 ? "match-high" : match >= 60 ? "match-mid" : "match-low";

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
            ${match !== null ? `<span class="match-badge ${matchCls}">🎯 ${match}% Match</span>` : ""}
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
            <button class="btn ${isCompared ? "btn-gold" : "btn-glass"}" onclick="toggleCompare('${s.id}')">⚖️ ${isCompared ? "Added" : "Compare"}</button>
            <button class="btn btn-glass" onclick="addScholarshipReminder('${s.id}')">🔔</button>
            <button class="btn btn-glass" onclick="toggleSave('${s.id}')">${isSaved ? "★" : "☆"}</button>
          </div>
        </article>`;
    })
    .join("");
}

window.toggleCompare = (id) => {
  if (state.compareIds.includes(id)) {
    state.compareIds = state.compareIds.filter((x) => x !== id);
  } else {
    if (state.compareIds.length >= 3) {
      showToast("You can compare up to 3 scholarships at once.");
      return;
    }
    state.compareIds.push(id);
  }
  updateCompareBar();
  renderGrid();
};

function updateCompareBar() {
  const bar = $("compareBar");
  const selected = state.scholarships.filter((s) => state.compareIds.includes(s.id));
  if (!selected.length) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");
  $("compareCount").textContent = selected.length;
  $("compareNames").textContent = selected.map((s) => s.title).join("  vs  ");
}

$("openCompareModalBtn").addEventListener("click", () => {
  const items = state.scholarships.filter((s) => state.compareIds.includes(s.id));
  if (items.length < 2) {
    showToast("Select at least 2 scholarships to compare side-by-side.");
    return;
  }

  const rows = [
    ["Country", (s) => `📍 ${escapeHtml(s.country)}`],
    ["Degree Level", (s) => `🎓 ${escapeHtml(s.degree)}`],
    ["Field of Study", (s) => escapeHtml(s.field)],
    ["Funding", (s) => `<span class="tag-green">${escapeHtml(s.funding)}</span>`],
    ["Type", (s) => escapeHtml(s.type)],
    ["Stipend / Coverage", (s) => escapeHtml(s.stipend || "See official website")],
    ["Opens", (s) => formatDate(s.openDate)],
    ["Deadline", (s) => `<strong>${formatDate(s.deadline)}</strong>`],
    ["Eligibility", (s) => escapeHtml(s.eligibility || "Standard merit/academic criteria")],
    ["Documents", (s) => (s.documents || []).map((d) => `• ${escapeHtml(d)}`).join("<br/>")],
    ["Official Link", (s) => `<a href="${escapeHtml(s.officialUrl)}" target="_blank" rel="noopener" class="btn btn-primary">Apply ↗</a>`]
  ];

  $("compareModalBody").innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th>Feature</th>
          ${items.map((s) => `<th style="color:#fff;">${escapeHtml(s.title)}</th>`).join("")}
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            ([label, fn]) => `
          <tr>
            <th>${label}</th>
            ${items.map((s) => `<td>${fn(s)}</td>`).join("")}
          </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
  openModal("compareModal");
});

$("clearCompareBtn").addEventListener("click", () => {
  state.compareIds = [];
  updateCompareBar();
  renderGrid();
});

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
    : `<p class="muted">You haven't saved any scholarships yet.</p>`;
}

// ==================== SHARED MULTI-MODEL AI RELAY HELPER ====================
async function runAIRelay(actionName, extraPayload, onProgress) {
  const discovery = await safePostJSON({ action: "ai_models" });
  const candidates = discovery.candidates || [];
  if (!candidates.length) {
    throw new Error((discovery.notes || []).join(" | ") || "No active AI models found.");
  }

  const attemptLogs = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (onProgress) onProgress(i + 1, candidates.length, c);
    try {
      return await safePostJSON({
        action: actionName,
        provider: c.provider,
        model: c.model,
        ...extraPayload
      });
    } catch (modelErr) {
      attemptLogs.push(`${c.provider}[${c.model}]: ${modelErr.message}`);
    }
  }
  throw new Error(`Tried all ${candidates.length} AI models, none succeeded: ` + attemptLogs.join(" | "));
}

// ==================== AI ROADMAP GENERATOR + PDF EXPORT ====================
function renderRoadmapCheckboxes() {
  const box = $("rmScholarshipsList");
  if (!state.scholarships.length) {
    box.innerHTML = `<span class="muted small-text">No scholarships in the directory yet — enter custom scholarship names below.</span>`;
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
      <p id="aiProgressText" class="muted mt-10">Discovering active AI models...</p>
    </div>`;

  try {
    const result = await runAIRelay(
      "generate_roadmap_model",
      { profile, scholarships: selectedScholarships },
      (idx, total, c) => {
        btn.textContent = `⏳ AI (${idx}/${total})...`;
        const el = $("aiProgressText");
        if (el) el.textContent = `Trying AI Model ${idx}/${total}: ${c.provider.toUpperCase()} — ${c.model}...`;
      }
    );
    state.lastRoadmap = result.roadmap;
    renderRoadmapOutput(result.roadmap);
    showToast(`✨ Personalized roadmap ready via ${result.roadmap.engine}!`);
  } catch (err) {
    $("roadmapOutput").innerHTML = `
      <div class="empty-roadmap">
        <div class="empty-icon">⚠️</div>
        <h3>Unable to Generate AI Roadmap</h3>
        <p class="err-text mt-10" style="word-break:break-word;">${escapeHtml(err.message)}</p>
      </div>`;
    showToast("❌ AI roadmap generation failed.");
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
        <button class="btn btn-gold" onclick="saveAllRoadmapReminders()">🔔 Sync Reminders</button>
        <button class="btn btn-primary" onclick="exportRoadmapPDF()">📄 Save / Print PDF</button>
        <button class="btn btn-glass" onclick="downloadRoadmapTxt()">⬇️ .TXT</button>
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

window.exportRoadmapPDF = () => {
  const rm = state.lastRoadmap;
  if (!rm) return;
  const win = window.open("", "_blank");
  if (!win) return showToast("Please allow popups to export PDF.");

  win.document.write(`<!DOCTYPE html><html><head><title>GlobalScholar AI — Scholarship Roadmap</title>
    <style>
      body{font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:32px;max-width:820px;margin:0 auto;line-height:1.5;}
      .hdr{border-bottom:3px solid #2563eb;padding-bottom:14px;margin-bottom:20px;display:flex;justify-content:space-between;align-items:center;}
      .brand{font-size:22px;font-weight:800;color:#1e3a8a;}
      .summary{background:#eff6ff;border-left:4px solid #2563eb;padding:14px;border-radius:8px;margin-bottom:20px;}
      .item{border:1px solid #cbd5e1;border-left:4px solid #f59e0b;padding:12px 14px;border-radius:8px;margin-bottom:10px;page-break-inside:avoid;}
      .meta{font-size:12px;font-weight:700;color:#2563eb;margin-bottom:4px;}
      ul{padding-left:20px;}
      li{margin-bottom:6px;}
      @media print{body{padding:10px;}}
    </style></head><body>
    <div class="hdr"><div class="brand">GlobalScholar AI — Scholarship Roadmap</div><div>${new Date().toLocaleDateString("en-US")}</div></div>
    <div class="summary"><strong>Executive Strategy:</strong><br/>${escapeHtml(rm.summary)}</div>
    <h3>Date-Wise Action Timeline</h3>
    ${(rm.milestones || []).map((m) => `<div class="item"><div class="meta">${escapeHtml(m.date)} • ${escapeHtml(m.phase || "")}</div><strong>${escapeHtml(m.title)}</strong><p style="margin:6px 0 0;">${escapeHtml(m.details)}</p></div>`).join("")}
    <h3>Document Readiness Checklist</h3>
    <ul>${(rm.documentsChecklist || []).map((d) => `<li>☐ ${escapeHtml(d)}</li>`).join("")}</ul>
    <h3>Winning Strategy Tips</h3>
    <ul>${(rm.strategyTips || []).map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
    <script>window.onload=function(){window.print();};</script>
  </body></html>`);
  win.document.close();
};

window.toggleDocCheck = (doc, isChecked) => {
  state.checkedDocs[doc] = isChecked;
  localStorage.setItem("gs_checked_docs", JSON.stringify(state.checkedDocs));
};

window.saveMilestoneReminder = (idx) => {
  const m = state.lastRoadmap?.milestones?.[idx];
  if (!m) return;
  addReminderObj({ id: `rm_${Date.now()}_${idx}`, title: m.title, date: m.date, note: m.details });
};

window.saveAllRoadmapReminders = () => {
  const ms = state.lastRoadmap?.milestones || [];
  ms.forEach((m, i) => {
    addReminderObj({ id: `rm_${m.date}_${i}_${m.title.slice(0, 10)}`, title: m.title, date: m.date, note: m.details }, true);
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

// ==================== TOOL 1: AI SOP & STUDY PLAN REVIEWER ====================
$("sopReviewForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("reviewSopBtn");
  const out = $("sopReviewOutput");
  btn.disabled = true;
  btn.textContent = "🔎 Reviewing with AI...";
  out.classList.remove("hidden");
  out.innerHTML = `<p id="sopProgress" class="muted">Connecting to AI admissions reviewer...</p>`;

  try {
    const res = await runAIRelay(
      "review_sop_model",
      {
        sop: {
          target: $("sopTarget").value.trim(),
          degreeField: $("sopDegreeField").value.trim(),
          draft: $("sopDraft").value.trim()
        }
      },
      (idx, total, c) => {
        const el = $("sopProgress");
        if (el) el.textContent = `Analyzing draft via ${c.provider.toUpperCase()} (${idx}/${total})...`;
      }
    );
    const rv = res.review;
    out.innerHTML = `
      <div class="sop-score-header">
        <div class="sop-score-circle">${escapeHtml(rv.score)}</div>
        <div>
          <span class="tag-green">🤖 ${escapeHtml(rv.engine)}</span>
          <h4 class="mt-10">${escapeHtml(rv.verdict)}</h4>
        </div>
      </div>
      <strong>✅ Key Strengths</strong>
      <ul class="sop-list">${(rv.strengths || []).map((x) => `<li>✔ ${escapeHtml(x)}</li>`).join("")}</ul>
      <strong>🛠️ Priority Improvements</strong>
      <ul class="sop-list">${(rv.improvements || []).map((x) => `<li>→ ${escapeHtml(x)}</li>`).join("")}</ul>
      ${rv.rewrittenOpening ? `<div class="rm-summary-box"><strong>✨ Suggested Stronger Opening Hook:</strong><br/><span class="small-text">${escapeHtml(rv.rewrittenOpening)}</span></div>` : ""}`;
    showToast("✅ SOP review completed!");
  } catch (err) {
    out.innerHTML = `<p class="err-text">⚠️ ${escapeHtml(err.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "🔍 Review My SOP with AI";
  }
});

// ==================== TOOL 2: INTERNATIONAL GPA & GRADE CONVERTER ====================
function runGpaConverter() {
  const scale = $("gpaScale").value;
  const raw = parseFloat($("gpaInputValue").value);
  const minPass = parseFloat($("gpaMinPass").value) || (scale === "percent" ? 40 : 4.0);
  const box = $("gpaResults");

  if (isNaN(raw) || raw < 0 || (scale === "percent" && raw > 100) || (scale === "cgpa10" && raw > 10)) {
    box.innerHTML = `<p class="err-text">Please enter a valid score for the selected grading scale.</p>`;
    return;
  }

  const maxScore = scale === "percent" ? 100 : 10;
  const pct = scale === "percent" ? raw : Math.min(100, raw * 9.5);

  // 1. US 4.0 GPA Estimate
  const usGpa = Math.min(4.0, Math.max(0, (pct / 100) * 4.0)).toFixed(2);

  // 2. German Modified Bavarian Formula: 1 + 3 * (Nmax - Nd) / (Nmax - Nmin)
  let germanVal = 1 + 3 * ((maxScore - raw) / Math.max(1, maxScore - minPass));
  germanVal = Math.max(1.0, Math.min(5.0, germanVal));
  const germanLabel =
    germanVal <= 1.5 ? "Very Good (Sehr Gut)" :
    germanVal <= 2.5 ? "Good (Gut)" :
    germanVal <= 3.5 ? "Satisfactory" :
    germanVal <= 4.0 ? "Sufficient" : "Below Pass";

  // 3. Japanese MEXT 3.0 Scale Estimate (2.30+ minimum usually required)
  const mextVal =
    pct >= 80 ? Math.min(3.0, 2.7 + ((pct - 80) / 20) * 0.3) :
    pct >= 70 ? 2.0 + ((pct - 70) / 10) * 0.69 :
    pct >= 60 ? 1.0 + ((pct - 60) / 10) * 0.99 : 0.8;
  const mextStatus = mextVal >= 2.3 ? "Meets 2.30 MEXT Cutoff ✔" : "Below 2.30 Typical Cutoff";

  box.innerHTML = `
    <div class="gpa-card">
      <div>
        <h4>🇺🇸 US 4.0 GPA Scale</h4>
        <small class="muted">Estimated equivalent (${pct.toFixed(1)}%)</small>
      </div>
      <strong>${usGpa} / 4.0</strong>
    </div>
    <div class="gpa-card">
      <div>
        <h4>🇩🇪 German Grade (Bavarian Formula)</h4>
        <small class="muted">${germanLabel} — lower is better</small>
      </div>
      <strong>${germanVal.toFixed(2)}</strong>
    </div>
    <div class="gpa-card">
      <div>
        <h4>🇯🇵 Japan MEXT 3.0 GPA Scale</h4>
        <small class="muted">${mextStatus}</small>
      </div>
      <strong>${mextVal.toFixed(2)} / 3.0</strong>
    </div>`;
}

$("gpaScale").addEventListener("change", () => {
  const isPct = $("gpaScale").value === "percent";
  $("gpaInputValue").max = isPct ? 100 : 10;
  $("gpaInputValue").value = isPct ? 88 : 8.8;
  $("gpaMinPass").value = isPct ? 40 : 4.0;
  runGpaConverter();
});
$("convertGpaBtn").addEventListener("click", runGpaConverter);
runGpaConverter();

// ==================== REMINDERS & CALENDAR ====================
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
    "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
    `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d}`,
    `SUMMARY:${r.title}`, `DESCRIPTION:${(r.note || "").replace(/\n/g, " ")}`,
    "END:VEVENT", "END:VCALENDAR"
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
        <p class="muted mt-10">Click <strong>🔔</strong> on any scholarship card, or sync all milestone dates at once from your AI Roadmap.</p>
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
  if (!("Notification" in window)) return showToast("Browser notifications are not supported on this device.");
  const perm = await Notification.requestPermission();
  if (perm === "granted") {
    new Notification("GlobalScholar AI 🔔", { body: "Your scholarship deadline alerts are now active!" });
    showToast("🔔 Browser alerts enabled!");
  } else {
    showToast("Notification permission was not granted.");
  }
});

// ==================== PUBLIC SUBMISSION FORM ====================
$("submitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const scholarship = Object.fromEntries(new FormData(e.target).entries());
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = "Submitting...";

  try {
    await safePostJSON({ action: "submit", scholarship });
    e.target.reset();
    closeModal("submitModal");
    showToast("✅ Submission received! An admin will verify and publish it soon.");
  } catch (err) {
    showToast("❌ " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Submit for Admin Review";
  }
});

// ==================== SECRET ADMIN PANEL + ADS MANAGER ====================
function populateAdminAdsForm(ads = {}) {
  const form = $("adminAdsForm");
  if (!form) return;
  form.elements.enabled.checked = ads.enabled !== false;
  form.elements.bannerTopSize.value = ads.bannerTopSize || "728x90";
  form.elements.bannerBottomSize.value = ads.bannerBottomSize || "300x250";
  form.elements.bannerTop.value = ads.bannerTop || "";
  form.elements.nativeMid.value = ads.nativeMid || "";
  form.elements.bannerBottom.value = ads.bannerBottom || "";
  form.elements.socialBar.value = ads.socialBar || "";
  form.elements.smartlinkUrl.value = ads.smartlinkUrl || "";
  form.elements.smartlinkTitle.value = ads.smartlinkTitle || "Explore Free Study Abroad Prep & Exam Resources";
}

$("adminLoginBtn").addEventListener("click", async () => {
  const pass = $("adminPassInput").value;
  $("adminLoginErr").textContent = "";
  try {
    const data = await safePostJSON({ action: "admin_login", password: pass });
    state.adminPassword = pass;
    state.adminApproved = data.approved || [];
    state.adminPending = data.pending || [];
    state.ads = data.ads || state.ads;
    $("adminStatsLine").textContent = `Live: ${state.adminApproved.length} • Pending: ${state.adminPending.length} • Subscribers: ${data.subscribersCount || 0}`;
    $("adminLoginView").classList.add("hidden");
    $("adminDashboardView").classList.remove("hidden");
    renderAdminLists();
    populateAdminAdsForm(state.ads);
    showToast("🛡️ Welcome, Admin!");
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
    $("adminTabAds").classList.toggle("hidden", target !== "ads");
  });
});

$("adminAdsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = "Saving Ads to GitHub...";

  const adsPayload = {
    enabled: form.elements.enabled.checked,
    bannerTopSize: form.elements.bannerTopSize.value,
    bannerBottomSize: form.elements.bannerBottomSize.value,
    bannerTop: form.elements.bannerTop.value,
    nativeMid: form.elements.nativeMid.value,
    bannerBottom: form.elements.bannerBottom.value,
    socialBar: form.elements.socialBar.value,
    smartlinkUrl: form.elements.smartlinkUrl.value,
    smartlinkTitle: form.elements.smartlinkTitle.value
  };

  try {
    const data = await safePostJSON({ action: "admin_save_ads", password: state.adminPassword, ads: adsPayload });
    state.ads = data.ads;
    mountAdsFromConfig(state.ads);
    showToast("📢 Adsterra settings saved and updated live!");
  } catch (err) {
    showToast("❌ " + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "💾 Save Ad Settings to GitHub";
  }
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
          <a href="${escapeHtml(s.officialUrl)}" target="_blank" rel="noopener" class="btn btn-glass">🔗 Check Official Link</a>
          <button class="btn btn-success" onclick="adminAction('admin_approve', '${s.id}')">✅ Approve & Publish</button>
          <button class="btn btn-danger" onclick="adminAction('admin_reject', '${s.id}')">✕ Reject</button>
        </div>
      </div>`
        )
        .join("")
    : `<p class="muted">No pending submissions to review.</p>`;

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
    : `<p class="muted">No live scholarships published yet.</p>`;
}

window.adminAction = async (action, id) => {
  try {
    const data = await safePostJSON({ action, password: state.adminPassword, id });
    state.adminApproved = data.approved || [];
    state.adminPending = data.pending || [];
    state.scholarships = state.adminApproved;
    renderAdminLists();
    populateCountryFilter();
    applyFilters();
    renderRoadmapCheckboxes();
    updateStats();
    showToast("✅ Database updated successfully!");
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
  const scholarship = Object.fromEntries(new FormData(e.target).entries());
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = "Saving to GitHub...";

  try {
    const data = await safePostJSON({ action: "admin_save", password: state.adminPassword, scholarship });
    state.adminApproved = data.approved || [];
    state.scholarships = state.adminApproved;
    e.target.reset();
    e.target.elements.id.value = "";
    renderAdminLists();
    populateCountryFilter();
    applyFilters();
    renderRoadmapCheckboxes();
    updateStats();
    showToast("🚀 Scholarship published live!");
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
    await safePostJSON({ action: "subscribe", email });
    e.target.reset();
    showToast("✅ Subscribed for scholarship alerts!");
  } catch (err) {
    showToast("❌ " + err.message);
  }
});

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

document.querySelectorAll(".modal-backdrop").forEach((m) => {
  m.addEventListener("click", (e) => {
    if (e.target === m) m.classList.remove("open");
  });
});

// Init
fetchScholarships();
