// ============================================================ helpers
const $ = (id) => document.getElementById(id);
const tauri = window.__TAURI__?.core;
const invoke = (cmd, args) => {
  if (!tauri) return Promise.reject(new Error("Tauri 컨텍스트 없음 (브라우저로 직접 연 경우입니다)"));
  return tauri.invoke(cmd, args);
};
const escapeHtml = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

let toastTimer = null;
function toast(text, kind) {
  const el = $("toast");
  el.textContent = text;
  el.className = "toast show " + (kind || "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

function showView(id) {
  ["view-setup", "view-locked", "view-unlocked", "view-error"].forEach((v) => $(v).classList.toggle("hidden", v !== id));
}

// ============================================================ state
let entries = [];          // EntrySummary[]
let groups = [];            // GroupRow[]
let selectedId = null;
let searchQuery = "";
let filter = "all";        // 'all' | 'favorites' | 'recent' | 'group:<id>'
let sortMode = "title";    // 'title' | 'updated' | 'favorite'
let viewMode = "entry";    // 'entry' | 'health' | 'trash'
let revealed = false;       // current detail's reveal state
let revealedValue = null;

const GROUP_COLORS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#14b8a6", "#4f8cff", "#a855f7", "#ec4899",
];
let pickedGroupColor = GROUP_COLORS[5];

// ============================================================ status
let rotationCheckSession = null;
async function refreshStatus() {
  try {
    const [status, version] = await Promise.all([invoke("vault_status"), invoke("app_version")]);
    $("badge").textContent = `v${version} · ${status.path.split("/").slice(-2).join("/")}`;
    $("vault-path-side").textContent = status.path;
    const sp = $("vault-status-pill");
    sp.className = "status " + (status.unlocked ? "unlocked" : "locked");
    $("vault-status-text").textContent = !status.initialized
      ? "미초기화" : status.unlocked ? "잠금 해제" : "잠김";
    if (status.error) {
      $("error-text").textContent = status.error;
      $("error-path").textContent = status.path;
      showView("view-error");
      rotationCheckSession = null;
      return;
    }
    if (!status.initialized) { showView("view-setup"); rotationCheckSession = null; }
    else if (!status.unlocked) { showView("view-locked"); rotationCheckSession = null; }
    else {
      showView("view-unlocked");
      await refreshList();
      // 잠금 해제 세션마다 한 번씩 변경 주기 도래 항목 알림
      const sid = status.path + status.unlocked;
      if (rotationCheckSession !== sid) {
        rotationCheckSession = sid;
        checkRotationOnce();
      }
    }
  } catch (e) { toast("상태 조회 실패: " + e, "err"); }
}

function checkRotationOnce() {
  let overdue = 0, upcoming = 0;
  for (const e of entries) {
    const s = entryRotationStatus(e);
    if (s.kind === "overdue") overdue++;
    else if (s.kind === "upcoming") upcoming++;
  }
  if (overdue + upcoming === 0) return;
  const parts = [];
  if (overdue) parts.push(`${overdue}개가 변경 기한을 지났습니다`);
  if (upcoming) parts.push(`${upcoming}개가 곧 변경 예정`);
  const body = parts.join(" · ");
  toast(`🗓 ${body}`, overdue ? "err" : "ok");
  notify("BoxPassword", body);
}

// ============================================================ list
async function refreshList() {
  try {
    const [es, gs] = await Promise.all([invoke("list_entries"), invoke("list_groups")]);
    entries = es; groups = gs;
  }
  catch (e) { toast(String(e), "err"); entries = []; groups = []; }
  renderGroupsNav();
  renderList();
}

function renderGroupsNav() {
  const nav = $("groups-nav");
  if (!groups.length) {
    nav.innerHTML = `<li class="empty-li">아직 없음</li>`;
    return;
  }
  nav.innerHTML = groups.map((g) => `
    <li data-filter="group:${g.id}">
      <span class="color-dot" style="background:${escapeHtml(g.color || '#888')}"></span>
      <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap">${escapeHtml(g.name)}</span>
      <span class="count">${g.entry_count}</span>
    </li>
  `).join("");
  // 현재 필터가 이 그룹이면 active 표시
  if (filter && filter.startsWith("group:")) {
    const cur = nav.querySelector(`li[data-filter="${filter}"]`);
    if (cur) cur.classList.add("active");
  }
}

function visibleEntries() {
  let arr = entries.slice();

  if (filter === "favorites") arr = arr.filter((e) => e.favorite);
  else if (filter === "recent") {
    arr.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
    arr = arr.slice(0, 30);
  } else if (filter && filter.startsWith("group:")) {
    const gid = parseInt(filter.split(":")[1], 10);
    arr = arr.filter((e) => e.group_id === gid);
  }

  if (sortMode === "updated") {
    arr.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  } else if (sortMode === "favorite") {
    arr.sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return a.title.localeCompare(b.title);
    });
  } else if (filter !== "recent") {
    arr.sort((a, b) => a.title.localeCompare(b.title));
  }

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    arr = arr.filter((e) =>
      (e.title || "").toLowerCase().includes(q) ||
      (e.username || "").toLowerCase().includes(q) ||
      (e.url || "").toLowerCase().includes(q));
  }
  return arr;
}

function setViewMode(mode) {
  viewMode = mode;
  const isHealth = mode === "health";
  const isTrash = mode === "trash";
  const panel = isHealth || isTrash;
  $("detail-empty").classList.toggle("hidden", panel || !!selectedId);
  $("detail-content").classList.toggle("hidden", panel || !selectedId);
  $("health-content").classList.toggle("hidden", !isHealth);
  $("trash-content").classList.toggle("hidden", !isTrash);
  document.querySelectorAll(".nav li").forEach((n) => n.classList.remove("active"));
  if (isHealth) $("health-btn")?.classList.add("active");
  else if (isTrash) $("trash-btn")?.classList.add("active");
  else {
    const filterLi = document.querySelector(`.nav li[data-filter="${filter}"]`);
    if (filterLi) filterLi.classList.add("active");
  }
}

function renderList() {
  const visible = visibleEntries();
  const totalCount = entries.length;
  const favCount = entries.filter((e) => e.favorite).length;
  $("count-all").textContent = totalCount;
  $("count-fav").textContent = favCount;
  $("vault-count").textContent = totalCount;
  $("vault-fav-count").textContent = favCount;
  const box = $("entries");
  box.innerHTML = "";
  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = entries.length === 0
      ? "아직 항목이 없습니다. + 버튼으로 첫 항목을 추가해 보세요."
      : "조건에 맞는 항목이 없습니다.";
    box.appendChild(empty);
    renderDetail(null);
    return;
  }
  if (!visible.find((e) => e.id === selectedId)) selectedId = visible[0].id;

  for (const e of visible) {
    const row = document.createElement("div");
    row.className = "item" + (e.id === selectedId ? " active" : "");
    row.dataset.id = e.id;
    const initial = (e.title || "?").trim().charAt(0).toUpperCase();
    row.innerHTML = `
      <div class="avatar">${escapeHtml(initial)}${e.favorite ? '<span class="star">★</span>' : ''}</div>
      <div style="min-width:0">
        <div class="title">${escapeHtml(e.title)}</div>
        <div class="sub">${escapeHtml(e.username || e.url || "—")}</div>
      </div>
      <div class="hover-actions">
        <button class="btn-icon" data-row-act="row-copy" data-row-id="${e.id}" title="패스워드 복사">${ICON_COPY}</button>
      </div>
    `;
    row.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-row-act]")) return; // hover-actions에 양보
      selectedId = e.id;
      setViewMode("entry");
      renderList();
    });
    box.appendChild(row);
  }
  renderDetail(visible.find((e) => e.id === selectedId) || null);
}

// 리스트 행 hover-actions 위임 핸들러 (선택 변경 없이 동작)
$("entries").addEventListener("click", async (e) => {
  const t = e.target.closest("[data-row-act]"); if (!t) return;
  e.stopPropagation();
  const act = t.dataset.rowAct;
  const id = t.dataset.rowId;
  try {
    if (act === "row-copy") {
      const sec = await invoke("copy_to_clipboard", { entryId: id, delayMs: prefs.clipboardMs });
      startClipboardPill(prefs.clipboardMs);
      toast(`복사됨 — ${sec}초 후 자동 클리어`, "ok");
    }
  } catch (err) { toast(String(err), "err"); }
});

// ============================================================ 건강 검진 대시보드
async function openHealth() {
  selectedId = null;
  document.querySelectorAll(".item.active").forEach((n) => n.classList.remove("active"));
  setViewMode("health");
  $("health-content").innerHTML = `<div class="health-empty">분석 중…</div>`;
  try {
    const r = await invoke("analyze_health");
    renderHealth(r);
  } catch (e) {
    $("health-content").innerHTML = `<div class="health-empty" style="color: var(--danger)">${escapeHtml(String(e))}</div>`;
  }
}

function renderHealth(r) {
  const score = r.avg_score || 0;
  const avgClass = score >= 3 ? "ok" : score >= 2 ? "warn" : "danger";
  const weakClass = r.weak.length === 0 ? "ok" : r.weak.length >= 3 ? "danger" : "warn";
  const reusedCount = r.reused_groups.reduce((s, g) => s + g.entries.length, 0);
  const reusedClass = reusedCount === 0 ? "ok" : "danger";
  const agedClass = r.aged.length === 0 ? "ok" : "warn";

  const rowHTML = (entryId, title, meta) => `
    <div class="health-row" data-jump="${escapeHtml(entryId)}">
      <span>${escapeHtml(title)}</span>
      <span class="meta">${escapeHtml(meta || "")}</span>
    </div>`;

  const weakSection = r.weak.length === 0
    ? `<div class="health-empty">약한 비밀번호가 없습니다. 👍</div>`
    : r.weak.map((w) => rowHTML(w.entry_id, w.title, `점수 ${w.score}/4`)).join("");

  const reusedSection = r.reused_groups.length === 0
    ? `<div class="health-empty">중복 사용된 비밀번호가 없습니다. 👍</div>`
    : r.reused_groups.map((g) => `
        <div class="reused-group">
          <div class="gh">그룹 ${g.group_id} · ${g.entries.length}개 항목이 같은 비밀번호를 사용</div>
          ${g.entries.map((e) => rowHTML(e.entry_id, e.title, "")).join("")}
        </div>`).join("");

  const agedSection = r.aged.length === 0
    ? `<div class="health-empty">1년 이상 변경 안 된 비밀번호가 없습니다.</div>`
    : r.aged.map((a) => rowHTML(a.entry_id, a.title, `${a.age_days}일 전 변경`)).join("");

  $("health-content").innerHTML = `
    <h2>Vault 건강 검진</h2>
    <p class="lead">잠금 해제된 상태에서만 분석합니다. 평문 비밀번호는 분석 직후 메모리에서 폐기됩니다.</p>

    <div class="stat-grid">
      <div class="stat">
        <div class="label">전체 항목</div>
        <div class="value">${r.total_entries}</div>
        <div class="sub">관리 중</div>
      </div>
      <div class="stat ${avgClass}">
        <div class="label">평균 강도</div>
        <div class="value">${score.toFixed(2)}</div>
        <div class="sub">/ 4.00 (zxcvbn)</div>
      </div>
      <div class="stat ${weakClass}">
        <div class="label">약한 비밀번호</div>
        <div class="value">${r.weak.length}</div>
        <div class="sub">점수 ≤ ${1}</div>
      </div>
      <div class="stat ${reusedClass}">
        <div class="label">중복 사용</div>
        <div class="value">${reusedCount}</div>
        <div class="sub">${r.reused_groups.length}개 그룹</div>
      </div>
    </div>

    <div class="health-section">
      <h3 class="${r.weak.length ? 'danger' : ''}">약한 비밀번호 <span class="chip">${r.weak.length}</span></h3>
      ${weakSection}
    </div>

    <div class="health-section">
      <h3 class="${r.reused_groups.length ? 'danger' : ''}">중복 사용된 비밀번호 <span class="chip">${r.reused_groups.length} 그룹</span></h3>
      ${reusedSection}
    </div>

    <div class="health-section">
      <h3 class="${r.aged.length ? 'warn' : ''}">오래된 비밀번호 (1년+) <span class="chip">${r.aged.length}</span></h3>
      ${agedSection}
    </div>
  `;

  // 항목 클릭 시 일반 보기로 이동
  $("health-content").onclick = (ev) => {
    const t = ev.target.closest("[data-jump]"); if (!t) return;
    selectedId = t.dataset.jump;
    setViewMode("entry");
    renderList();
  };
}

$("health-btn").addEventListener("click", openHealth);

// ============================================================ 변경 주기 계산
function entryRotationStatus(entry) {
  if (!entry || !entry.rotation_days) return { kind: "none" };
  const updated = new Date(entry.updated_at).getTime();
  if (!Number.isFinite(updated)) return { kind: "none" };
  const elapsed = Math.floor((Date.now() - updated) / 86400000);
  const remaining = entry.rotation_days - elapsed;
  if (remaining <= 0) return { kind: "overdue", days: -remaining };
  if (remaining <= 14) return { kind: "upcoming", days: remaining };
  return { kind: "ok", days: remaining };
}
function rotationBadgeHtml(entry) {
  const s = entryRotationStatus(entry);
  if (s.kind === "none") return "";
  const cls = s.kind === "overdue" ? "danger" : s.kind === "upcoming" ? "warn" : "";
  const icon = s.kind === "overdue" ? "⚠" : s.kind === "upcoming" ? "⏰" : "🗓";
  const label = s.kind === "overdue"
    ? `${s.days}일 지남 — 변경 필요`
    : s.kind === "upcoming"
      ? `${s.days}일 후 변경 권장`
      : `다음 변경까지 ${s.days}일`;
  return `<span class="group-pill" style="margin-left:8px ${cls ? `; color: var(--${cls})` : ''}" data-act="change-rotation" title="변경 주기 설정">${icon} ${escapeHtml(label)}</span>`;
}

// ============================================================ detail
const ICON_COPY = '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const ICON_EYE  = '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const ICON_EDIT = '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>';
const ICON_UNDO = '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/></svg>';

let currentEntry = null;
let versionsCache = [];

async function renderDetail(entry) {
  revealed = false; revealedValue = null;
  currentEntry = entry;
  const empty = $("detail-empty"), content = $("detail-content");
  if (!entry) { empty.classList.remove("hidden"); content.classList.add("hidden"); content.innerHTML = ""; return; }
  empty.classList.add("hidden"); content.classList.remove("hidden");

  const username = entry.username || "";
  const url = entry.url || "";
  const updated = entry.updated_at ? new Date(entry.updated_at).toLocaleString("ko-KR") : "-";

  content.innerHTML = `
    <div class="detail-head">
      <div class="meta">
        <h2>${escapeHtml(entry.title)}</h2>
        <div class="sub-title">
          v${entry.current_version} · 업데이트 ${escapeHtml(updated)}
          <span class="group-pill ${entry.group_id ? '' : 'empty'}" data-act="change-group" title="그룹 변경">
            ${entry.group_id
              ? `<span class="color-dot" style="background:${escapeHtml(entry.group_color || '#888')}"></span>${escapeHtml(entry.group_name || '')}`
              : '그룹 없음'}
          </span>
          ${rotationBadgeHtml(entry)}
        </div>
      </div>
      <div class="actions">
        <button class="btn-ghost" data-act="toggle-favorite" title="${entry.favorite ? '즐겨찾기 해제' : '즐겨찾기'}" style="${entry.favorite ? 'color: var(--warn); border-color: var(--warn)' : ''}">
          <svg class="icon-sm" viewBox="0 0 24 24" fill="${entry.favorite ? 'currentColor' : 'none'}" stroke="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
        </button>
        <button class="btn-ghost" data-act="edit-meta" title="제목 · 사용자명 · URL 수정">정보 수정</button>
        <button class="btn-ghost" data-act="change-password" title="패스워드 변경">${ICON_EDIT}<span style="margin-left:6px">변경</span></button>
        <button class="btn-ghost" data-act="delete-entry" title="항목 삭제" style="color: var(--danger); border-color: var(--line)">
          <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
          <span style="margin-left:6px">휴지통</span>
        </button>
      </div>
    </div>
    <div class="fields">
      <div class="field">
        <div class="label">사용자명</div>
        <div class="value ${username ? '' : 'empty'}" data-act="copy-username">${escapeHtml(username || "(없음)")}</div>
        <div class="actions">
          ${username ? `<button class="btn-icon" data-act="copy-username" title="복사">${ICON_COPY}</button>` : ''}
        </div>
      </div>
      <div class="field">
        <div class="label">패스워드</div>
        <div class="value mono" data-act="copy-secret" id="pw-value" title="클릭하면 클립보드로 복사 (자동 클리어)">${"•".repeat(12)}</div>
        <div class="actions">
          <button class="btn-icon" data-act="reveal-secret" id="reveal-btn" title="보기/숨기기">${ICON_EYE}</button>
          <button class="btn-icon" data-act="copy-secret" title="복사 (자동 클리어)">${ICON_COPY}</button>
        </div>
      </div>
      <div class="field">
        <div class="label">URL</div>
        <div class="value ${url ? 'link' : 'empty'}" data-act="${url ? 'open-url' : ''}">${escapeHtml(url || "(없음)")}</div>
        <div class="actions">
          ${url ? `<button class="btn-icon" data-act="copy-url" title="복사">${ICON_COPY}</button>` : ''}
        </div>
      </div>
    </div>

    <div class="section-h">2단계 인증 (TOTP)</div>
    <div class="totp-card" id="totp-card"></div>

    <div class="section-h">메모</div>
    <div class="notes-card">
      <textarea id="notes-edit" placeholder="(선택) 자유 메모 — 봉인된 상태로 저장됩니다"></textarea>
      <div class="row">
        <span class="saved-hint" id="notes-saved-hint"></span>
        <button class="btn-ghost" id="notes-save-btn" style="width: auto">저장</button>
      </div>
    </div>

    <div class="section-h">버전 이력</div>
    <div class="versions" id="versions-box">
      <div style="padding: 14px; color: var(--muted); font-size: 12px">불러오는 중…</div>
    </div>
  `;

  content.onclick = async (e) => {
    const t = e.target.closest("[data-act]"); if (!t) return;
    const act = t.dataset.act;
    const v = t.dataset.version ? parseInt(t.dataset.version, 10) : null;
    if (act === "copy-username" && username) {
      await copyText(username); toast("사용자명을 복사했습니다", "ok");
    } else if (act === "copy-url" && url) {
      await copyText(url); toast("URL을 복사했습니다", "ok");
    } else if (act === "copy-secret") {
      try {
        const sec = await invoke("copy_to_clipboard", { entryId: entry.id, delayMs: prefs.clipboardMs });
        startClipboardPill(prefs.clipboardMs);
        toast(`패스워드 복사됨 — ${sec}초 후 자동 클리어`, "ok");
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "toggle-favorite") {
      try {
        const next = !entry.favorite;
        await invoke("set_favorite", { entryId: entry.id, favorite: next });
        entry.favorite = next;
        await refreshList();
        toast(next ? `즐겨찾기에 추가` : `즐겨찾기 해제`, "ok");
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "reveal-secret") {
      try {
        if (!revealed) {
          revealedValue = await invoke("reveal_secret", { entryId: entry.id });
          $("pw-value").textContent = revealedValue;
        } else {
          $("pw-value").textContent = "•".repeat(12);
          revealedValue = null;
        }
        revealed = !revealed;
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "open-url" && url) {
      try { await invoke("open_url", { url }); } catch (e) { toast(String(e), "err"); }
    } else if (act === "change-rotation") {
      const cur = entry.rotation_days || "";
      let html = `<select id="cr-select" style="width:100%;background:var(--panel-2);border:1px solid var(--line);color:var(--fg);padding:8px 10px;border-radius:7px;font:inherit">`;
      for (const opt of [["", "사용 안 함"], ["30","30일"], ["60","60일"], ["90","90일"], ["180","180일"], ["365","1년"]]) {
        html += `<option value="${opt[0]}" ${String(cur) === opt[0] ? 'selected' : ''}>${opt[1]}</option>`;
      }
      html += `</select>`;
      const ok = await showDialog({ title: "변경 주기", bodyHtml: html, primaryLabel: "적용", secondaryLabel: "취소" });
      if (!ok) return;
      const v = $("cr-select").value;
      try {
        await invoke("set_rotation_days", { entryId: entry.id, days: v ? parseInt(v, 10) : null });
        toast("변경 주기가 갱신되었습니다", "ok");
        await refreshList();
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "change-password") {
      openChangeModal();
    } else if (act === "change-group") {
      let html = `<select id="cg-select" style="width:100%;background:var(--panel-2);border:1px solid var(--line);color:var(--fg);padding:8px 10px;border-radius:7px;font:inherit">`;
      html += `<option value="">그룹 없음</option>`;
      for (const g of groups) {
        html += `<option value="${g.id}" ${entry.group_id === g.id ? 'selected' : ''}>${escapeHtml(g.name)}</option>`;
      }
      html += `</select>`;
      html += `<p style="margin: 8px 0 0; color: var(--muted); font-size: 11px">사이드바 '관리'에서 새 그룹을 만들 수 있습니다.</p>`;
      const ok = await showDialog({ title: "그룹 변경", bodyHtml: html, primaryLabel: "적용", secondaryLabel: "취소" });
      if (!ok) return;
      const val = $("cg-select").value;
      const newGroupId = val ? parseInt(val, 10) : null;
      try {
        await invoke("assign_entry_group", { entryId: entry.id, groupId: newGroupId });
        toast("그룹이 변경되었습니다", "ok");
        await refreshList();
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "setup-totp") {
      openTotpModal();
    } else if (act === "remove-totp") {
      const ok = await showDialog({
        title: "TOTP 제거",
        bodyText: "이 항목의 TOTP 시드를 제거합니다. 이후엔 코드를 생성할 수 없습니다.",
        primaryLabel: "제거",
        secondaryLabel: "취소",
      });
      if (!ok) return;
      try {
        await invoke("clear_entry_totp", { entryId: entry.id });
        entry.has_totp = false;
        stopTotpUpdates();
        renderTotpEmptyCard();
        await refreshList();
        toast("TOTP가 제거되었습니다", "ok");
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "copy-totp") {
      try {
        const r = await invoke("entry_totp_code", { entryId: entry.id });
        if (r && r.code) {
          await copyText(r.code);
          toast(`OTP 복사됨 — ${r.remaining_seconds}초 남음`, "ok");
        }
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "edit-meta") {
      const ok = await showDialog({
        title: "정보 수정",
        bodyHtml: `<label style="display:block;font-size:12px;color:var(--muted);margin:0 0 6px">제목 *</label>
                   <input id="em-title" style="width:100%" value="${escapeHtml(entry.title)}" />
                   <label style="display:block;font-size:12px;color:var(--muted);margin:12px 0 6px">사용자명</label>
                   <input id="em-username" style="width:100%" value="${escapeHtml(username)}" />
                   <label style="display:block;font-size:12px;color:var(--muted);margin:12px 0 6px">URL</label>
                   <input id="em-url" style="width:100%" value="${escapeHtml(url)}" placeholder="https://" />
                   <p style="margin: 10px 0 0; color: var(--muted); font-size: 11px">비밀번호는 「변경」에서 바꿉니다(이전 값이 버전으로 남음).</p>`,
        primaryLabel: "저장",
        secondaryLabel: "취소",
      });
      if (!ok) return;
      const title = $("em-title").value.trim();
      if (!title) { toast("제목을 입력하세요", "err"); return; }
      try {
        await invoke("update_entry_meta", {
          entryId: entry.id,
          title,
          username: $("em-username").value.trim() || null,
          url: $("em-url").value.trim() || null,
        });
        toast("저장했습니다", "ok");
        await refreshList();
      } catch (err) { toast(String(err), "err"); }
    } else if (act === "delete-entry") {
      const ok = await showDialog({
        title: "휴지통으로 이동",
        bodyHtml: `<p style="margin: 0"><b>${escapeHtml(entry.title)}</b> 을(를) 휴지통으로 옮깁니다.</p>
                   <p style="margin: 8px 0 0; color: var(--muted); font-size: 12px">휴지통에서 복원할 수 있고, 보관 기간(설정)이 지나면 버전 이력과 함께 영구 삭제됩니다.</p>`,
        primaryLabel: "휴지통으로",
        secondaryLabel: "취소",
        primaryClass: "btn-primary",
      });
      if (!ok) return;
      try {
        await invoke("delete_entry", { entryId: entry.id });
        toast(`"${entry.title}" 휴지통으로 옮김`, "ok");
        selectedId = null;
        await refreshList();
      } catch (err) { toast(String(err), "err"); }
    }
    // v-* 액션은 document 레벨에서 별도 처리합니다 (renderDetail의 innerHTML 갱신 영향 없음).
  };

  loadVersions(entry.id);
  loadNotes(entry.id);
  startTotpUpdates(entry);
}

// ============================================================ 노트 / TOTP
let totpInterval = null;
function stopTotpUpdates() {
  if (totpInterval) { clearInterval(totpInterval); totpInterval = null; }
}

function renderTotpEmptyCard() {
  const box = $("totp-card");
  if (!box) return;
  box.innerHTML = `
    <div class="totp-empty">2단계 인증 시드가 설정되지 않았습니다.</div>
    <div style="margin-top: 10px"><button class="btn-ghost" data-act="setup-totp">+ TOTP 추가</button></div>
  `;
}

function renderTotpActiveCard(code, remaining, period) {
  const box = $("totp-card");
  if (!box) return;
  const pct = Math.max(0, Math.round((remaining / period) * 100));
  const formatted = code ? code.slice(0, 3) + " " + code.slice(3) : "— — —";
  box.innerHTML = `
    <div class="totp-row">
      <div>
        <div class="totp-code" data-act="copy-totp" title="클릭하여 복사">${escapeHtml(formatted)}</div>
        <div class="totp-meta">${remaining}초 남음 · 6자리</div>
      </div>
      <div></div>
      <div class="totp-actions">
        <div class="totp-ring" style="--pct: ${pct}"><span>${remaining}</span></div>
        <button class="btn-icon" data-act="copy-totp" title="복사">${ICON_COPY}</button>
        <button class="btn-icon" data-act="setup-totp" title="변경">${ICON_EDIT}</button>
        <button class="btn-icon" data-act="remove-totp" title="제거" style="color: var(--danger)">
          <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
    </div>
  `;
}

async function startTotpUpdates(entry) {
  stopTotpUpdates();
  if (!entry || !entry.has_totp) { renderTotpEmptyCard(); return; }
  async function tick() {
    if (!currentEntry || currentEntry.id !== entry.id) { stopTotpUpdates(); return; }
    try {
      const r = await invoke("entry_totp_code", { entryId: entry.id });
      if (!r) { renderTotpEmptyCard(); stopTotpUpdates(); return; }
      renderTotpActiveCard(r.code, r.remaining_seconds, r.period);
    } catch (e) {
      stopTotpUpdates();
      $("totp-card").innerHTML = `<div class="totp-empty" style="color: var(--danger)">${escapeHtml(String(e))}</div>`;
    }
  }
  await tick();
  totpInterval = setInterval(tick, 1000);
}

async function loadNotes(entryId) {
  try {
    const n = await invoke("get_entry_notes", { entryId });
    const ta = $("notes-edit");
    if (ta) { ta.value = n || ""; }
    const hint = $("notes-saved-hint");
    if (hint) hint.textContent = "";
  } catch (e) {
    const ta = $("notes-edit");
    if (ta) ta.value = "";
  }
}

// ============================================================ 자체 다이얼로그 (window.prompt/confirm 대체)
function showDialog({ title, bodyHtml, bodyText, primaryLabel, secondaryLabel, primaryClass, tertiaryLabel }) {
  return new Promise((resolve) => {
    $("dialog-title").textContent = title || "";
    $("dialog-body").innerHTML = bodyHtml
      ? bodyHtml
      : (bodyText ? `<p style="margin: 0">${escapeHtml(bodyText)}</p>` : "");
    const footer = $("dialog-footer");
    footer.innerHTML = "";
    const close = (value) => {
      $("modal-dialog").classList.remove("show");
      resolve(value);
    };
    if (tertiaryLabel) {
      const t = document.createElement("button");
      t.className = "btn-ghost";
      t.style.marginRight = "auto";
      t.textContent = tertiaryLabel;
      t.onclick = () => close("tertiary");
      footer.appendChild(t);
    }
    if (secondaryLabel) {
      const c = document.createElement("button");
      c.className = "btn-ghost";
      c.textContent = secondaryLabel;
      c.onclick = () => close(false);
      footer.appendChild(c);
    }
    if (primaryLabel) {
      const p = document.createElement("button");
      p.className = primaryClass || "btn-primary";
      p.style.width = "auto";
      p.textContent = primaryLabel;
      p.onclick = () => close(true);
      footer.appendChild(p);
    }
    const onBackdrop = (e) => {
      if (e.target === $("modal-dialog")) close(false);
    };
    $("modal-dialog").onclick = onBackdrop;
    $("modal-dialog").classList.add("show");
  });
}

// v-* (버전 행 액션) 전용 위임 핸들러. document 레벨에 한 번만 설치.
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const act = t.dataset.act;
  if (!act || !act.startsWith("v-")) return;
  if (!currentEntry) { toast("선택된 항목이 없습니다", "err"); return; }
  const v = t.dataset.version ? parseInt(t.dataset.version, 10) : null;
  if (v == null) { toast("버전 번호 누락", "err"); return; }
  const entryId = currentEntry.id;
  try {
    if (act === "v-copy") {
      const sec = await invoke("reveal_version_secret", { entryId, version: v });
      await copyText(sec);
      toast(`v${v} 복사됨 (클립보드)`, "ok");
    } else if (act === "v-reveal") {
      const sec = await invoke("reveal_version_secret", { entryId, version: v });
      await showDialog({
        title: `v${v} 패스워드`,
        bodyHtml: `
          <div style="font-family: ui-monospace, Menlo, monospace; padding: 12px; background: var(--panel-2); border-radius: 8px; word-break: break-all; font-size: 13px">${escapeHtml(sec)}</div>
          <p style="color: var(--muted); font-size: 11px; margin-top: 10px">'복사'를 누르면 클립보드에 들어가고 30초 뒤 자동 클리어됩니다.</p>
        `,
        primaryLabel: "복사",
        secondaryLabel: "닫기",
        primaryClass: "btn-primary",
      }).then(async (ok) => {
        if (ok) {
          await copyText(sec);
          toast(`v${v} 복사됨 (클립보드)`, "ok");
        }
      });
    } else if (act === "v-restore") {
      const ok = await showDialog({
        title: "버전 복원",
        bodyText: `v${v}의 비밀로 되돌립니다. 현재 값은 그대로 이력에 남고, v${v}의 비밀이 새 버전으로 기록됩니다.`,
        primaryLabel: "복원",
        secondaryLabel: "취소",
      });
      if (!ok) return;
      const newV = await invoke("restore_version", { entryId, version: v });
      toast(`v${v} → v${newV}으로 복원되었습니다`, "ok");
      await refreshList();
      await loadVersions(entryId);
    }
  } catch (err) { toast(String(err), "err"); }
});

async function loadVersions(entryId) {
  const box = $("versions-box");
  try {
    versionsCache = await invoke("list_versions", { entryId: entryId });
  } catch (e) {
    box.innerHTML = `<div style="padding: 14px; color: var(--danger); font-size: 12px">${escapeHtml(String(e))}</div>`;
    return;
  }
  if (!versionsCache.length) {
    box.innerHTML = `<div style="padding: 14px; color: var(--muted); font-size: 12px">버전이 없습니다.</div>`;
    return;
  }
  box.innerHTML = versionsCache.map((v) => {
    const dt = v.created_at ? new Date(v.created_at).toLocaleString("ko-KR") : "-";
    const reason = v.reason ? escapeHtml(v.reason) : '<span style="color: var(--muted-2)">(사유 없음)</span>';
    const cur = v.is_current ? '<span class="badge-cur">현재</span>' : '';
    const restoreBtn = v.is_current ? '' :
      `<button class="btn-icon" data-act="v-restore" data-version="${v.version}" title="이 버전으로 복원">${ICON_UNDO}</button>`;
    return `
      <div class="version ${v.is_current ? 'current' : ''}">
        <div class="v-tag">v${v.version}${cur}</div>
        <div>
          <div class="v-meta">${escapeHtml(dt)}</div>
          <div class="v-reason">${reason}</div>
        </div>
        <div class="actions">
          <button class="btn-icon" data-act="v-reveal" data-version="${v.version}" title="보기">${ICON_EYE}</button>
          <button class="btn-icon" data-act="v-copy"  data-version="${v.version}" title="클립보드 복사">${ICON_COPY}</button>
          ${restoreBtn}
        </div>
      </div>
    `;
  }).join("");
}


// ============================================================ 그룹 관리 모달
const gModal = $("modal-groups");
function renderPalette() {
  const wrap = $("g-palette");
  wrap.innerHTML = GROUP_COLORS.map((c, i) =>
    `<button type="button" class="swatch ${c === pickedGroupColor ? 'active' : ''}" data-color="${c}" style="background:${c}"></button>`
  ).join("");
  wrap.querySelectorAll(".swatch").forEach((btn) => {
    btn.addEventListener("click", () => {
      pickedGroupColor = btn.dataset.color;
      wrap.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("active", s.dataset.color === pickedGroupColor));
    });
  });
}
function renderGroupsList() {
  const box = $("g-list");
  if (!groups.length) {
    box.innerHTML = `<div style="color: var(--muted); font-size: 12px; padding: 6px 0">아직 생성된 그룹이 없습니다.</div>`;
    return;
  }
  box.innerHTML = groups.map((g) => `
    <div class="group-row" data-gid="${g.id}">
      <span class="color-dot" style="background:${escapeHtml(g.color || '#888')}"></span>
      <span class="gname">${escapeHtml(g.name)}</span>
      <span class="gcount">${g.entry_count}개</span>
      <button class="btn-icon" data-act="g-recolor" title="색상 변경">
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2a10 10 0 1 0 0 20 4 4 0 0 0 0-8 2 2 0 0 1 0-4h2a8 8 0 0 0-2-8z"/></svg>
      </button>
      <button class="btn-icon" data-act="g-rename" title="이름 변경">
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
      </button>
      <button class="btn-icon" data-act="g-delete" title="삭제" style="color: var(--danger)">
        <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
      </button>
    </div>
  `).join("");
}

function openGroupsModal() {
  $("g-name").value = "";
  $("g-msg").textContent = ""; $("g-msg").className = "msg";
  renderPalette();
  renderGroupsList();
  gModal.classList.add("show");
  setTimeout(() => $("g-name").focus(), 50);
}
function closeGroupsModal() { gModal.classList.remove("show"); }
$("group-mgr-btn").addEventListener("click", openGroupsModal);
$("g-cancel").addEventListener("click", closeGroupsModal);
gModal.addEventListener("click", (e) => { if (e.target === gModal) closeGroupsModal(); });

$("g-add").addEventListener("click", async () => {
  const name = $("g-name").value.trim();
  const m = $("g-msg"); m.textContent = ""; m.className = "msg";
  if (!name) { setMsgErr(m, "그룹 이름을 입력해 주세요."); return; }
  try {
    await invoke("create_group", { name, color: pickedGroupColor });
    $("g-name").value = "";
    await refreshList();
    renderGroupsList();
    toast(`그룹 "${name}" 추가됨`, "ok");
  } catch (e) { setMsgErr(m, String(e)); }
});
$("g-name").addEventListener("keydown", (e) => { if (e.key === "Enter") $("g-add").click(); });

// g-list 위임: 이름 변경 / 색상 변경 / 삭제
$("g-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]"); if (!btn) return;
  const row = btn.closest(".group-row");
  const gid = parseInt(row.dataset.gid, 10);
  const group = groups.find((g) => g.id === gid);
  if (!group) return;
  const act = btn.dataset.act;
  if (act === "g-rename") {
    const span = row.querySelector(".gname");
    const original = group.name;
    span.contentEditable = "true";
    span.focus();
    const range = document.createRange();
    range.selectNodeContents(span);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    const finish = async (commit) => {
      span.contentEditable = "false";
      span.onblur = null; span.onkeydown = null;
      const newName = span.textContent.trim();
      if (commit && newName && newName !== original) {
        try {
          await invoke("rename_group", { groupId: gid, name: newName });
          toast(`이름 변경: ${original} → ${newName}`, "ok");
          await refreshList();
          renderGroupsList();
        } catch (err) { toast(String(err), "err"); span.textContent = original; }
      } else {
        span.textContent = original;
      }
    };
    span.onblur = () => finish(true);
    span.onkeydown = (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
      if (ev.key === "Escape") { finish(false); }
    };
  } else if (act === "g-delete") {
    const ok = await showDialog({
      title: "그룹 삭제",
      bodyText: `"${group.name}" 그룹을 삭제합니다. 안에 있던 ${group.entry_count}개 항목은 미분류로 이동합니다.`,
      primaryLabel: "삭제",
      secondaryLabel: "취소",
    });
    if (!ok) return;
    try {
      await invoke("delete_group", { groupId: gid });
      // 현재 보고 있던 그룹 필터가 삭제됐다면 전체로 되돌림
      if (filter === `group:${gid}`) filter = "all";
      await refreshList();
      renderGroupsList();
      toast(`그룹 삭제됨`, "ok");
    } catch (err) { toast(String(err), "err"); }
  } else if (act === "g-recolor") {
    // 다음 색으로 순환
    const idx = GROUP_COLORS.indexOf(group.color);
    const next = GROUP_COLORS[(idx + 1 + GROUP_COLORS.length) % GROUP_COLORS.length];
    try {
      await invoke("set_group_color", { groupId: gid, color: next });
      await refreshList();
      renderGroupsList();
    } catch (err) { toast(String(err), "err"); }
  }
});

// ============================================================ 백업 / 복구
let backupMode = "export"; // 'export' | 'import'
const bkModal = $("modal-backup");
function openBackupModal(mode) {
  backupMode = mode;
  $("bk-pw").value = "";
  $("bk-msg").textContent = ""; $("bk-msg").className = "msg";
  if (mode === "export") {
    $("bk-title").textContent = "백업 내보내기";
    $("bk-desc").innerHTML = `마스터 비밀번호로 봉인된 <code>.bpvault</code> 파일을 만듭니다. 비밀번호 외에는 어떤 정보도 평문으로 노출되지 않습니다.`;
    $("bk-go").textContent = "내보내기";
  } else {
    $("bk-title").textContent = "백업에서 복구";
    $("bk-desc").innerHTML = `선택한 <code>.bpvault</code> 파일의 비밀번호를 입력하세요. 자동 백업 · 업데이트 전 백업은 <b>그 백업을 만든 시점의 마스터 비밀번호</b>입니다. 현재 Vault 파일은 자동으로 <code>.bak</code> 으로 보존됩니다.`;
    $("bk-go").textContent = "복구";
  }
  bkModal.classList.add("show");
  setTimeout(() => $("bk-pw").focus(), 50);
}
function closeBackupModal() { bkModal.classList.remove("show"); }
$("bk-cancel").addEventListener("click", closeBackupModal);
bkModal.addEventListener("click", (e) => { if (e.target === bkModal) closeBackupModal(); });
$("bk-pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("bk-go").click(); });

$("backup-btn").addEventListener("click", () => openBackupModal("export"));
$("restore-btn").addEventListener("click", () => openBackupModal("import"));

// ============================================================ CSV 가져오기
const csvModal = $("modal-csv");
function openCsvModal() {
  $("csv-input").value = "";
  $("csv-msg").textContent = ""; $("csv-msg").className = "msg";
  csvModal.classList.add("show");
  setTimeout(() => $("csv-input").focus(), 50);
}
$("csv-btn").addEventListener("click", openCsvModal);
$("csv-cancel").addEventListener("click", () => csvModal.classList.remove("show"));
csvModal.addEventListener("click", (e) => { if (e.target === csvModal) csvModal.classList.remove("show"); });
$("csv-go").addEventListener("click", async () => {
  const text = $("csv-input").value;
  const m = $("csv-msg"); m.textContent = ""; m.className = "msg";
  if (!text.trim()) return setMsgErr(m, "CSV 내용을 붙여 넣어 주세요.");
  m.textContent = "가져오는 중…";
  try {
    const r = await invoke("import_csv", { csvText: text });
    csvModal.classList.remove("show");
    const groupNote = r.created_groups ? ` · 새 그룹 ${r.created_groups}` : "";
    let body = `${r.imported}개 추가${groupNote}` +
               (r.duplicates ? ` · 중복 ${r.duplicates} 건너뜀` : "") +
               (r.skipped ? ` · 오류로 건너뜀 ${r.skipped}` : "");
    if (r.errors && r.errors.length) {
      console.warn("CSV import errors:", r.errors);
      body += ` (오류 ${r.errors.length}건은 콘솔 참고)`;
    }
    toast(body, "ok");
    notify("BoxPassword", body);
    await refreshList();
  } catch (e) { setMsgErr(m, String(e)); }
});

// ============================================================ 휴지통
async function openTrash() {
  setViewMode("trash");
  const box = $("trash-content");
  box.innerHTML = `<div class="health-empty">불러오는 중…</div>`;
  let items = [];
  try { items = await invoke("list_trash"); }
  catch (e) {
    box.innerHTML = `<div class="health-empty" style="color: var(--danger)">${escapeHtml(String(e))}</div>`;
    return;
  }
  $("count-trash").textContent = items.length ? items.length : "";
  const rows = items.map((t) => `
    <div class="health-row" style="cursor: default">
      <span>${escapeHtml(t.title)}</span>
      <span class="meta">${escapeHtml(t.username || t.url || "")} · ${escapeHtml(new Date(t.deleted_at).toLocaleString("ko-KR"))}</span>
      <button class="btn-tiny" data-trash-restore="${escapeHtml(t.id)}">복원</button>
      <button class="btn-tiny" data-trash-purge="${escapeHtml(t.id)}" style="color: var(--danger)">영구 삭제</button>
    </div>`).join("");
  box.innerHTML = `
    <div class="health-section">
      <h3>휴지통 <span class="chip">${items.length}</span>
        ${items.length ? `<button class="btn-tiny" id="trash-empty" style="margin-left:auto; color: var(--danger)">비우기</button>` : ""}
      </h3>
      ${items.length ? rows : `<div class="health-empty">휴지통이 비어 있습니다.</div>`}
      <div class="health-empty">보관 기간이 지난 항목은 잠금 해제 때 자동으로 영구 삭제됩니다(설정에서 변경).</div>
    </div>`;
  box.onclick = async (ev) => {
    const r = ev.target.closest("[data-trash-restore]");
    const p = ev.target.closest("[data-trash-purge]");
    const all = ev.target.closest("#trash-empty");
    try {
      if (r) {
        await invoke("restore_entry", { entryId: r.dataset.trashRestore });
        toast("복원했습니다", "ok");
        await refreshList();
        await openTrash();
      } else if (p) {
        const ok = await showDialog({
          title: "영구 삭제",
          bodyText: "버전 이력을 포함해 영구 삭제합니다. 되돌릴 수 없습니다.",
          primaryLabel: "영구 삭제", secondaryLabel: "취소",
        });
        if (!ok) return;
        await invoke("purge_entry", { entryId: p.dataset.trashPurge });
        toast("영구 삭제했습니다", "ok");
        await openTrash();
      } else if (all) {
        const ok = await showDialog({
          title: "휴지통 비우기",
          bodyText: `휴지통의 ${items.length}개 항목을 버전 이력과 함께 영구 삭제합니다. 되돌릴 수 없습니다.`,
          primaryLabel: "비우기", secondaryLabel: "취소",
        });
        if (!ok) return;
        const n = await invoke("empty_trash");
        toast(`${n}개 영구 삭제`, "ok");
        await openTrash();
      }
    } catch (e) { toast(String(e), "err"); }
  };
}
$("trash-btn").addEventListener("click", openTrash);
$("error-restore").addEventListener("click", () => openBackupModal("import"));

// ============================================================ 앱 설정(백엔드 저장) — 자동 백업 · 휴지통 · 업데이트
let appSettings = null;
function fmtTime(iso) {
  if (!iso) return "없음";
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString("ko-KR") : "없음";
}
function selectValue(sel, value) {
  if (![...sel.options].some((o) => o.value === String(value))) {
    const o = document.createElement("option");
    o.value = String(value); o.textContent = String(value);
    sel.appendChild(o);
  }
  sel.value = String(value);
}
function renderAppSettings(v) {
  appSettings = v;
  $("set-backup-auto").checked = !!v.backup_auto;
  selectValue($("set-backup-interval"), v.backup_interval_days);
  selectValue($("set-backup-keep"), v.backup_keep);
  selectValue($("set-trash-days"), v.trash_retention_days);
  $("set-backup-dir").textContent = v.backup_dir_effective;
  $("set-backup-last").textContent = fmtTime(v.backup_last_at);
  $("set-update-auto").checked = !!v.update_auto_check;
}
async function loadAppSettings() {
  try { renderAppSettings(await invoke("get_settings")); }
  catch (e) { console.error("[BoxPassword] get_settings failed:", e); }
}
async function saveAppSettings(patch, okText) {
  if (!appSettings) return;
  const next = {
    update_auto_check: appSettings.update_auto_check,
    update_skip_version: appSettings.update_skip_version ?? null,
    backup_auto: appSettings.backup_auto,
    backup_dir: appSettings.backup_dir ?? null,
    backup_interval_days: appSettings.backup_interval_days,
    backup_keep: appSettings.backup_keep,
    backup_last_at: appSettings.backup_last_at ?? null,
    trash_retention_days: appSettings.trash_retention_days,
    ...patch,
  };
  const m = $("set-msg");
  try {
    renderAppSettings(await invoke("set_settings", { settings: next }));
    if (okText) { m.textContent = okText; m.className = "msg ok"; }
  } catch (e) { m.textContent = String(e); m.className = "msg err"; }
}
$("set-backup-auto").addEventListener("change", (e) =>
  saveAppSettings({ backup_auto: e.target.checked }, e.target.checked ? "자동 백업: 켬" : "자동 백업: 끔"));
$("set-backup-interval").addEventListener("change", (e) =>
  saveAppSettings({ backup_interval_days: parseInt(e.target.value, 10) }, "자동 백업 주기를 바꿨습니다"));
$("set-backup-keep").addEventListener("change", (e) =>
  saveAppSettings({ backup_keep: parseInt(e.target.value, 10) }, "보관 개수를 바꿨습니다(다음 백업 때 정리)"));
$("set-trash-days").addEventListener("change", (e) =>
  saveAppSettings({ trash_retention_days: parseInt(e.target.value, 10) }, "휴지통 보관 기간을 바꿨습니다"));
$("set-update-auto").addEventListener("change", (e) =>
  saveAppSettings({ update_auto_check: e.target.checked }, e.target.checked ? "업데이트 자동 확인: 켬" : "업데이트 자동 확인: 끔"));
$("set-backup-pick").addEventListener("click", async () => {
  try {
    const dir = await invoke("pick_backup_dir");
    if (dir) await saveAppSettings({ backup_dir: dir }, "백업 폴더를 바꿨습니다");
  } catch (e) { toast(String(e), "err"); }
});
$("set-backup-reset").addEventListener("click", () =>
  saveAppSettings({ backup_dir: null }, "기본 백업 폴더로 되돌렸습니다"));
$("set-backup-open").addEventListener("click", async () => {
  try { await invoke("open_backup_dir"); } catch (e) { toast(String(e), "err"); }
});
$("set-backup-now").addEventListener("click", async () => {
  const m = $("set-msg");
  m.textContent = "백업 중…"; m.className = "msg";
  try {
    const r = await invoke("backup_now");
    m.textContent = `백업했습니다: ${r.path}`; m.className = "msg ok";
    await loadAppSettings();
  } catch (e) { m.textContent = String(e); m.className = "msg err"; }
});

// ============================================================ 업데이트
let lastUpdateInfo = null;
let shownUpdateVersion = null;

function updateNotesHtml(info) {
  const notes = (info.notes || "").trim();
  if (!notes) return "";
  return `<div style="margin-top: 10px; max-height: 220px; overflow-y: auto; white-space: pre-wrap; font-size: 12px; color: var(--fg-dim); background: var(--panel-2); border: 1px solid var(--line); border-radius: 7px; padding: 10px 12px">${escapeHtml(notes)}</div>`;
}

async function showUpdateDialog(info) {
  const res = await showDialog({
    title: `새 버전 ${info.version}`,
    bodyHtml: `<p style="margin: 0">현재 v${escapeHtml(info.current_version)} → <b>v${escapeHtml(info.version)}</b></p>
      ${updateNotesHtml(info)}
      <p style="margin: 10px 0 0; color: var(--muted); font-size: 11px">
        설치 전에 Vault 백업을 자동으로 만들고(백업 폴더, <code>pre-${escapeHtml(info.version)}</code>), 잠근 뒤 설치 · 재시작합니다.
        macOS 에서 업데이트 후 키체인 접근 확인 창이 뜨면 「항상 허용」을 누르세요(자동 잠금 해제가 꺼졌다면 설정에서 다시 켜면 됩니다).
      </p>`,
    primaryLabel: "지금 설치",
    secondaryLabel: "나중에",
    tertiaryLabel: "이 버전 건너뛰기",
  });
  if (res === "tertiary") {
    try {
      await invoke("update_skip", { version: info.version });
      toast(`v${info.version} 알림을 건너뜁니다(설정에서 직접 확인하면 다시 보입니다)`, "ok");
    } catch (e) { toast(String(e), "err"); }
    return;
  }
  if (res !== true) return;
  installUpdate(info);
}

async function installUpdate(info) {
  showDialog({
    title: `v${info.version} 설치 중`,
    bodyHtml: `<p style="margin: 0" id="upd-progress">다운로드 준비 중…</p>
      <p style="margin: 8px 0 0; color: var(--muted); font-size: 11px">끝나면 앱이 다시 시작됩니다. Windows 는 설치 창이 잠깐 보입니다.</p>`,
  });
  try {
    await invoke("update_install");
  } catch (e) {
    $("modal-dialog").classList.remove("show");
    await showDialog({ title: "업데이트를 설치하지 못했습니다", bodyText: String(e), primaryLabel: "확인" });
  }
}

async function checkForUpdate(showResult) {
  const st = $("set-update-state");
  if (st) st.textContent = "확인 중…";
  try {
    const info = await invoke("update_check");
    lastUpdateInfo = info;
    if (info.available) {
      if (st) st.textContent = `새 버전 ${info.version} 있음`;
      shownUpdateVersion = info.version;
      showUpdateDialog(info);
    } else {
      if (st) st.textContent = "최신 버전입니다";
      if (showResult) toast("최신 버전입니다", "ok");
    }
  } catch (e) {
    if (st) st.textContent = "확인 실패";
    if (showResult) toast(String(e), "err");
  }
}
$("set-update-check").addEventListener("click", () => checkForUpdate(true));
$("error-update").addEventListener("click", () => checkForUpdate(true));

// ============================================================ 자동 잠금
const PREFS_KEY = "boxpassword.prefs.v1";
const DEFAULT_PREFS = {
  autoLockMs: 5 * 60 * 1000,
  lockOnBlur: false,
  lockOnSleep: true,
  notifications: true,
  clipboardMs: 30_000,
};

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const p = JSON.parse(raw);
    return {
      autoLockMs: Number.isFinite(p.autoLockMs) ? p.autoLockMs : DEFAULT_PREFS.autoLockMs,
      lockOnBlur: !!p.lockOnBlur,
      lockOnSleep: p.lockOnSleep !== undefined ? !!p.lockOnSleep : DEFAULT_PREFS.lockOnSleep,
      notifications: p.notifications !== undefined ? !!p.notifications : DEFAULT_PREFS.notifications,
      clipboardMs: Number.isFinite(p.clipboardMs) && p.clipboardMs >= 1000
        ? p.clipboardMs
        : DEFAULT_PREFS.clipboardMs,
    };
  } catch { return { ...DEFAULT_PREFS }; }
}
function savePrefs(p) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch (e) {
    console.error("[BoxPassword] savePrefs failed:", e);
    toast("설정 저장 실패: " + (e?.message || e), "err");
  }
}
let prefs = loadPrefs();

let lastActivityAt = Date.now();

function isUnlockedView() {
  return !$("view-unlocked").classList.contains("hidden");
}

// 비활동 · 슬립 잠금은 백엔드 감시 스레드가 판단합니다(창이 숨겨져 웹뷰 타이머가 멈춰도 동작).
// UI 는 정책을 넘기고, 활동을 알리고, 카운트다운만 그립니다.
function pushLockPolicy() {
  invoke("set_lock_policy", {
    policy: { auto_lock_ms: prefs.autoLockMs || 0, lock_on_sleep: !!prefs.lockOnSleep },
  }).catch(() => {});
  lastActivityAt = Date.now();
}
// 호환용 이름 — 기존 호출부(잠금 해제 직후 등)에서 카운트다운을 다시 시작합니다.
function scheduleAutoLock() { lastActivityAt = Date.now(); }
function clearInactivityTimer() {}

function closeAllModals() {
  ["modal-new", "modal-change", "modal-backup", "modal-dialog", "modal-settings"]
    .forEach((id) => $(id)?.classList.remove("show"));
}

async function triggerAutoLock() {
  if (!isUnlockedView()) return;
  try {
    await invoke("lock_vault");
    selectedId = null;
    closeAllModals();
    toast("잠금되었습니다", "ok");
    await refreshStatus();
  } catch (e) { toast("잠금 실패: " + e, "err"); }
}

let lastActivitySentAt = 0;
function noteActivity() {
  lastActivityAt = Date.now();
  if (!isUnlockedView()) return;
  // 백엔드 알림은 5초에 한 번만.
  if (lastActivityAt - lastActivitySentAt >= 5000) {
    lastActivitySentAt = lastActivityAt;
    invoke("note_activity").catch(() => {});
  }
}

// 사용자 활동 이벤트들 — passive로 등록해 스크롤 성능 영향 없음.
["mousemove", "mousedown", "keydown", "wheel", "touchstart", "click"].forEach((ev) => {
  document.addEventListener(ev, noteActivity, { passive: true });
});

// 창 포커스 잃을 때 옵션 동작
window.addEventListener("blur", () => {
  if (prefs.lockOnBlur && isUnlockedView()) triggerAutoLock();
});
// 다시 포커스 받으면 타이머 재시작
window.addEventListener("focus", () => { lastActivitySentAt = 0; noteActivity(); });

// ============================================================ 설정 모달
const setModal = $("modal-settings");
async function openSettings() {
  // 모달 열 때마다 디스크에서 최신 prefs 재로딩 — 다른 세션/창에서의 변경 반영.
  prefs = loadPrefs();
  $("set-autolock").value = String(prefs.autoLockMs);
  $("set-lockonblur").checked = prefs.lockOnBlur;
  $("set-locksleep").checked = prefs.lockOnSleep;
  $("set-notify").checked = prefs.notifications;
  $("set-clipboard").value = String(prefs.clipboardMs);
  $("set-msg").textContent = ""; $("set-msg").className = "msg";
  loadAppSettings();
  invoke("app_version").then((v) => { $("set-version").textContent = `v${v}`; }).catch(() => {});
  // Keychain 토글의 실제 상태는 OS keychain 항목 유무로 판단.
  // keychain_status 는 사유까지 함께 돌려주므로 콘솔에 찍어 디버깅에 사용.
  try {
    const st = await invoke("keychain_status");
    $("set-keychain").checked = !!st.present;
    if (!st.present && st.reason) {
      console.log("[BoxPassword] keychain_status: not present —", st.reason);
    } else if (st.present) {
      console.log("[BoxPassword] keychain_status: present");
    }
  } catch (e) {
    console.error("[BoxPassword] keychain_status failed:", e);
    $("set-keychain").checked = false;
  }
  setModal.classList.add("show");
}
function closeSettings() { setModal.classList.remove("show"); }
$("settings-btn").addEventListener("click", openSettings);
$("set-close").addEventListener("click", closeSettings);
setModal.addEventListener("click", (e) => { if (e.target === setModal) closeSettings(); });

$("set-autolock").addEventListener("change", (e) => {
  prefs.autoLockMs = parseInt(e.target.value, 10) || 0;
  savePrefs(prefs);
  pushLockPolicy();
  const label = e.target.options[e.target.selectedIndex].textContent;
  $("set-msg").textContent = `자동 잠금: ${label}`;
  $("set-msg").className = "msg ok";
});
$("set-lockonblur").addEventListener("change", (e) => {
  prefs.lockOnBlur = !!e.target.checked;
  savePrefs(prefs);
  $("set-msg").textContent = prefs.lockOnBlur ? "창 포커스 잃을 때 잠금: 켬" : "창 포커스 잃을 때 잠금: 끔";
  $("set-msg").className = "msg ok";
});
$("set-locksleep").addEventListener("change", (e) => {
  prefs.lockOnSleep = !!e.target.checked;
  savePrefs(prefs);
  pushLockPolicy();
  $("set-msg").textContent = prefs.lockOnSleep ? "슬립 후 자동 잠금: 켬" : "슬립 후 자동 잠금: 끔";
  $("set-msg").className = "msg ok";
});
$("set-keychain").addEventListener("change", async (e) => {
  const m = $("set-msg");
  try {
    if (e.target.checked) {
      await invoke("keychain_save_current");
      // 저장 직후 검증 — 사유까지 함께 받아서 콘솔로.
      const st = await invoke("keychain_status");
      console.log("[BoxPassword] post-save keychain_status:", st);
      if (!st.present) {
        throw new Error(
          "저장은 성공한 것으로 보이지만 keychain 에 항목이 확인되지 않습니다. 사유: " +
            (st.reason || "(불명)") +
            "\nmacOS: 권한 다이얼로그에서 '거부'를 누르셨거나 ad-hoc 서명 빌드라서 ACL 이 막혔을 수 있습니다."
        );
      }
      m.textContent = "Keychain 에 vault key 저장됨 — 다음 실행부터 자동 잠금 해제";
      m.className = "msg ok";
      console.log("[BoxPassword] keychain saved and verified");
      notify("BoxPassword", "Keychain 자동 잠금 해제가 활성화되었습니다");
    } else {
      await invoke("keychain_clear");
      m.textContent = "Keychain 항목이 삭제되었습니다";
      m.className = "msg ok";
      console.log("[BoxPassword] keychain cleared");
      notify("BoxPassword", "Keychain 자동 잠금 해제가 비활성화되었습니다");
    }
  } catch (err) {
    console.error("[BoxPassword] keychain toggle failed:", err);
    e.target.checked = !e.target.checked;  // 롤백
    m.textContent = "Keychain 오류: " + String(err);
    m.className = "msg err";
  }
});

$("set-notify").addEventListener("change", async (e) => {
  prefs.notifications = !!e.target.checked;
  savePrefs(prefs);
  if (prefs.notifications) await ensureNotificationPermission();
  $("set-msg").textContent = prefs.notifications ? "시스템 알림: 켬" : "시스템 알림: 끔";
  $("set-msg").className = "msg ok";
});
$("set-clipboard").addEventListener("change", (e) => {
  prefs.clipboardMs = parseInt(e.target.value, 10) || 30000;
  savePrefs(prefs);
  const label = e.target.options[e.target.selectedIndex].textContent;
  $("set-msg").textContent = `클립보드 자동 비우기: ${label}`;
  $("set-msg").className = "msg ok";
});
// ============================================================ 마스터 비밀번호 변경
const mpModal = $("modal-master");
function openMasterModal() {
  $("mp-old").value = ""; $("mp-new").value = ""; $("mp-new2").value = "";
  $("mp-msg").textContent = ""; $("mp-msg").className = "msg";
  $("mp-strength").classList.add("hidden");
  mpModal.classList.add("show");
  setTimeout(() => $("mp-old").focus(), 50);
}
$("set-change-master").addEventListener("click", () => {
  setModal.classList.remove("show");
  openMasterModal();
});
$("mp-cancel").addEventListener("click", () => mpModal.classList.remove("show"));
mpModal.addEventListener("click", (e) => { if (e.target === mpModal) mpModal.classList.remove("show"); });

let mpStrengthTimer = null;
$("mp-new").addEventListener("input", (e) => {
  clearTimeout(mpStrengthTimer);
  const v = e.target.value;
  mpStrengthTimer = setTimeout(async () => {
    const box = $("mp-strength"); const label = $("mp-strength-label");
    if (!v) { box.classList.add("hidden"); return; }
    try {
      const s = await invoke("estimate_strength", { password: v });
      box.className = `strength s${s.score}`;
      box.classList.remove("hidden");
      label.textContent = s.label;
    } catch (_) {}
  }, 150);
});

$("mp-save").addEventListener("click", async () => {
  const oldp = $("mp-old").value;
  const newp = $("mp-new").value;
  const newp2 = $("mp-new2").value;
  const m = $("mp-msg"); m.textContent = ""; m.className = "msg";
  if (!oldp) return setMsgErr(m, "현재 비밀번호를 입력해 주세요.");
  if (newp.length < 8) return setMsgErr(m, "새 비밀번호는 8자 이상이어야 합니다.");
  if (newp !== newp2) return setMsgErr(m, "새 비밀번호 확인이 일치하지 않습니다.");
  if (newp === oldp) return setMsgErr(m, "새 비밀번호가 이전과 같습니다.");
  try {
    m.textContent = "재봉인 중… 잠시만요";
    await invoke("change_master_password", { oldPassword: oldp, newPassword: newp });
    mpModal.classList.remove("show");
    toast("마스터 비밀번호가 변경되었습니다", "ok");
  } catch (e) { setMsgErr(m, String(e)); }
});
["mp-old", "mp-new", "mp-new2"].forEach((id) => {
  $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") $("mp-save").click(); });
});

// ============================================================ TOTP 설정 모달
const totpModal = $("modal-totp");
function openTotpModal() {
  $("totp-input").value = "";
  $("totp-msg").textContent = ""; $("totp-msg").className = "msg";
  totpModal.classList.add("show");
  setTimeout(() => $("totp-input").focus(), 50);
}
$("totp-cancel").addEventListener("click", () => totpModal.classList.remove("show"));
totpModal.addEventListener("click", (e) => { if (e.target === totpModal) totpModal.classList.remove("show"); });

$("totp-save").addEventListener("click", async () => {
  if (!currentEntry) return;
  const input = $("totp-input").value.trim();
  const m = $("totp-msg"); m.textContent = ""; m.className = "msg";
  if (!input) return setMsgErr(m, "otpauth URL 또는 base32 시크릿을 입력해 주세요.");
  try {
    await invoke("set_entry_totp", { entryId: currentEntry.id, input });
    totpModal.classList.remove("show");
    toast("TOTP 시드가 설정되었습니다", "ok");
    currentEntry.has_totp = true;
    await refreshList();
    await startTotpUpdates(currentEntry);
  } catch (e) { setMsgErr(m, String(e)); }
});

// ============================================================ 노트 저장
let notesSaveTimer = null;
document.addEventListener("click", async (e) => {
  if (e.target && e.target.id === "notes-save-btn") {
    if (!currentEntry) return;
    const val = $("notes-edit").value;
    try {
      await invoke("set_entry_notes", { entryId: currentEntry.id, notes: val });
      const hint = $("notes-saved-hint");
      if (hint) {
        hint.textContent = "저장됨 ✓";
        clearTimeout(notesSaveTimer);
        notesSaveTimer = setTimeout(() => { if (hint) hint.textContent = ""; }, 2000);
      }
      await refreshList();
    } catch (err) { toast(String(err), "err"); }
  }
});

// ============================================================ 정렬 / 즐겨찾기 필터 연동
$("sort").addEventListener("change", (e) => { sortMode = e.target.value; renderList(); });

// refreshStatus 직후마다 잠금 해제 상태면 타이머 갱신, 잠금 상태면 정리.
const _origRefreshStatus = refreshStatus;
refreshStatus = async function patchedRefreshStatus() {
  await _origRefreshStatus.apply(this, arguments);
  if (isUnlockedView()) scheduleAutoLock();
  else { clearInactivityTimer(); stopClipboardPill(); }
};

// ============================================================ 상단바 자동 잠금 카운트다운
function fmtMs(ms) {
  if (ms <= 0) return "0:00";
  const s = Math.ceil(ms / 1000);
  const m = Math.floor(s / 60);
  const rs = (s % 60).toString().padStart(2, "0");
  return `${m}:${rs}`;
}
setInterval(() => {
  const pill = $("autolock-pill");
  if (!isUnlockedView() || !prefs.autoLockMs) {
    pill.style.display = "none";
    return;
  }
  pill.style.display = "inline-flex";
  const left = prefs.autoLockMs - (Date.now() - lastActivityAt);
  const text = $("autolock-text");
  text.textContent = `${fmtMs(left)} 후 잠금`;
  pill.classList.remove("warn", "danger");
  if (left <= 30_000) pill.classList.add("danger");
  else if (left <= 60_000) pill.classList.add("warn");
}, 500);

// ============================================================ 클립보드 상태 pill
let clipboardStart = 0;
let clipboardTotal = 0;
let clipboardTimer = null;
function startClipboardPill(totalMs) {
  stopClipboardPill();
  clipboardStart = Date.now();
  clipboardTotal = totalMs;
  $("cb-pill").classList.add("show");
  const tick = () => {
    const elapsed = Date.now() - clipboardStart;
    const left = clipboardTotal - elapsed;
    if (left <= 0) { stopClipboardPill(); return; }
    const pct = Math.max(0, Math.round((left / clipboardTotal) * 100));
    $("cb-ring").style.setProperty("--pct", pct);
    $("cb-text").textContent = `${Math.ceil(left / 1000)}s`;
    clipboardTimer = setTimeout(tick, 200);
  };
  tick();
}
function stopClipboardPill() {
  if (clipboardTimer) { clearTimeout(clipboardTimer); clipboardTimer = null; }
  $("cb-pill").classList.remove("show");
}
$("cb-clear").addEventListener("click", async () => {
  try { await invoke("clear_clipboard"); } catch (_) {}
  stopClipboardPill();
  toast("클립보드를 비웠습니다", "ok");
});

$("bk-go").addEventListener("click", async () => {
  const pw = $("bk-pw").value;
  const m = $("bk-msg"); m.textContent = ""; m.className = "msg";
  if (!pw) { setMsgErr(m, "비밀번호를 입력하세요."); return; }
  try {
    if (backupMode === "export") {
      m.textContent = "봉인 중… 잠시만요";
      const res = await invoke("export_vault", { password: pw });
      closeBackupModal();
      if (res) toast(`백업을 저장했습니다: ${res.path}`, "ok");
      else toast("저장이 취소되었습니다");
    } else {
      m.textContent = "복호화 중…";
      const res = await invoke("import_vault", { password: pw });
      closeBackupModal();
      if (res) {
        const bak = res.backup_kept_at ? ` (이전 파일: ${res.backup_kept_at})` : "";
        toast(`복구 완료${bak}. 잠금 화면에서 마스터 비밀번호로 해제하세요.`, "ok");
        await refreshStatus();
      } else {
        toast("선택이 취소되었습니다");
      }
    }
  } catch (e) {
    setMsgErr(m, String(e));
  }
});

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) {
    // 폴백: textarea
    const ta = document.createElement("textarea"); ta.value = text;
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    ta.remove();
  }
}

// ============================================================ setup / lock
$("setup-btn").addEventListener("click", async () => {
  const pw = $("setup-pw").value, pw2 = $("setup-pw2").value;
  const m = $("setup-msg"); m.textContent = ""; m.className = "msg";
  if (pw.length < 8) return setMsgErr(m, "8자 이상으로 입력해 주세요.");
  if (pw !== pw2) return setMsgErr(m, "두 입력이 일치하지 않습니다.");
  m.textContent = "Vault 생성 중… (Argon2id에 잠시 걸립니다)";
  try {
    await invoke("initialize_vault", { password: pw });
    $("setup-pw").value = ""; $("setup-pw2").value = "";
    await refreshStatus();
  } catch (e) { setMsgErr(m, String(e)); }
});
function setMsgErr(el, t) { el.textContent = t; el.className = "msg err"; }

$("lock-btn").addEventListener("click", async () => {
  const pw = $("lock-pw").value;
  const m = $("lock-msg"); m.textContent = ""; m.className = "msg";
  if (!pw) return;
  m.textContent = "잠금 해제 중…";
  try {
    await invoke("unlock_vault", { password: pw });
    $("lock-pw").value = "";
    await refreshStatus();
  } catch (e) { setMsgErr(m, String(e)); }
});

$("lock-now-btn").addEventListener("click", async () => {
  try { await invoke("lock_vault"); selectedId = null; await refreshStatus(); }
  catch (e) { toast(String(e), "err"); }
});

// ============================================================ sidebar + search
// 필터 li는 동적 추가(그룹)도 있어 위임으로 처리.
document.addEventListener("click", (e) => {
  const li = e.target.closest(".sidebar .nav li[data-filter]");
  if (!li) return;
  filter = li.dataset.filter;
  setViewMode("entry");
  renderList();
});

let searchTimer = null;
$("search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchQuery = e.target.value.trim(); renderList(); }, 80);
});

// ============================================================ new entry modal
const modal = $("modal-new");
const openModal = () => {
  $("m-title").value = ""; $("m-username").value = ""; $("m-url").value = "";
  $("m-secret").value = ""; $("m-notes").value = "";
  $("m-rotation").value = "90";
  $("m-msg").textContent = ""; $("m-msg").className = "msg";
  $("m-strength").classList.add("hidden");
  $("candidates").innerHTML = "";
  // 그룹 드롭다운 채우기. 현재 사이드바에 그룹 필터가 활성화돼 있으면 기본 선택.
  const sel = $("m-group");
  sel.innerHTML = '<option value="">그룹 없음</option>';
  const defaultGroup = filter && filter.startsWith("group:") ? parseInt(filter.split(":")[1], 10) : null;
  for (const g of groups) {
    const opt = document.createElement("option");
    opt.value = String(g.id); opt.textContent = g.name;
    if (g.id === defaultGroup) opt.selected = true;
    sel.appendChild(opt);
  }
  modal.classList.add("show");
  setTimeout(() => $("m-title").focus(), 50);
};
const closeModal = () => modal.classList.remove("show");

$("new-btn").addEventListener("click", openModal);
$("m-cancel").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

$("m-save").addEventListener("click", async () => {
  const title = $("m-title").value.trim();
  const username = $("m-username").value.trim() || null;
  const url = $("m-url").value.trim() || null;
  const secret = $("m-secret").value;
  const notes = $("m-notes").value;
  const groupVal = $("m-group").value;
  const rotationVal = $("m-rotation").value;
  const m = $("m-msg"); m.textContent = ""; m.className = "msg";
  if (!title) return setMsgErr(m, "제목을 입력해 주세요.");
  if (!secret) return setMsgErr(m, "패스워드를 입력해 주세요.");
  try {
    const id = await invoke("create_entry", { title, username, url, secret });
    if (groupVal) {
      await invoke("assign_entry_group", { entryId: id, groupId: parseInt(groupVal, 10) });
    }
    if (notes && notes.trim()) {
      await invoke("set_entry_notes", { entryId: id, notes });
    }
    if (rotationVal) {
      await invoke("set_rotation_days", { entryId: id, days: parseInt(rotationVal, 10) });
    }
    $("m-secret").value = ""; $("m-notes").value = "";
    closeModal();
    await refreshList();
    selectedId = id; renderList();
    toast("항목을 추가했습니다", "ok");
  } catch (e) { setMsgErr(m, String(e)); }
});

// ============================================================ generator
let genMode = "Random";
const setMode = (mode) => {
  genMode = mode;
  $("tab-random").classList.toggle("active", mode === "Random");
  $("tab-passphrase").classList.toggle("active", mode === "Passphrase");
  $("random-controls").classList.toggle("hidden", mode !== "Random");
  $("passphrase-controls").classList.toggle("hidden", mode !== "Passphrase");
};
$("tab-random").addEventListener("click", () => setMode("Random"));
$("tab-passphrase").addEventListener("click", () => setMode("Passphrase"));

const bindSlider = (s, l) => { const el = $(s), out = $(l); const sync = () => out.textContent = el.value; el.addEventListener("input", sync); sync(); };
bindSlider("gen-length", "gen-length-val");
bindSlider("gen-repeat", "gen-repeat-val");
bindSlider("gen-words", "gen-words-val");

function buildPolicy() {
  const mode = genMode === "Random"
    ? { kind: "Random" }
    : { kind: "Passphrase", words: parseInt($("gen-words").value, 10), separator: $("gen-sep").value || "-", capitalize: $("gen-cap").checked };
  return {
    name: "ui",
    length: parseInt($("gen-length").value, 10),
    lower: $("gen-lower").checked, upper: $("gen-upper").checked,
    digit: $("gen-digit").checked, symbol: $("gen-symbol").checked,
    symbol_set: null, exclude_chars: "",
    require_each_class: $("gen-each").checked,
    readable: $("gen-readable").checked,
    max_repeat: parseInt($("gen-repeat").value, 10),
    dictionary_block: true,
    mode,
  };
}

function renderCandidates(items) {
  const box = $("candidates"); box.innerHTML = "";
  for (const c of items) {
    const row = document.createElement("div"); row.className = "candidate";
    row.innerHTML = `
      <div>
        <div class="pw">${escapeHtml(c.password)}</div>
        <div class="strength s${c.strength.score}" style="margin-top:4px"><div class="bar"><span></span></div><span>${escapeHtml(c.strength.label)}</span></div>
      </div>
      <button type="button" class="btn-ghost apply">사용</button>
    `;
    row.querySelector(".apply").onclick = () => {
      $("m-secret").value = c.password;
      updateLiveStrength(c.password);
    };
    box.appendChild(row);
  }
}

$("gen-btn").addEventListener("click", async () => {
  try {
    const items = await invoke("generate_passwords", { policy: buildPolicy(), count: 5 });
    renderCandidates(items);
  } catch (e) { toast(String(e), "err"); }
});

let strengthTimer = null;
async function updateLiveStrength(value) {
  const box = $("m-strength"); const label = $("m-strength-label");
  if (!value) { box.classList.add("hidden"); return; }
  try {
    const s = await invoke("estimate_strength", { password: value });
    box.className = `strength s${s.score}`;
    box.classList.remove("hidden");
    label.textContent = s.label;
  } catch (_) {}
}
$("m-secret").addEventListener("input", (e) => {
  clearTimeout(strengthTimer);
  const v = e.target.value;
  strengthTimer = setTimeout(() => updateLiveStrength(v), 150);
});

// ============================================================ change-password modal
const cpModal = $("modal-change");
function openChangeModal() {
  if (!currentEntry) return;
  $("cp-secret").value = "";
  $("cp-reason").value = "";
  $("cp-msg").textContent = ""; $("cp-msg").className = "msg";
  $("cp-strength").classList.add("hidden");
  $("cp-candidates").innerHTML = "";
  cpModal.classList.add("show");
  setTimeout(() => $("cp-secret").focus(), 50);
}
function closeChangeModal() { cpModal.classList.remove("show"); }
$("cp-cancel").addEventListener("click", closeChangeModal);
cpModal.addEventListener("click", (e) => { if (e.target === cpModal) closeChangeModal(); });

// cp 길이 슬라이더
(() => { const el = $("cp-len"), out = $("cp-len-val"); const sync = () => out.textContent = el.value; el.addEventListener("input", sync); sync(); })();

// cp 라이브 강도
let cpStrengthTimer = null;
async function updateCpStrength(v) {
  const box = $("cp-strength"); const label = $("cp-strength-label");
  if (!v) { box.classList.add("hidden"); return; }
  try {
    const s = await invoke("estimate_strength", { password: v });
    box.className = `strength s${s.score}`;
    box.classList.remove("hidden");
    label.textContent = s.label;
  } catch (_) {}
}
$("cp-secret").addEventListener("input", (e) => {
  clearTimeout(cpStrengthTimer);
  const v = e.target.value;
  cpStrengthTimer = setTimeout(() => updateCpStrength(v), 150);
});

// cp 빠른 생성: 기본 정책 + 길이만 사용자 지정
$("cp-gen-btn").addEventListener("click", async () => {
  const policy = {
    name: "cp",
    length: parseInt($("cp-len").value, 10),
    lower: true, upper: true, digit: true, symbol: true,
    symbol_set: null, exclude_chars: "",
    require_each_class: true, readable: true,
    max_repeat: 2, dictionary_block: true,
    mode: { kind: "Random" },
  };
  try {
    const items = await invoke("generate_passwords", { policy, count: 5 });
    const box = $("cp-candidates"); box.innerHTML = "";
    for (const c of items) {
      const row = document.createElement("div"); row.className = "candidate";
      row.innerHTML = `
        <div>
          <div class="pw">${escapeHtml(c.password)}</div>
          <div class="strength s${c.strength.score}" style="margin-top:4px"><div class="bar"><span></span></div><span>${escapeHtml(c.strength.label)}</span></div>
        </div>
        <button type="button" class="btn-ghost apply">사용</button>
      `;
      row.querySelector(".apply").onclick = () => {
        $("cp-secret").value = c.password;
        updateCpStrength(c.password);
      };
      box.appendChild(row);
    }
  } catch (e) { toast(String(e), "err"); }
});

$("cp-save").addEventListener("click", async () => {
  if (!currentEntry) return;
  const m = $("cp-msg"); m.textContent = ""; m.className = "msg";
  const secret = $("cp-secret").value;
  const reason = $("cp-reason").value.trim() || null;
  if (!secret) { setMsgErr(m, "새 패스워드를 입력해 주세요."); return; }
  try {
    const newV = await invoke("update_secret", {
      entryId: currentEntry.id, newSecret: secret, reason,
    });
    $("cp-secret").value = "";
    closeChangeModal();
    toast(`v${newV}로 변경되었습니다`, "ok");
    await refreshList();
    if (currentEntry) await loadVersions(currentEntry.id);
  } catch (e) { setMsgErr(m, String(e)); }
});

// ============================================================ shortcuts
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeModal(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l") {
    e.preventDefault(); $("lock-now-btn")?.click();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
    if (!$("view-unlocked").classList.contains("hidden")) { e.preventDefault(); openModal(); }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
    if (!$("view-unlocked").classList.contains("hidden")) { e.preventDefault(); $("search").focus(); }
  }
});
$("lock-pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("lock-btn").click(); });
$("setup-pw2").addEventListener("keydown", (e) => { if (e.key === "Enter") $("setup-btn").click(); });
$("m-secret").addEventListener("keydown", (e) => { if (e.key === "Enter") $("m-save").click(); });

// ============================================================ 테마 (auto / light / dark)
const THEME_KEY = "boxpassword.theme";
function getThemePref() { return localStorage.getItem(THEME_KEY) || "auto"; }
function setThemePref(p) { localStorage.setItem(THEME_KEY, p); applyTheme(p); }
function applyTheme(pref) {
  const sys = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const effective = pref === "auto" ? sys : pref;
  document.documentElement.setAttribute("data-theme", effective);
  $("theme-icon-dark").classList.toggle("hidden", pref !== "dark");
  $("theme-icon-light").classList.toggle("hidden", pref !== "light");
  $("theme-icon-auto").classList.toggle("hidden", pref !== "auto");
  const btn = $("theme-btn");
  if (btn) btn.title = `테마: ${pref === "auto" ? "시스템 설정 추종" : pref === "light" ? "라이트" : "다크"} (클릭하여 전환)`;
}
function cycleTheme() {
  const cur = getThemePref();
  const next = cur === "auto" ? "light" : cur === "light" ? "dark" : "auto";
  setThemePref(next);
  toast(`테마: ${next === "auto" ? "시스템 설정 추종" : next === "light" ? "라이트" : "다크"}`, "ok");
}
applyTheme(getThemePref());
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (getThemePref() === "auto") applyTheme("auto");
});
$("theme-btn").addEventListener("click", cycleTheme);

// ============================================================ 시스템 알림
async function ensureNotificationPermission() {
  try {
    const n = window.__TAURI__?.notification;
    if (!n) return false;
    let granted = await n.isPermissionGranted();
    if (!granted) {
      const r = await n.requestPermission();
      granted = r === "granted";
    }
    return granted;
  } catch (_) { return false; }
}
async function notify(title, body) {
  if (!prefs.notifications) return;
  try {
    const n = window.__TAURI__?.notification;
    if (!n) return;
    if (!(await n.isPermissionGranted())) {
      const r = await n.requestPermission();
      if (r !== "granted") return;
    }
    n.sendNotification({ title, body });
  } catch (_) {}
}

// ============================================================ 트레이/시스템 이벤트 수신
if (window.__TAURI__?.event?.listen) {
  const { listen } = window.__TAURI__.event;
  listen("bp:status-changed", () => {
    selectedId = null;
    refreshStatus();
  }).catch(() => {});
  listen("bp:clipboard-cleared", () => {
    stopClipboardPill();
    toast("클립보드를 비웠습니다", "ok");
  }).catch(() => {});
  listen("bp:update-available", (event) => {
    const info = event.payload;
    if (!info || !info.available) return;
    lastUpdateInfo = info;
    $("set-update-state").textContent = `새 버전 ${info.version} 있음`;
    if (shownUpdateVersion === info.version) return;
    shownUpdateVersion = info.version;
    notify("BoxPassword", `새 버전 ${info.version} 이 있습니다.`);
    showUpdateDialog(info);
  }).catch(() => {});
  listen("bp:show-update", () => checkForUpdate(true)).catch(() => {});
  listen("bp:update-progress", (event) => {
    const { downloaded, total } = event.payload || {};
    const el = $("upd-progress");
    if (!el) return;
    el.textContent = total
      ? `다운로드 중… ${Math.floor((downloaded / total) * 100)}%`
      : `다운로드 중… ${(downloaded / 1048576).toFixed(1)} MB`;
  }).catch(() => {});
  listen("bp:backup-done", (event) => {
    const { automatic } = event.payload || {};
    if (automatic) toast("자동 백업을 만들었습니다", "ok");
  }).catch(() => {});
  listen("bp:auto-locked", async (event) => {
    const { reason, seconds } = event.payload || {};
    selectedId = null;
    closeAllModals();
    await refreshStatus();
    if (reason === "sleep") {
      toast("시스템 복귀 감지 → 자동 잠금", "ok");
      notify("BoxPassword", `시스템 슬립(${seconds}초) 감지로 자동 잠금되었습니다.`);
    } else {
      toast("자동 잠금되었습니다", "ok");
      notify("BoxPassword", "비활동 감지로 vault가 자동 잠금되었습니다.");
    }
  }).catch(() => {});
}

pushLockPolicy();
refreshStatus();
