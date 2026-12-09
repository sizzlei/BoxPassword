// BoxPassword 메인 창 — Argus CSS Framework 마크업(ui/index.html)을 그린다.
// 규칙: innerHTML 로 그리는 값은 모두 esc() 를 거친다. style="" 속성은 쓰지 않는다(CSP) —
// 동적 색 · 진행률은 CSSOM(el.style.setProperty)으로 CSS 변수를 넣는다.

// ============================================================ 기본 도구
const $ = (id) => document.getElementById(id);
const tauri = window.__TAURI__?.core;
const invoke = (cmd, args) => {
  if (!tauri) return Promise.reject(new Error("Tauri 컨텍스트 없음 (브라우저로 직접 연 경우입니다)"));
  return tauri.invoke(cmd, args);
};
const esc = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const KIND = { ok: "good", err: "crit", warn: "warn", info: "info" };
function toast(text, kind) {
  if (window.AG?.toast) AG.toast(String(text), KIND[kind] || kind || "info", kind === "err" ? 6000 : 3200);
}
function errOf(e) { return String(e?.message || e); }

/** 동적 색 · 진행률 — data-dot / data-pct 를 CSS 변수로 옮긴다(CSSOM 이라 CSP 와 무관). */
function paint(root) {
  (root || document).querySelectorAll("[data-dot]").forEach((el) => el.style.setProperty("--bp-dot", el.dataset.dot));
  (root || document).querySelectorAll("[data-rows]").forEach((el) => el.style.setProperty("--rows", el.dataset.rows));
  (root || document).querySelectorAll("[data-pct]").forEach((el) => {
    if (el.classList.contains("ag-ring")) el.style.setProperty("--p", el.dataset.pct);
    else el.style.setProperty("--bp-pct", el.dataset.pct + "%");
  });
}

function showError(el, text) { el.textContent = text; el.hidden = !text; }
function clearError(el) { el.textContent = ""; el.hidden = true; }

// ---- 모달 (<dialog class="ag-modal">) ----
function openDialog(id) {
  const d = $(id);
  if (d.open) return;
  if (window.AG?.overlay) AG.overlay.open(d); else d.showModal();
}
function closeDialog(id) {
  const d = typeof id === "string" ? $(id) : id;
  if (!d?.open) return;
  if (window.AG?.overlay) AG.overlay.close(d, "button"); else d.close();
}
function closeAllDialogs() { document.querySelectorAll("dialog[open]").forEach((d) => closeDialog(d)); }
// 닫기 버튼 · 막(바깥) 클릭
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-bp-close]");
  if (c) { closeDialog(c.closest("dialog")); return; }
  if (e.target.tagName === "DIALOG" && e.target.open) closeDialog(e.target);
});

// ---- 강도 표시 ----
function renderStrength(box, s) {
  if (!s) { box.hidden = true; return; }
  const prog = box.querySelector(".ag-progress"), bar = box.querySelector(".ag-progress__bar");
  prog.classList.remove("ag-progress--crit", "ag-progress--warn", "ag-progress--good");
  prog.classList.add(s.score <= 1 ? "ag-progress--crit" : s.score === 2 ? "ag-progress--warn" : "ag-progress--good");
  bar.style.setProperty("--bp-pct", `${Math.max(8, (s.score + 1) * 20)}%`);
  box.querySelector(".bp-strength__label").textContent = s.label;
  box.hidden = false;
}
function bindStrength(inputId, boxId) {
  let t = null;
  $(inputId).addEventListener("input", (e) => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(async () => {
      if (!v) return renderStrength($(boxId), null);
      try { renderStrength($(boxId), await invoke("estimate_strength", { password: v })); } catch (_) {}
    }, 150);
  });
}
function bindReveal(btnId, inputId) {
  $(btnId).addEventListener("click", () => {
    const i = $(inputId), on = i.type === "password";
    i.type = on ? "text" : "password";
    $(btnId).setAttribute("aria-pressed", String(on));
    $(btnId).innerHTML = on ? '<i class="ph ph-eye-slash"></i>' : '<i class="ph ph-eye"></i>';
  });
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) {
    const ta = document.createElement("textarea"); ta.value = text;
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    ta.remove();
  }
}

function fmtDate(iso, withTime = true) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "-";
  const p = (n) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${day} ${p(d.getHours())}:${p(d.getMinutes())}` : day;
}
function fmtRelative(iso) {
  const d = new Date(iso).getTime();
  if (!Number.isFinite(d)) return "";
  const diff = (Date.now() - d) / 1000;
  if (diff < 60) return "방금";
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}일 전`;
  return fmtDate(iso, false);
}
function initialOf(title) { return esc((title || "?").trim().charAt(0).toUpperCase() || "?"); }

// ============================================================ 상태
let entries = [];
let groups = [];
let selectedId = null;
let searchQuery = "";
let filter = "all";          // all | favorites | recent | rotation | group:<id>
let sortMode = "title";
let viewMode = "entry";      // entry | health | trash
let currentEntry = null;
let revealedValue = null;
let trashCount = 0;

const GROUP_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#4f8cff", "#a855f7", "#ec4899"];
let pickedGroupColor = GROUP_COLORS[5];

function showView(id) {
  ["view-setup", "view-locked", "view-unlocked", "view-error"].forEach((v) => { $(v).hidden = v !== id; });
}
function isUnlockedView() { return !$("view-unlocked").hidden; }

// ============================================================ 상태 조회
let rotationCheckSession = null;
async function refreshStatus() {
  try {
    const [status, version] = await Promise.all([invoke("vault_status"), invoke("app_version")]);
    document.querySelectorAll("[data-bp-version]").forEach((el) => { el.textContent = `v${version}`; });
    $("vault-path-side").textContent = status.path;
    $("vault-path-side").title = status.path;
    $("lock-path").textContent = status.path.split(/[\\/]/).slice(-2).join("/");
    if (status.error) {
      $("error-text").textContent = status.error;
      $("error-path").textContent = status.path;
      showView("view-error");
      rotationCheckSession = null;
    } else if (!status.initialized) {
      showView("view-setup"); rotationCheckSession = null;
      setTimeout(() => $("setup-pw").focus(), 30);
    } else if (!status.unlocked) {
      showView("view-locked"); rotationCheckSession = null;
      stopClipboardPill();
      setTimeout(() => $("lock-pw").focus(), 30);
    } else {
      showView("view-unlocked");
      lastActivityAt = Date.now();
      await refreshList();
      refreshTrashCount();
      const sid = status.path + status.unlocked;
      if (rotationCheckSession !== sid) { rotationCheckSession = sid; checkRotationOnce(); }
    }
  } catch (e) { toast("상태 조회 실패: " + errOf(e), "err"); }
}

function checkRotationOnce() {
  let overdue = 0, upcoming = 0;
  for (const e of entries) {
    const s = rotationStatus(e);
    if (s.kind === "overdue") overdue++; else if (s.kind === "upcoming") upcoming++;
  }
  if (!overdue && !upcoming) return;
  const parts = [];
  if (overdue) parts.push(`${overdue}개가 변경 기한을 지났습니다`);
  if (upcoming) parts.push(`${upcoming}개가 곧 변경 예정입니다`);
  toast(parts.join(" · "), overdue ? "warn" : "info");
  notify("BoxPassword", parts.join(" · "));
}

// ============================================================ 변경 주기
function rotationStatus(entry) {
  if (!entry || !entry.rotation_days) return { kind: "none" };
  const updated = new Date(entry.updated_at).getTime();
  if (!Number.isFinite(updated)) return { kind: "none" };
  const remaining = entry.rotation_days - Math.floor((Date.now() - updated) / 86400000);
  if (remaining <= 0) return { kind: "overdue", days: -remaining };
  if (remaining <= 14) return { kind: "upcoming", days: remaining };
  return { kind: "ok", days: remaining };
}

// ============================================================ 목록
async function refreshList() {
  try {
    const [es, gs] = await Promise.all([invoke("list_entries"), invoke("list_groups")]);
    entries = es; groups = gs;
  } catch (e) { toast(errOf(e), "err"); entries = []; groups = []; }
  renderSidebar();
  renderList();
}
async function refreshTrashCount() {
  try { trashCount = (await invoke("list_trash")).length; } catch (_) { trashCount = 0; }
  $("count-trash").textContent = trashCount;
  $("count-trash").hidden = !trashCount;
}

function filterLabel() {
  if (filter === "favorites") return "즐겨찾기";
  if (filter === "recent") return "최근 수정";
  if (filter === "rotation") return "변경 필요";
  if (filter.startsWith("group:")) {
    const g = groups.find((x) => `group:${x.id}` === filter);
    return g ? g.name : "그룹";
  }
  return "모든 항목";
}

function renderSidebar() {
  $("count-all").textContent = entries.length;
  $("count-fav").textContent = entries.filter((e) => e.favorite).length;
  const rot = entries.filter((e) => ["overdue", "upcoming"].includes(rotationStatus(e).kind)).length;
  $("count-rotation").textContent = rot;
  $("count-rotation").hidden = !rot;

  $("groups-nav").innerHTML = groups.map((g) => `
    <button class="ag-sidebar__item" data-filter="group:${g.id}" data-tip="${esc(g.name)}">
      <i class="ph-fill ph-folder-simple bp-group-icon" data-dot="${esc(g.color || "#8a8f98")}"></i>
      <span>${esc(g.name)}</span>
      <span class="ag-badge ag-badge--count">${g.entry_count}</span>
    </button>`).join("");
  paint($("groups-nav"));
  markSidebarActive();
}

function markSidebarActive() {
  document.querySelectorAll(".ag-sidebar .ag-sidebar__item").forEach((n) => {
    const on = viewMode === "entry" ? n.dataset.filter === filter : n.dataset.view === viewMode;
    n.classList.toggle("is-active", !!on);
    if (on) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current");
  });
}

function visibleEntries() {
  let arr = entries.slice();
  if (filter === "favorites") arr = arr.filter((e) => e.favorite);
  else if (filter === "rotation") arr = arr.filter((e) => ["overdue", "upcoming"].includes(rotationStatus(e).kind));
  else if (filter.startsWith("group:")) {
    const gid = parseInt(filter.split(":")[1], 10);
    arr = arr.filter((e) => e.group_id === gid);
  }
  if (filter === "recent") {
    arr.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
    arr = arr.slice(0, 30);
  } else if (sortMode === "updated") {
    arr.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  } else if (sortMode === "favorite") {
    arr.sort((a, b) => (a.favorite !== b.favorite ? (a.favorite ? -1 : 1) : a.title.localeCompare(b.title)));
  } else {
    arr.sort((a, b) => a.title.localeCompare(b.title));
  }
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    arr = arr.filter((e) => [e.title, e.username, e.url].some((v) => (v || "").toLowerCase().includes(q)));
  }
  return arr;
}

function entryItemHtml(e) {
  const rs = rotationStatus(e);
  const flags = [
    e.has_totp ? '<i class="ph ph-shield-check" title="2단계 인증"></i>' : "",
    rs.kind === "overdue" ? '<span class="ag-dot ag-dot--crit" title="변경 기한 지남"></span>'
      : rs.kind === "upcoming" ? '<span class="ag-dot ag-dot--warn" title="곧 변경"></span>' : "",
    e.favorite ? '<i class="ph-fill ph-star bp-star" title="즐겨찾기"></i>' : "",
  ].join("");
  const avatar = e.group_color
    ? `<span class="ag-avatar ag-avatar--sm bp-avatar" data-dot="${esc(e.group_color)}">${initialOf(e.title)}</span>`
    : `<span class="ag-avatar ag-avatar--sm ag-avatar--neutral">${initialOf(e.title)}</span>`;
  return `
    <a href="#" class="ag-pane-item${e.id === selectedId && viewMode === "entry" ? " is-active" : ""}" data-id="${esc(e.id)}" data-ag-detail-open>
      <div class="bp-item">
        ${avatar}
        <div class="bp-item__body">
          <div class="bp-item__title"><span>${esc(e.title)}</span></div>
          <div class="bp-item__sub">${esc(e.username || e.url || "사용자명 없음")}</div>
        </div>
        <span class="bp-item__flags">${flags}</span>
      </div>
    </a>`;
}

function renderList() {
  const visible = visibleEntries();
  $("pane-title").textContent = searchQuery ? `"${searchQuery}" 검색` : filterLabel();
  $("pane-count").textContent = visible.length;
  $("pane-foot").textContent = searchQuery || filter !== "all"
    ? `${entries.length}개 중 ${visible.length}개 표시`
    : `${entries.length}개 항목 · 즐겨찾기 ${entries.filter((e) => e.favorite).length}`;
  const box = $("entries");

  if (!visible.length) {
    box.innerHTML = entries.length === 0
      ? `<div class="ag-empty ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-vault"></i></span><div class="ag-empty__title">아직 항목이 없습니다</div><p>첫 비밀번호를 추가하거나 CSV 로 가져오세요.</p><div class="ag-empty__actions"><button class="ag-btn ag-btn--primary ag-btn--sm" type="button" data-bp-act="new"><i class="ph ph-plus"></i>새 항목</button><button class="ag-btn ag-btn--outline ag-btn--sm" type="button" data-bp-act="csv">CSV 가져오기</button></div></div>`
      : `<div class="ag-empty ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-magnifying-glass"></i></span><div class="ag-empty__title">맞는 항목이 없습니다</div><p>검색어나 필터를 바꿔 보세요.</p></div>`;
    if (viewMode === "entry") renderDetail(null);
    return;
  }
  if (viewMode === "entry" && !visible.find((e) => e.id === selectedId)) selectedId = visible[0].id;
  box.innerHTML = visible.map(entryItemHtml).join("");
  paint(box);
  if (viewMode === "entry") renderDetail(visible.find((e) => e.id === selectedId) || null);
}

$("entries").addEventListener("click", (ev) => {
  const act = ev.target.closest("[data-bp-act]");
  if (act) { if (act.dataset.bpAct === "new") openNewModal(); else openCsvModal(); return; }
  const item = ev.target.closest(".ag-pane-item"); if (!item) return;
  ev.preventDefault();
  selectEntry(item.dataset.id);
});
$("entries").addEventListener("dblclick", (ev) => {
  const item = ev.target.closest(".ag-pane-item"); if (!item) return;
  copySecret(item.dataset.id);
});

function selectEntry(id) {
  selectedId = id;
  setViewMode("entry");
  document.querySelectorAll("#entries .ag-pane-item").forEach((n) => n.classList.toggle("is-active", n.dataset.id === id));
  renderDetail(entries.find((e) => e.id === id) || null);
}

function setViewMode(mode) {
  viewMode = mode;
  $("detail-empty").hidden = true;
  $("detail-content").hidden = mode !== "entry";
  $("health-content").hidden = mode !== "health";
  $("trash-content").hidden = mode !== "trash";
  if (mode !== "entry") document.querySelectorAll("#entries .ag-pane-item.is-active").forEach((n) => n.classList.remove("is-active"));
  markSidebarActive();
}

// 사이드바: 필터 · 보기 전환
document.querySelector(".ag-sidebar").addEventListener("click", (e) => {
  const item = e.target.closest(".ag-sidebar__item"); if (!item) return;
  if (item.dataset.filter) {
    filter = item.dataset.filter;
    setViewMode("entry");
    renderList();
  } else if (item.dataset.view === "health") openHealth();
  else if (item.dataset.view === "trash") openTrash();
});

// 검색 · 정렬
let searchTimer = null;
$("search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    searchQuery = e.target.value.trim();
    if (viewMode !== "entry") setViewMode("entry");
    renderList();
  }, 80);
});
$("search").addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.target.value = ""; searchQuery = ""; renderList(); e.target.blur(); }
  if (e.key === "ArrowDown") { e.preventDefault(); moveSelection(1); }
  if (e.key === "Enter") { e.preventDefault(); if (selectedId) copySecret(selectedId); }
});
$("sort").addEventListener("change", (e) => { sortMode = e.target.value; renderList(); });

function moveSelection(delta) {
  const list = visibleEntries(); if (!list.length) return;
  const idx = Math.max(0, list.findIndex((e) => e.id === selectedId));
  const next = list[Math.min(list.length - 1, Math.max(0, idx + delta))];
  if (next) {
    selectEntry(next.id);
    document.querySelector(`#entries .ag-pane-item[data-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }
}

// ============================================================ 상세
let totpInterval = null;
function stopTotpUpdates() { if (totpInterval) { clearInterval(totpInterval); totpInterval = null; } }

async function copySecret(entryId) {
  try {
    const sec = await invoke("copy_to_clipboard", { entryId, delayMs: prefs.clipboardMs });
    startClipboardPill(prefs.clipboardMs);
    toast(`비밀번호를 복사했습니다 — ${sec}초 뒤 자동으로 지웁니다`, "ok");
  } catch (err) { toast(errOf(err), "err"); }
}

function rotationAlertHtml(entry) {
  const s = rotationStatus(entry);
  if (s.kind !== "overdue" && s.kind !== "upcoming") return "";
  const overdue = s.kind === "overdue";
  return `
    <div class="ag-alert ${overdue ? "ag-alert--crit" : "ag-alert--warn"}">
      <i class="ph ${overdue ? "ph-warning-circle" : "ph-calendar-check"}"></i>
      <div class="ag-flex-1"><div class="ag-alert__title">${overdue ? `변경 기한이 ${s.days}일 지났습니다` : `${s.days}일 뒤 변경 예정입니다`}</div>
      ${entry.rotation_days}일 주기로 바꾸도록 설정되어 있습니다.</div>
      <button class="ag-btn ag-btn--sm ${overdue ? "ag-btn--primary" : "ag-btn--outline"}" type="button" data-act="change-password">지금 변경</button>
    </div>`;
}

function rotationLabel(entry) {
  const s = rotationStatus(entry);
  if (s.kind === "none") return "사용 안 함";
  if (s.kind === "overdue") return `${entry.rotation_days}일 · ${s.days}일 지남`;
  return `${entry.rotation_days}일 · ${s.days}일 남음`;
}

async function renderDetail(entry) {
  revealedValue = null;
  currentEntry = entry;
  stopTotpUpdates();
  const content = $("detail-content");
  if (viewMode !== "entry") return;
  if (!entry) {
    content.hidden = true; content.innerHTML = "";
    $("detail-empty").hidden = false;
    $("empty-title").textContent = entries.length ? "항목을 선택하세요" : "Vault 가 비어 있습니다";
    $("empty-desc").textContent = entries.length ? "왼쪽 목록에서 항목을 고르거나 새로 추가합니다." : "첫 비밀번호를 추가해 보세요.";
    return;
  }
  $("detail-empty").hidden = true;
  content.hidden = false;
  const username = entry.username || "";
  const url = entry.url || "";
  const group = entry.group_id ? groups.find((g) => g.id === entry.group_id) : null;

  content.innerHTML = `
    <div class="ag-page-header">
      <div class="ag-page-header__title">
        <div class="ag-row ag-gap-4">
          ${entry.group_color
            ? `<span class="ag-avatar ag-avatar--lg bp-avatar" data-dot="${esc(entry.group_color)}">${initialOf(entry.title)}</span>`
            : `<span class="ag-avatar ag-avatar--lg ag-avatar--neutral">${initialOf(entry.title)}</span>`}
          <div class="ag-min-0">
            <h1 class="ag-truncate">${esc(entry.title)}</h1>
            <p class="ag-text-sm ag-text-3">${url ? esc(hostOf(url)) + " · " : ""}수정 ${esc(fmtRelative(entry.updated_at))} · v${entry.current_version}</p>
          </div>
        </div>
      </div>
      <div class="ag-page-header__actions">
        <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-act="toggle-favorite" aria-pressed="${entry.favorite}" aria-label="${entry.favorite ? "즐겨찾기 해제" : "즐겨찾기"}" data-tip="${entry.favorite ? "즐겨찾기 해제" : "즐겨찾기"}">
          <i class="${entry.favorite ? "ph-fill ph-star bp-star" : "ph ph-star"}"></i></button>
        <button class="ag-btn ag-btn--outline" type="button" data-act="edit-meta"><i class="ph ph-pencil-simple"></i>편집</button>
        <div class="ag-dropdown">
          <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-ag-dropdown aria-haspopup="menu" aria-label="더 보기"><i class="ph ph-dots-three"></i></button>
          <div class="ag-menu" role="menu">
            <button class="ag-menu__item" type="button" data-act="change-password"><i class="ph ph-key"></i>비밀번호 변경</button>
            <button class="ag-menu__item" type="button" data-act="change-group"><i class="ph ph-folder-simple"></i>그룹 변경</button>
            <button class="ag-menu__item" type="button" data-act="change-rotation"><i class="ph ph-calendar-check"></i>변경 주기</button>
            <button class="ag-menu__item" type="button" data-act="setup-totp"><i class="ph ph-shield-check"></i>2단계 인증 설정</button>
            <div class="ag-menu__sep"></div>
            <button class="ag-menu__item is-danger" type="button" data-act="delete-entry"><i class="ph ph-trash"></i>휴지통으로 이동</button>
          </div>
        </div>
      </div>
    </div>

    ${rotationAlertHtml(entry)}

    <section class="ag-card">
      <div class="ag-card__head"><div class="ag-card__heading"><span class="ag-card__icon ag-card__icon--accent"><i class="ph ph-key"></i></span><h2 class="ag-card__title">로그인 정보</h2></div></div>
      <div class="ag-stack">
        <div class="ag-field">
          <span class="ag-label">사용자명</span>
          <div class="bp-field-row">
            <input class="ag-input" readonly value="${esc(username)}" placeholder="없음" aria-label="사용자명" />
            <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-act="copy-username" aria-label="사용자명 복사" data-tip="복사" ${username ? "" : "disabled"}><i class="ph ph-copy"></i></button>
          </div>
        </div>
        <div class="ag-field">
          <span class="ag-label">비밀번호</span>
          <div class="bp-field-row">
            <input class="ag-input ag-input--mono bp-masked" id="pw-value" readonly value="••••••••••••" aria-label="비밀번호" />
            <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-act="reveal-secret" id="reveal-btn" aria-pressed="false" aria-label="비밀번호 보기" data-tip="보기"><i class="ph ph-eye"></i></button>
            <button class="ag-btn ag-btn--primary" type="button" data-act="copy-secret"><i class="ph ph-copy"></i>복사</button>
          </div>
        </div>
        <div class="ag-field">
          <span class="ag-label">웹사이트</span>
          <div class="bp-field-row">
            <input class="ag-input" readonly value="${esc(url)}" placeholder="없음" aria-label="웹사이트" />
            <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-act="open-url" aria-label="브라우저로 열기" data-tip="열기" ${url ? "" : "disabled"}><i class="ph ph-arrow-square-out"></i></button>
            <button class="ag-btn ag-btn--icon ag-btn--outline" type="button" data-act="copy-url" aria-label="URL 복사" data-tip="복사" ${url ? "" : "disabled"}><i class="ph ph-copy"></i></button>
          </div>
        </div>
      </div>
      <div class="ag-card__foot">
        <div class="ag-cluster">
          <button class="ag-chip ag-chip--sm" type="button" data-act="change-group">
            ${group ? `<span class="ag-dot bp-dot" data-dot="${esc(group.color || "#8a8f98")}"></span>${esc(group.name)}` : '<i class="ph ph-folder-simple"></i>그룹 없음'}
          </button>
          <button class="ag-chip ag-chip--sm" type="button" data-act="change-rotation"><i class="ph ph-calendar-check"></i>변경 주기 ${esc(rotationLabel(entry))}</button>
        </div>
        <span class="ag-text-xs ag-text-3">${esc(fmtDate(entry.updated_at))}</span>
      </div>
    </section>

    <section class="ag-card" id="totp-card"></section>

    <section class="ag-card">
      <div class="ag-card__head"><div class="ag-card__heading"><span class="ag-card__icon ag-card__icon--info"><i class="ph ph-note"></i></span><h2 class="ag-card__title">메모</h2></div><span class="ag-text-xs ag-text-3" id="notes-saved-hint"></span></div>
      <textarea class="ag-textarea" id="notes-edit" rows="3" placeholder="복구 코드 · 보안 질문 등 — 봉인되어 저장됩니다"></textarea>
      <div class="ag-card__foot"><span class="ag-hint">메모는 비밀번호와 같은 방식으로 봉인됩니다.</span><button class="ag-btn ag-btn--outline ag-btn--sm" type="button" id="notes-save-btn" disabled>저장</button></div>
    </section>

    <section class="ag-card ag-card--flush">
      <div class="ag-card__head"><div class="ag-card__heading"><span class="ag-card__icon ag-card__icon--info"><i class="ph ph-clock-counter-clockwise"></i></span><div><h2 class="ag-card__title">비밀번호 이력</h2><p class="ag-card__subtitle">바꿀 때마다 이전 값이 남고, 어느 시점으로든 되돌릴 수 있습니다.</p></div></div></div>
      <div id="versions-box"><div class="ag-skeleton-rows" data-rows="2"></div></div>
    </section>
  `;
  paint(content);

  content.onclick = (e) => onDetailAction(e, entry);
  $("notes-edit").addEventListener("input", () => { $("notes-save-btn").disabled = false; $("notes-saved-hint").textContent = "저장 안 됨"; });
  $("notes-save-btn").addEventListener("click", saveNotes);
  loadVersions(entry.id);
  loadNotes(entry.id);
  startTotpUpdates(entry);
}

function hostOf(url) { try { return new URL(url).host; } catch (_) { return url; } }

async function onDetailAction(e, entry) {
  const t = e.target.closest("[data-act]"); if (!t) return;
  const act = t.dataset.act;
  // 메뉴에서 고른 경우 드롭다운을 닫는다
  t.closest(".ag-dropdown")?.classList.remove("is-open");
  const username = entry.username || "", url = entry.url || "";
  try {
    if (act === "copy-username" && username) { await copyText(username); toast("사용자명을 복사했습니다", "ok"); }
    else if (act === "copy-url" && url) { await copyText(url); toast("URL 을 복사했습니다", "ok"); }
    else if (act === "copy-secret") await copySecret(entry.id);
    else if (act === "open-url" && url) await invoke("open_url", { url });
    else if (act === "reveal-secret") {
      const input = $("pw-value"), btn = $("reveal-btn");
      if (revealedValue == null) {
        revealedValue = await invoke("reveal_secret", { entryId: entry.id });
        input.value = revealedValue; input.classList.remove("bp-masked");
        btn.setAttribute("aria-pressed", "true"); btn.innerHTML = '<i class="ph ph-eye-slash"></i>';
      } else {
        revealedValue = null;
        input.value = "••••••••••••"; input.classList.add("bp-masked");
        btn.setAttribute("aria-pressed", "false"); btn.innerHTML = '<i class="ph ph-eye"></i>';
      }
    } else if (act === "toggle-favorite") {
      const next = !entry.favorite;
      await invoke("set_favorite", { entryId: entry.id, favorite: next });
      toast(next ? "즐겨찾기에 추가했습니다" : "즐겨찾기에서 뺐습니다", "ok");
      await refreshList();
    } else if (act === "change-password") openChangeModal();
    else if (act === "setup-totp") openTotpModal();
    else if (act === "change-rotation") await changeRotation(entry);
    else if (act === "change-group") await changeGroup(entry);
    else if (act === "edit-meta") await editMeta(entry);
    else if (act === "remove-totp") await removeTotp(entry);
    else if (act === "copy-totp") {
      const r = await invoke("entry_totp_code", { entryId: entry.id });
      if (r?.code) { await copyText(r.code); toast(`인증 코드를 복사했습니다 — ${r.remaining_seconds}초 유효`, "ok"); }
    } else if (act === "delete-entry") await deleteEntry(entry);
    else if (act.startsWith("v-")) await onVersionAction(act, parseInt(t.dataset.version, 10), entry);
  } catch (err) { toast(errOf(err), "err"); }
}

async function changeRotation(entry) {
  const cur = String(entry.rotation_days || "");
  const opts = [["", "사용 안 함"], ["30", "30일"], ["60", "60일"], ["90", "90일"], ["180", "180일"], ["365", "1년"]]
    .map(([v, l]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`).join("");
  const ok = await showDialog({
    title: "변경 주기",
    bodyHtml: `<div class="ag-field"><label class="ag-label" for="cr-select">이 비밀번호를 바꿀 주기</label><select class="ag-select" id="cr-select">${opts}</select><span class="ag-hint">기한이 가까워지면 목록에 표시하고 알려 줍니다.</span></div>`,
    primaryLabel: "적용", secondaryLabel: "취소",
  });
  if (!ok) return;
  const v = $("cr-select").value;
  await invoke("set_rotation_days", { entryId: entry.id, days: v ? parseInt(v, 10) : null });
  toast("변경 주기를 바꿨습니다", "ok");
  await refreshList();
}

async function changeGroup(entry) {
  const opts = [`<option value="">그룹 없음</option>`]
    .concat(groups.map((g) => `<option value="${g.id}" ${entry.group_id === g.id ? "selected" : ""}>${esc(g.name)}</option>`)).join("");
  const ok = await showDialog({
    title: "그룹 변경",
    bodyHtml: `<div class="ag-field"><label class="ag-label" for="cg-select">그룹</label><select class="ag-select" id="cg-select">${opts}</select><span class="ag-hint">새 그룹은 사이드바 「그룹 관리」에서 만듭니다.</span></div>`,
    primaryLabel: "적용", secondaryLabel: "취소",
  });
  if (!ok) return;
  const val = $("cg-select").value;
  await invoke("assign_entry_group", { entryId: entry.id, groupId: val ? parseInt(val, 10) : null });
  toast("그룹을 바꿨습니다", "ok");
  await refreshList();
}

async function editMeta(entry) {
  const ok = await showDialog({
    title: "항목 편집",
    bodyHtml: `
      <div class="ag-field"><label class="ag-label" for="em-title">이름 <span class="ag-req">*</span></label><input class="ag-input" id="em-title" value="${esc(entry.title)}" /></div>
      <div class="ag-field"><label class="ag-label" for="em-username">사용자명</label><input class="ag-input" id="em-username" value="${esc(entry.username || "")}" /></div>
      <div class="ag-field"><label class="ag-label" for="em-url">웹사이트</label><input class="ag-input" id="em-url" value="${esc(entry.url || "")}" placeholder="https://" /></div>
      <p class="ag-hint">비밀번호는 「비밀번호 변경」에서 바꿉니다 — 이전 값이 이력에 남습니다.</p>`,
    primaryLabel: "저장", secondaryLabel: "취소",
    validate: () => ($("em-title").value.trim() ? null : "이름을 입력하세요"),
  });
  if (!ok) return;
  await invoke("update_entry_meta", {
    entryId: entry.id,
    title: $("em-title").value.trim(),
    username: $("em-username").value.trim() || null,
    url: $("em-url").value.trim() || null,
  });
  toast("저장했습니다", "ok");
  await refreshList();
}

async function removeTotp(entry) {
  const ok = await showDialog({
    title: "2단계 인증 제거",
    bodyText: "이 항목의 TOTP 시드를 지웁니다. 이후에는 인증 코드를 만들 수 없습니다.",
    primaryLabel: "제거", secondaryLabel: "취소", danger: true,
  });
  if (!ok) return;
  await invoke("clear_entry_totp", { entryId: entry.id });
  toast("2단계 인증을 제거했습니다", "ok");
  await refreshList();
}

async function deleteEntry(entry) {
  const ok = await showDialog({
    title: "휴지통으로 이동",
    bodyHtml: `<p><b>${esc(entry.title)}</b> 을(를) 휴지통으로 옮깁니다.</p><p class="ag-hint">휴지통에서 복원할 수 있고, 보관 기간이 지나면 이력과 함께 영구 삭제됩니다.</p>`,
    primaryLabel: "휴지통으로", secondaryLabel: "취소", danger: true,
  });
  if (!ok) return;
  await invoke("delete_entry", { entryId: entry.id });
  toast(`"${entry.title}" 을(를) 휴지통으로 옮겼습니다`, "ok");
  selectedId = null;
  await refreshList();
  refreshTrashCount();
}

// ---- TOTP 카드 ----
function totpHeadHtml(extra) {
  return `<div class="ag-card__head"><div class="ag-card__heading"><span class="ag-card__icon ag-card__icon--good"><i class="ph ph-shield-check"></i></span><h2 class="ag-card__title">2단계 인증</h2></div>${extra || ""}</div>`;
}
function renderTotpEmpty() {
  const box = $("totp-card"); if (!box) return;
  box.innerHTML = totpHeadHtml() + `
    <div class="ag-cluster ag-cluster--between">
      <p class="ag-text-sm ag-text-3">이 항목에는 인증 코드(TOTP)가 설정되어 있지 않습니다.</p>
      <button class="ag-btn ag-btn--outline ag-btn--sm" type="button" data-act="setup-totp"><i class="ph ph-plus"></i>설정</button>
    </div>`;
}
function renderTotpActive(r) {
  const box = $("totp-card"); if (!box) return;
  const code = r.code || "";
  const half = Math.ceil(code.length / 2);
  const formatted = code ? `${code.slice(0, half)} ${code.slice(half)}` : "— — —";
  const pct = Math.max(0, Math.round((r.remaining_seconds / r.period) * 100));
  const tone = r.remaining_seconds <= 5 ? "ag-ring--crit" : r.remaining_seconds <= 10 ? "ag-ring--warn" : "ag-ring--good";
  const existing = box.querySelector(".bp-otp");
  if (existing) {   // 1초마다 전체를 다시 그리지 않는다(포커스 · 메뉴 유지)
    existing.textContent = formatted;
    const ring = box.querySelector(".ag-ring");
    ring.className = `ag-ring ${tone}`; ring.style.setProperty("--p", pct);
    ring.querySelector("span").textContent = r.remaining_seconds;
    return;
  }
  box.innerHTML = totpHeadHtml(`
      <div class="ag-cluster ag-cluster--nowrap">
        <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-act="setup-totp" aria-label="변경" data-tip="변경"><i class="ph ph-pencil-simple"></i></button>
        <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--danger ag-btn--sm" type="button" data-act="remove-totp" aria-label="제거" data-tip="제거"><i class="ph ph-trash"></i></button>
      </div>`) + `
    <div class="ag-cluster ag-cluster--between">
      <div class="ag-row ag-gap-4">
        <div class="ag-ring ${tone}" data-pct="${pct}"><span>${r.remaining_seconds}</span></div>
        <div><button class="bp-otp" type="button" data-act="copy-totp" aria-label="인증 코드 복사">${esc(formatted)}</button>
        <div class="ag-text-xs ag-text-3">${r.period}초마다 바뀜 · 누르면 복사</div></div>
      </div>
      <button class="ag-btn ag-btn--outline" type="button" data-act="copy-totp"><i class="ph ph-copy"></i>코드 복사</button>
    </div>`;
  paint(box);
}
async function startTotpUpdates(entry) {
  stopTotpUpdates();
  if (!entry?.has_totp) { renderTotpEmpty(); return; }
  const tick = async () => {
    if (!currentEntry || currentEntry.id !== entry.id) { stopTotpUpdates(); return; }
    try {
      const r = await invoke("entry_totp_code", { entryId: entry.id });
      if (!r) { renderTotpEmpty(); stopTotpUpdates(); return; }
      renderTotpActive(r);
    } catch (e) {
      stopTotpUpdates();
      const box = $("totp-card");
      if (box) box.innerHTML = totpHeadHtml() + `<div class="ag-empty ag-empty--error ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-warning-circle"></i></span><div class="ag-empty__title">코드를 만들지 못했습니다</div><p>${esc(errOf(e))}</p></div>`;
    }
  };
  await tick();
  totpInterval = setInterval(tick, 1000);
}

// ---- 메모 ----
async function loadNotes(entryId) {
  try {
    const n = await invoke("get_entry_notes", { entryId });
    if ($("notes-edit")) $("notes-edit").value = n || "";
  } catch (_) { if ($("notes-edit")) $("notes-edit").value = ""; }
}
let notesHintTimer = null;
async function saveNotes() {
  if (!currentEntry) return;
  try {
    await invoke("set_entry_notes", { entryId: currentEntry.id, notes: $("notes-edit").value });
    $("notes-save-btn").disabled = true;
    $("notes-saved-hint").textContent = "저장됨";
    clearTimeout(notesHintTimer);
    notesHintTimer = setTimeout(() => { if ($("notes-saved-hint")) $("notes-saved-hint").textContent = ""; }, 2000);
  } catch (err) { toast(errOf(err), "err"); }
}

// ---- 버전 이력 ----
async function loadVersions(entryId) {
  const box = $("versions-box"); if (!box) return;
  let versions = [];
  try { versions = await invoke("list_versions", { entryId }); }
  catch (e) {
    box.innerHTML = `<div class="ag-empty ag-empty--error ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-warning-circle"></i></span><div class="ag-empty__title">이력을 불러오지 못했습니다</div><p>${esc(errOf(e))}</p></div>`;
    return;
  }
  if (!versions.length) { box.innerHTML = `<div class="ag-empty ag-empty--sm"><div class="ag-empty__title">이력이 없습니다</div></div>`; return; }
  box.innerHTML = `
    <div class="ag-table-wrap">
      <table class="ag-table ag-table--dense">
        <thead><tr><th>버전</th><th>바꾼 때</th><th>사유</th><th class="ag-th--actions"><span class="ag-sr-only">작업</span></th></tr></thead>
        <tbody>${versions.map((v) => `
          <tr>
            <td><span class="ag-row ag-gap-2"><span class="ag-mono">v${v.version}</span>${v.is_current ? '<span class="ag-badge ag-badge--sm ag-badge--accent">현재</span>' : ""}</span></td>
            <td class="ag-num ag-text-2">${esc(fmtDate(v.created_at))}</td>
            <td class="ag-td--truncate"><span title="${esc(v.reason || "")}">${v.reason ? esc(v.reason) : '<span class="ag-text-3">—</span>'}</span></td>
            <td class="ag-td--actions"><div class="ag-cluster ag-cluster--nowrap">
              <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-act="v-reveal" data-version="${v.version}" aria-label="v${v.version} 보기" data-tip="보기"><i class="ph ph-eye"></i></button>
              <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-act="v-copy" data-version="${v.version}" aria-label="v${v.version} 복사" data-tip="복사"><i class="ph ph-copy"></i></button>
              ${v.is_current ? "" : `<button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-act="v-restore" data-version="${v.version}" aria-label="v${v.version} 으로 되돌리기" data-tip="되돌리기"><i class="ph ph-arrow-counter-clockwise"></i></button>`}
            </div></td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

async function onVersionAction(act, v, entry) {
  if (!Number.isFinite(v)) return;
  if (act === "v-copy") {
    await copyText(await invoke("reveal_version_secret", { entryId: entry.id, version: v }));
    toast(`v${v} 을(를) 복사했습니다`, "ok");
  } else if (act === "v-reveal") {
    const sec = await invoke("reveal_version_secret", { entryId: entry.id, version: v });
    const ok = await showDialog({
      title: `v${v} 비밀번호`,
      bodyHtml: `<input class="ag-input ag-input--mono" readonly value="${esc(sec)}" aria-label="비밀번호" />`,
      primaryLabel: "복사", secondaryLabel: "닫기",
    });
    if (ok) { await copyText(sec); toast(`v${v} 을(를) 복사했습니다`, "ok"); }
  } else if (act === "v-restore") {
    const ok = await showDialog({
      title: `v${v} 으로 되돌리기`,
      bodyText: `v${v} 의 비밀번호를 새 버전으로 기록합니다. 현재 값도 이력에 그대로 남습니다.`,
      primaryLabel: "되돌리기", secondaryLabel: "취소",
    });
    if (!ok) return;
    const newV = await invoke("restore_version", { entryId: entry.id, version: v });
    toast(`v${v} 을(를) v${newV} 로 되돌렸습니다`, "ok");
    await refreshList();
  }
}

// ============================================================ 공용 확인 · 입력 대화상자
function showDialog({ title, bodyHtml, bodyText, primaryLabel, secondaryLabel, tertiaryLabel, danger, validate }) {
  return new Promise((resolve) => {
    const d = $("modal-dialog");
    $("dialog-title").textContent = title || "";
    $("dialog-body").innerHTML = bodyHtml || (bodyText ? `<p class="ag-text-2">${esc(bodyText)}</p>` : "");
    const foot = $("dialog-footer");
    foot.innerHTML = "";
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; d.removeEventListener("close", onClose); closeDialog(d); resolve(v); };
    const onClose = () => done(false);
    d.addEventListener("close", onClose);
    const errBox = document.createElement("p");
    errBox.className = "ag-field__error"; errBox.hidden = true; errBox.setAttribute("role", "alert");
    $("dialog-body").appendChild(errBox);
    const btn = (label, cls, value) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = `ag-btn ${cls}`; b.textContent = label;
      b.onclick = () => {
        if (value === true && validate) { const msg = validate(); if (msg) { showError(errBox, msg); return; } }
        done(value);
      };
      return b;
    };
    if (tertiaryLabel) { foot.appendChild(btn(tertiaryLabel, "ag-btn--ghost", "tertiary")); const sp = document.createElement("span"); sp.className = "ag-spacer"; foot.appendChild(sp); }
    if (secondaryLabel) foot.appendChild(btn(secondaryLabel, "ag-btn--ghost", false));
    if (primaryLabel) foot.appendChild(btn(primaryLabel, danger ? "ag-btn--danger" : "ag-btn--primary", true));
    paint($("dialog-body"));
    openDialog("modal-dialog");
    const first = $("dialog-body").querySelector("input:not([readonly]), select, textarea");
    setTimeout(() => (first || foot.lastElementChild)?.focus(), 30);
    $("dialog-body").onkeydown = (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT" && primaryLabel) { e.preventDefault(); foot.lastElementChild.click(); }
    };
  });
}

// ============================================================ 건강 검진
async function openHealth() {
  setViewMode("health");
  const box = $("health-content");
  box.innerHTML = `
    <div class="ag-page-header"><div class="ag-page-header__title"><h1>건강 검진</h1><p class="ag-text-2">약하거나 겹치거나 오래된 비밀번호를 찾습니다.</p></div></div>
    <div class="ag-card"><div class="ag-skeleton-card"><div class="ag-skeleton"></div><div class="ag-skeleton"></div><div class="ag-skeleton"></div></div></div>`;
  try { renderHealth(await invoke("analyze_health")); }
  catch (e) {
    box.innerHTML = `<div class="ag-empty ag-empty--error"><span class="ag-empty__icon"><i class="ph ph-warning-circle"></i></span><div class="ag-empty__title">분석하지 못했습니다</div><p>${esc(errOf(e))}</p><div class="ag-empty__actions"><button class="ag-btn ag-btn--outline ag-btn--sm" type="button" id="health-retry"><i class="ph ph-arrows-clockwise"></i>다시 시도</button></div></div>`;
    $("health-retry").onclick = openHealth;
  }
}

function renderHealth(r) {
  const score = r.avg_score || 0;
  const reusedCount = r.reused_groups.reduce((s, g) => s + g.entries.length, 0);
  const row = (id, title, meta, tone) => `
    <a href="#" class="ag-list__item" data-jump="${esc(id)}">
      <span class="ag-list__label"><span class="ag-dot ${tone}"></span><span>${esc(title)}</span></span>
      <span class="ag-text-xs ag-text-3 ag-nowrap">${esc(meta || "")}</span>
    </a>`;
  const empty = (text) => `<div class="ag-empty ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-check-circle"></i></span><div class="ag-empty__title">${text}</div></div>`;
  const stat = (icon, tone, value, label, foot) => `
    <div class="ag-card ag-card--sm ag-col-3 ag-stat-card">
      <div class="ag-stat-card__head"><span class="ag-stat-card__icon ${tone}"><i class="ph ${icon}"></i></span></div>
      <div class="ag-stat ag-stat--sm"><span class="ag-stat__value">${value}</span><span class="ag-stat__label">${label}</span></div>
      <div class="ag-stat-card__foot">${foot}</div>
    </div>`;
  const section = (icon, tone, title, sub, count, body) => `
    <section class="ag-card">
      <div class="ag-card__head"><div class="ag-card__heading"><span class="ag-card__icon ${tone}"><i class="ph ${icon}"></i></span><div><h2 class="ag-card__title">${title}</h2><p class="ag-card__subtitle">${sub}</p></div></div><span class="ag-badge ag-badge--count">${count}</span></div>
      ${body}
    </section>`;

  $("health-content").innerHTML = `
    <div class="ag-page-header">
      <div class="ag-page-header__title"><h1>건강 검진</h1><p class="ag-text-2">분석은 잠금 해제 상태에서 이 기기 안에서만 하며, 평문은 분석 직후 메모리에서 지웁니다.</p></div>
      <div class="ag-page-header__actions"><button class="ag-btn ag-btn--outline" type="button" id="health-refresh"><i class="ph ph-arrows-clockwise"></i>다시 분석</button></div>
    </div>
    <div class="ag-grid">
      ${stat("ph-vault", "", r.total_entries, "전체 항목", "관리 중")}
      ${stat("ph-gauge", "", `${score.toFixed(1)}<small>/4</small>`, "평균 강도", "zxcvbn 점수")}
      ${stat("ph-warning", r.weak.length ? "ag-stat-card__icon--crit" : "ag-stat-card__icon--good", r.weak.length, "약한 비밀번호", "점수 1 이하")}
      ${stat("ph-copy", reusedCount ? "ag-stat-card__icon--warn" : "ag-stat-card__icon--good", reusedCount, "중복 사용", `${r.reused_groups.length}개 묶음`)}
    </div>
    ${section("ph-warning", "ag-card__icon--crit", "약한 비밀번호", "추측하기 쉬워 바로 바꾸는 것이 좋습니다", r.weak.length,
      r.weak.length ? `<div class="ag-list">${r.weak.map((w) => row(w.entry_id, w.title, `점수 ${w.score}/4`, "ag-dot--crit")).join("")}</div>` : empty("약한 비밀번호가 없습니다"))}
    ${section("ph-copy", "ag-card__icon--warn", "중복 사용", "한 곳이 새면 같은 비밀번호를 쓰는 곳이 모두 위험합니다", r.reused_groups.length,
      r.reused_groups.length ? r.reused_groups.map((g) => `
        <div class="ag-stack ag-stack--sm"><div class="ag-eyebrow">${g.entries.length}개 항목이 같은 비밀번호</div>
        <div class="ag-list">${g.entries.map((e) => row(e.entry_id, e.title, "", "ag-dot--warn")).join("")}</div></div>`).join("")
        : empty("중복된 비밀번호가 없습니다"))}
    ${section("ph-hourglass", "ag-card__icon--info", "오래된 비밀번호", "1년 넘게 바꾸지 않았습니다", r.aged.length,
      r.aged.length ? `<div class="ag-list">${r.aged.map((a) => row(a.entry_id, a.title, `${a.age_days}일 전`, "ag-dot--info")).join("")}</div>` : empty("1년 넘은 비밀번호가 없습니다"))}
  `;
  $("health-refresh").onclick = openHealth;
  $("health-content").onclick = (ev) => {
    const t = ev.target.closest("[data-jump]"); if (!t) return;
    ev.preventDefault();
    filter = "all"; searchQuery = ""; $("search").value = "";
    selectedId = t.dataset.jump;
    setViewMode("entry");
    renderList();
  };
}

// ============================================================ 휴지통
async function openTrash() {
  setViewMode("trash");
  const box = $("trash-content");
  box.innerHTML = `<div class="ag-page-header"><div class="ag-page-header__title"><h1>휴지통</h1></div></div><div class="ag-card"><div class="ag-skeleton-card"><div class="ag-skeleton"></div><div class="ag-skeleton"></div><div class="ag-skeleton"></div></div></div>`;
  let items = [];
  try { items = await invoke("list_trash"); }
  catch (e) {
    box.innerHTML = `<div class="ag-empty ag-empty--error"><span class="ag-empty__icon"><i class="ph ph-warning-circle"></i></span><div class="ag-empty__title">휴지통을 불러오지 못했습니다</div><p>${esc(errOf(e))}</p><div class="ag-empty__actions"><button class="ag-btn ag-btn--outline ag-btn--sm" type="button" id="trash-retry">다시 시도</button></div></div>`;
    $("trash-retry").onclick = openTrash;
    return;
  }
  trashCount = items.length;
  $("count-trash").textContent = trashCount; $("count-trash").hidden = !trashCount;
  const days = appSettings?.trash_retention_days ?? 30;
  box.innerHTML = `
    <div class="ag-page-header">
      <div class="ag-page-header__title"><h1>휴지통</h1><p class="ag-text-2">지운 항목은 ${days}일 동안 여기 남고, 그 뒤 잠금 해제 때 영구 삭제됩니다.</p></div>
      <div class="ag-page-header__actions">${items.length ? '<button class="ag-btn ag-btn--outline ag-btn--danger" type="button" id="trash-empty"><i class="ph ph-trash"></i>비우기</button>' : ""}</div>
    </div>
    ${items.length ? `
    <section class="ag-card ag-card--flush">
      <div class="ag-table-wrap">
        <table class="ag-table ag-table--dense">
          <thead><tr><th>항목</th><th>지운 때</th><th class="ag-th--actions"><span class="ag-sr-only">작업</span></th></tr></thead>
          <tbody>${items.map((t) => `
            <tr>
              <td><div class="bp-item"><span class="ag-avatar ag-avatar--sm ag-avatar--neutral">${initialOf(t.title)}</span><div class="bp-item__body"><div class="bp-item__title"><span>${esc(t.title)}</span></div><div class="bp-item__sub">${esc(t.username || t.url || "")}</div></div></div></td>
              <td class="ag-num ag-text-2">${esc(fmtDate(t.deleted_at))}</td>
              <td class="ag-td--actions"><div class="ag-cluster ag-cluster--nowrap">
                <button class="ag-btn ag-btn--outline ag-btn--sm" type="button" data-trash-restore="${esc(t.id)}"><i class="ph ph-arrow-u-up-left"></i>복원</button>
                <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--danger ag-btn--sm" type="button" data-trash-purge="${esc(t.id)}" aria-label="영구 삭제" data-tip="영구 삭제"><i class="ph ph-trash"></i></button>
              </div></td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>` : `<div class="ag-empty"><span class="ag-empty__icon"><i class="ph ph-trash"></i></span><div class="ag-empty__title">휴지통이 비어 있습니다</div><p>지운 항목이 여기에 모입니다.</p></div>`}`;
  box.onclick = async (ev) => {
    const r = ev.target.closest("[data-trash-restore]");
    const p = ev.target.closest("[data-trash-purge]");
    const all = ev.target.closest("#trash-empty");
    try {
      if (r) {
        await invoke("restore_entry", { entryId: r.dataset.trashRestore });
        toast("복원했습니다", "ok");
        await refreshList(); await openTrash();
      } else if (p) {
        if (!(await showDialog({ title: "영구 삭제", bodyText: "비밀번호 이력까지 모두 지웁니다. 되돌릴 수 없습니다.", primaryLabel: "영구 삭제", secondaryLabel: "취소", danger: true }))) return;
        await invoke("purge_entry", { entryId: p.dataset.trashPurge });
        toast("영구 삭제했습니다", "ok");
        await openTrash();
      } else if (all) {
        if (!(await showDialog({ title: "휴지통 비우기", bodyText: `${items.length}개 항목을 이력과 함께 영구 삭제합니다. 되돌릴 수 없습니다.`, primaryLabel: "비우기", secondaryLabel: "취소", danger: true }))) return;
        toast(`${await invoke("empty_trash")}개를 영구 삭제했습니다`, "ok");
        await openTrash();
      }
    } catch (e) { toast(errOf(e), "err"); }
  };
}

// ============================================================ 새 항목
function openNewModal() {
  if (!isUnlockedView()) return;
  ["m-title", "m-username", "m-url", "m-secret", "m-notes"].forEach((id) => { $(id).value = ""; });
  $("m-secret").type = "password"; $("m-reveal").setAttribute("aria-pressed", "false"); $("m-reveal").innerHTML = '<i class="ph ph-eye"></i>';
  $("m-rotation").value = "90";
  clearError($("m-msg"));
  renderStrength($("m-strength"), null);
  $("candidates").innerHTML = "";
  const defaultGroup = filter.startsWith("group:") ? parseInt(filter.split(":")[1], 10) : null;
  $("m-group").innerHTML = `<option value="">그룹 없음</option>` +
    groups.map((g) => `<option value="${g.id}" ${g.id === defaultGroup ? "selected" : ""}>${esc(g.name)}</option>`).join("");
  openDialog("modal-new");
  setTimeout(() => $("m-title").focus(), 30);
}
$("new-btn").addEventListener("click", openNewModal);
$("empty-new").addEventListener("click", openNewModal);
bindReveal("m-reveal", "m-secret");
bindStrength("m-secret", "m-strength");

$("m-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const title = $("m-title").value.trim(), secret = $("m-secret").value;
  const m = $("m-msg"); clearError(m);
  if (!title) return showError(m, "이름을 입력하세요.");
  if (!secret) return showError(m, "비밀번호를 입력하거나 생성하세요.");
  try {
    const id = await invoke("create_entry", {
      title, username: $("m-username").value.trim() || null, url: $("m-url").value.trim() || null, secret,
    });
    if ($("m-group").value) await invoke("assign_entry_group", { entryId: id, groupId: parseInt($("m-group").value, 10) });
    if ($("m-notes").value.trim()) await invoke("set_entry_notes", { entryId: id, notes: $("m-notes").value });
    if ($("m-rotation").value) await invoke("set_rotation_days", { entryId: id, days: parseInt($("m-rotation").value, 10) });
    $("m-secret").value = ""; $("m-notes").value = "";
    closeDialog("modal-new");
    selectedId = id;
    await refreshList();
    toast("항목을 추가했습니다", "ok");
  } catch (e) { showError(m, errOf(e)); }
});

// ---- 생성기 ----
let genMode = "Random";
function setGenMode(mode) {
  genMode = mode;
  $("tab-random").classList.toggle("is-active", mode === "Random");
  $("tab-passphrase").classList.toggle("is-active", mode === "Passphrase");
  $("random-controls").hidden = mode !== "Random";
  $("passphrase-controls").hidden = mode !== "Passphrase";
}
$("tab-random").addEventListener("click", () => setGenMode("Random"));
$("tab-passphrase").addEventListener("click", () => setGenMode("Passphrase"));
[["gen-length", "gen-length-val"], ["gen-repeat", "gen-repeat-val"], ["gen-words", "gen-words-val"], ["cp-len", "cp-len-val"]]
  .forEach(([s, l]) => { const el = $(s), sync = () => { $(l).textContent = el.value; }; el.addEventListener("input", sync); sync(); });

function buildPolicy() {
  const mode = genMode === "Random"
    ? { kind: "Random" }
    : { kind: "Passphrase", words: parseInt($("gen-words").value, 10), separator: $("gen-sep").value || "-", capitalize: $("gen-cap").checked };
  return {
    name: "ui", length: parseInt($("gen-length").value, 10),
    lower: $("gen-lower").checked, upper: $("gen-upper").checked, digit: $("gen-digit").checked, symbol: $("gen-symbol").checked,
    symbol_set: null, exclude_chars: "", require_each_class: $("gen-each").checked, readable: $("gen-readable").checked,
    max_repeat: parseInt($("gen-repeat").value, 10), dictionary_block: true, mode,
  };
}
function quickPolicy(length) {
  return {
    name: "quick", length, lower: true, upper: true, digit: true, symbol: true, symbol_set: null, exclude_chars: "",
    require_each_class: true, readable: true, max_repeat: 2, dictionary_block: true, mode: { kind: "Random" },
  };
}
function renderCandidates(boxId, items, onPick) {
  const box = $(boxId);
  box.innerHTML = items.map((c, i) => `
    <div class="ag-list__item bp-candidate">
      <span class="bp-candidate__pw">${esc(c.password)}</span>
      <span class="ag-badge ag-badge--sm ${c.strength.score <= 1 ? "ag-badge--crit" : c.strength.score === 2 ? "ag-badge--warn" : "ag-badge--good"}">${esc(c.strength.label)}</span>
      <button class="ag-btn ag-btn--outline ag-btn--sm" type="button" data-pick="${i}">사용</button>
    </div>`).join("");
  box.onclick = (e) => { const b = e.target.closest("[data-pick]"); if (b) onPick(items[parseInt(b.dataset.pick, 10)].password); };
}
async function pickInto(inputId, strengthId, pw) {
  $(inputId).value = pw;
  $(inputId).dispatchEvent(new Event("input"));
  try { renderStrength($(strengthId), await invoke("estimate_strength", { password: pw })); } catch (_) {}
}
$("gen-btn").addEventListener("click", async () => {
  try {
    const items = await invoke("generate_passwords", { policy: buildPolicy(), count: 5 });
    renderCandidates("candidates", items, (pw) => pickInto("m-secret", "m-strength", pw));
  } catch (e) { toast(errOf(e), "err"); }
});
$("m-gen-quick").addEventListener("click", async () => {
  try {
    const [c] = await invoke("generate_passwords", { policy: buildPolicy(), count: 1 });
    $("m-secret").type = "text"; $("m-reveal").setAttribute("aria-pressed", "true"); $("m-reveal").innerHTML = '<i class="ph ph-eye-slash"></i>';
    await pickInto("m-secret", "m-strength", c.password);
  } catch (e) { toast(errOf(e), "err"); }
});

// ============================================================ 비밀번호 변경
function openChangeModal() {
  if (!currentEntry) return;
  $("cp-sub").textContent = `${currentEntry.title} — 이전 값은 이력에 남습니다.`;
  $("cp-secret").value = ""; $("cp-secret").type = "password";
  $("cp-reveal").setAttribute("aria-pressed", "false"); $("cp-reveal").innerHTML = '<i class="ph ph-eye"></i>';
  $("cp-reason").value = "";
  clearError($("cp-msg"));
  renderStrength($("cp-strength"), null);
  $("cp-candidates").innerHTML = "";
  openDialog("modal-change");
  setTimeout(() => $("cp-secret").focus(), 30);
}
bindReveal("cp-reveal", "cp-secret");
bindStrength("cp-secret", "cp-strength");
$("cp-gen-btn").addEventListener("click", async () => {
  try {
    const items = await invoke("generate_passwords", { policy: quickPolicy(parseInt($("cp-len").value, 10)), count: 5 });
    renderCandidates("cp-candidates", items, (pw) => pickInto("cp-secret", "cp-strength", pw));
  } catch (e) { toast(errOf(e), "err"); }
});
$("cp-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!currentEntry) return;
  const m = $("cp-msg"); clearError(m);
  const secret = $("cp-secret").value;
  if (!secret) return showError(m, "새 비밀번호를 입력하세요.");
  try {
    const newV = await invoke("update_secret", { entryId: currentEntry.id, newSecret: secret, reason: $("cp-reason").value.trim() || null });
    $("cp-secret").value = "";
    closeDialog("modal-change");
    toast(`v${newV} 로 바꿨습니다`, "ok");
    await refreshList();
  } catch (e) { showError(m, errOf(e)); }
});

// ============================================================ TOTP 설정
function openTotpModal() {
  if (!currentEntry) return;
  $("totp-input").value = "";
  clearError($("totp-msg"));
  openDialog("modal-totp");
  setTimeout(() => $("totp-input").focus(), 30);
}
$("totp-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!currentEntry) return;
  const input = $("totp-input").value.trim(), m = $("totp-msg"); clearError(m);
  if (!input) return showError(m, "otpauth URL 또는 base32 시크릿을 입력하세요.");
  try {
    await invoke("set_entry_totp", { entryId: currentEntry.id, input });
    $("totp-input").value = "";
    closeDialog("modal-totp");
    toast("2단계 인증을 설정했습니다", "ok");
    await refreshList();
  } catch (e) { showError(m, errOf(e)); }
});

// ============================================================ 그룹 관리
function renderPalette() {
  const wrap = $("g-palette");
  wrap.innerHTML = GROUP_COLORS.map((c) =>
    `<button type="button" class="bp-swatch" role="radio" data-dot="${c}" data-color="${c}" aria-pressed="${c === pickedGroupColor}" aria-checked="${c === pickedGroupColor}" aria-label="색 ${c}"></button>`).join("");
  paint(wrap);
}
$("g-palette").addEventListener("click", (e) => {
  const b = e.target.closest(".bp-swatch"); if (!b) return;
  pickedGroupColor = b.dataset.color;
  $("g-palette").querySelectorAll(".bp-swatch").forEach((s) => {
    const on = s.dataset.color === pickedGroupColor;
    s.setAttribute("aria-pressed", String(on)); s.setAttribute("aria-checked", String(on));
  });
});
function renderGroupsList() {
  const box = $("g-list");
  if (!groups.length) {
    box.innerHTML = `<div class="ag-empty ag-empty--sm"><span class="ag-empty__icon"><i class="ph ph-folders"></i></span><div class="ag-empty__title">그룹이 없습니다</div><p>업무 · 금융 · 가족처럼 묶어 두면 찾기 쉽습니다.</p></div>`;
    return;
  }
  box.innerHTML = groups.map((g) => `
    <div class="ag-list__item" data-gid="${g.id}">
      <span class="ag-list__label"><i class="ph-fill ph-folder-simple bp-group-icon" data-dot="${esc(g.color || "#8a8f98")}"></i><span class="bp-gname">${esc(g.name)}</span></span>
      <span class="ag-cluster ag-cluster--nowrap">
        <span class="ag-text-xs ag-text-3">${g.entry_count}개</span>
        <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-gact="recolor" aria-label="색 바꾸기" data-tip="색 바꾸기"><i class="ph ph-palette"></i></button>
        <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--sm" type="button" data-gact="rename" aria-label="이름 바꾸기" data-tip="이름 바꾸기"><i class="ph ph-pencil-simple"></i></button>
        <button class="ag-btn ag-btn--icon ag-btn--ghost ag-btn--danger ag-btn--sm" type="button" data-gact="delete" aria-label="삭제" data-tip="삭제"><i class="ph ph-trash"></i></button>
      </span>
    </div>`).join("");
  paint(box);
}
function openGroupsModal() {
  $("g-name").value = ""; clearError($("g-msg"));
  renderPalette(); renderGroupsList();
  openDialog("modal-groups");
  setTimeout(() => $("g-name").focus(), 30);
}
$("group-mgr-btn").addEventListener("click", openGroupsModal);
$("g-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const name = $("g-name").value.trim(), m = $("g-msg"); clearError(m);
  if (!name) return showError(m, "그룹 이름을 입력하세요.");
  try {
    await invoke("create_group", { name, color: pickedGroupColor });
    $("g-name").value = "";
    await refreshList(); renderGroupsList();
    toast(`그룹 "${name}" 을(를) 만들었습니다`, "ok");
  } catch (e) { showError(m, errOf(e)); }
});
$("g-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-gact]"); if (!btn) return;
  const gid = parseInt(btn.closest("[data-gid]").dataset.gid, 10);
  const group = groups.find((g) => g.id === gid); if (!group) return;
  try {
    if (btn.dataset.gact === "rename") {
      const ok = await showDialog({
        title: "그룹 이름 바꾸기",
        bodyHtml: `<div class="ag-field"><label class="ag-label" for="gr-name">이름</label><input class="ag-input" id="gr-name" value="${esc(group.name)}" /></div>`,
        primaryLabel: "저장", secondaryLabel: "취소",
        validate: () => ($("gr-name").value.trim() ? null : "이름을 입력하세요"),
      });
      if (!ok) { openDialog("modal-groups"); return; }
      await invoke("rename_group", { groupId: gid, name: $("gr-name").value.trim() });
      await refreshList(); renderGroupsList(); openDialog("modal-groups");
    } else if (btn.dataset.gact === "delete") {
      const ok = await showDialog({
        title: "그룹 삭제",
        bodyText: `"${group.name}" 그룹을 지웁니다. 안에 있던 ${group.entry_count}개 항목은 미분류로 옮겨집니다.`,
        primaryLabel: "삭제", secondaryLabel: "취소", danger: true,
      });
      if (ok) {
        await invoke("delete_group", { groupId: gid });
        if (filter === `group:${gid}`) filter = "all";
        await refreshList(); renderGroupsList();
        toast("그룹을 지웠습니다", "ok");
      }
      openDialog("modal-groups");
    } else if (btn.dataset.gact === "recolor") {
      const idx = GROUP_COLORS.indexOf(group.color);
      await invoke("set_group_color", { groupId: gid, color: GROUP_COLORS[(idx + 1) % GROUP_COLORS.length] });
      await refreshList(); renderGroupsList();
    }
  } catch (err) { toast(errOf(err), "err"); }
});

// ============================================================ 백업 · 복구
let backupMode = "export";
function openBackupModal(mode) {
  backupMode = mode;
  $("bk-pw").value = ""; clearError($("bk-msg"));
  const exp = mode === "export";
  $("bk-title").textContent = exp ? "백업 내보내기" : "백업에서 복구";
  $("bk-desc").textContent = exp
    ? "입력한 비밀번호로 봉인한 .bpvault 파일을 만듭니다."
    : "고른 .bpvault 파일로 현재 Vault 를 바꿉니다.";
  $("bk-label").textContent = exp ? "봉인할 비밀번호 (보통 마스터 비밀번호)" : "백업 파일의 비밀번호";
  $("bk-note").hidden = exp;
  $("bk-go").textContent = exp ? "파일 저장…" : "파일 고르기…";
  openDialog("modal-backup");
  setTimeout(() => $("bk-pw").focus(), 30);
}
$("backup-btn").addEventListener("click", () => openBackupModal("export"));
$("restore-btn").addEventListener("click", () => openBackupModal("import"));
$("error-restore").addEventListener("click", () => openBackupModal("import"));
$("bk-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const pw = $("bk-pw").value, m = $("bk-msg"); clearError(m);
  if (!pw) return showError(m, "비밀번호를 입력하세요.");
  try {
    if (backupMode === "export") {
      const res = await invoke("export_vault", { password: pw });
      closeDialog("modal-backup");
      toast(res ? `백업을 저장했습니다 — ${res.path}` : "저장을 취소했습니다", res ? "ok" : "info");
    } else {
      const res = await invoke("import_vault", { password: pw });
      closeDialog("modal-backup");
      if (res) {
        toast(`복구했습니다${res.backup_kept_at ? ` — 이전 파일 ${res.backup_kept_at}` : ""}. 마스터 비밀번호로 잠금을 해제하세요.`, "ok");
        await refreshStatus();
      } else toast("선택을 취소했습니다");
    }
  } catch (e) { showError(m, errOf(e)); }
});

// ============================================================ CSV
function openCsvModal() {
  $("csv-input").value = ""; clearError($("csv-msg"));
  openDialog("modal-csv");
  setTimeout(() => $("csv-input").focus(), 30);
}
$("csv-btn").addEventListener("click", openCsvModal);
$("csv-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const text = $("csv-input").value, m = $("csv-msg"); clearError(m);
  if (!text.trim()) return showError(m, "CSV 내용을 붙여 넣으세요.");
  $("csv-go").disabled = true;
  try {
    const r = await invoke("import_csv", { csvText: text });
    $("csv-input").value = "";
    closeDialog("modal-csv");
    const parts = [`${r.imported}개 추가`];
    if (r.created_groups) parts.push(`새 그룹 ${r.created_groups}`);
    if (r.duplicates) parts.push(`중복 ${r.duplicates} 건너뜀`);
    if (r.skipped) parts.push(`오류로 건너뜀 ${r.skipped}`);
    if (r.errors?.length) console.warn("CSV import errors:", r.errors);
    toast(parts.join(" · "), "ok");
    notify("BoxPassword", parts.join(" · "));
    await refreshList();
  } catch (e) { showError(m, errOf(e)); }
  finally { $("csv-go").disabled = false; }
});

// ============================================================ 설정 — 로컬(UI) 값
const PREFS_KEY = "boxpassword.prefs.v1";
const DEFAULT_PREFS = { autoLockMs: 5 * 60 * 1000, lockOnBlur: false, lockOnSleep: true, notifications: true, clipboardMs: 30_000 };
function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    if (!p) return { ...DEFAULT_PREFS };
    return {
      autoLockMs: Number.isFinite(p.autoLockMs) ? p.autoLockMs : DEFAULT_PREFS.autoLockMs,
      lockOnBlur: !!p.lockOnBlur,
      lockOnSleep: p.lockOnSleep !== undefined ? !!p.lockOnSleep : true,
      notifications: p.notifications !== undefined ? !!p.notifications : true,
      clipboardMs: Number.isFinite(p.clipboardMs) && p.clipboardMs >= 1000 ? p.clipboardMs : 30_000,
    };
  } catch { return { ...DEFAULT_PREFS }; }
}
function savePrefs(p) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); }
  catch (e) { toast("설정 저장 실패: " + errOf(e), "err"); }
}
let prefs = loadPrefs();
function setMsg(text) { $("set-msg").textContent = text || ""; }

// ---- 설정 — 백엔드(app_settings) 값 ----
let appSettings = null;
function selectValue(sel, value) {
  if (![...sel.options].some((o) => o.value === String(value))) {
    const o = document.createElement("option"); o.value = String(value); o.textContent = String(value); sel.appendChild(o);
  }
  sel.value = String(value);
}
function renderAppSettings(v) {
  appSettings = v;
  $("set-backup-auto").checked = !!v.backup_auto;
  selectValue($("set-backup-interval"), v.backup_interval_days);
  selectValue($("set-backup-keep"), v.backup_keep);
  selectValue($("set-trash-days"), v.trash_retention_days);
  $("set-backup-dir").value = v.backup_dir_effective;
  $("set-backup-last").textContent = v.backup_last_at ? fmtDate(v.backup_last_at) : "없음";
  $("set-update-auto").checked = !!v.update_auto_check;
  ["set-backup-interval", "set-backup-keep"].forEach((id) => { $(id).disabled = !v.backup_auto; });
}
async function loadAppSettings() {
  try { renderAppSettings(await invoke("get_settings")); }
  catch (e) { console.error("[BoxPassword] get_settings failed:", e); }
}
async function saveAppSettings(patch, okText) {
  if (!appSettings) return;
  const next = {
    update_auto_check: appSettings.update_auto_check, update_skip_version: appSettings.update_skip_version ?? null,
    backup_auto: appSettings.backup_auto, backup_dir: appSettings.backup_dir ?? null,
    backup_interval_days: appSettings.backup_interval_days, backup_keep: appSettings.backup_keep,
    backup_last_at: appSettings.backup_last_at ?? null, trash_retention_days: appSettings.trash_retention_days,
    ...patch,
  };
  try { renderAppSettings(await invoke("set_settings", { settings: next })); if (okText) setMsg(okText); }
  catch (e) { setMsg(""); toast(errOf(e), "err"); }
}

async function openSettings(tab) {
  prefs = loadPrefs();
  $("set-autolock").value = String(prefs.autoLockMs);
  $("set-lockonblur").checked = prefs.lockOnBlur;
  $("set-locksleep").checked = prefs.lockOnSleep;
  $("set-notify").checked = prefs.notifications;
  $("set-clipboard").value = String(prefs.clipboardMs);
  setMsg("");
  syncThemeSegment();
  loadAppSettings();
  invoke("app_version").then((v) => { $("set-version").textContent = `v${v}`; }).catch(() => {});
  invoke("vault_status").then((s) => { $("set-vault-path").textContent = s.path; }).catch(() => {});
  try { $("set-keychain").checked = !!(await invoke("keychain_status")).present; } catch (_) { $("set-keychain").checked = false; }
  if (tab) document.querySelector(`#modal-settings [data-ag-tab="${tab}"]`)?.click();
  openDialog("modal-settings");
}
$("settings-btn").addEventListener("click", () => openSettings());

$("set-autolock").addEventListener("change", (e) => {
  prefs.autoLockMs = parseInt(e.target.value, 10) || 0; savePrefs(prefs); pushLockPolicy();
  setMsg(`자동 잠금: ${e.target.options[e.target.selectedIndex].textContent}`);
});
$("set-lockonblur").addEventListener("change", (e) => { prefs.lockOnBlur = e.target.checked; savePrefs(prefs); setMsg(`다른 앱으로 전환하면 잠그기: ${e.target.checked ? "켬" : "끔"}`); });
$("set-locksleep").addEventListener("change", (e) => { prefs.lockOnSleep = e.target.checked; savePrefs(prefs); pushLockPolicy(); setMsg(`잠자기 후 잠그기: ${e.target.checked ? "켬" : "끔"}`); });
$("set-clipboard").addEventListener("change", (e) => {
  prefs.clipboardMs = parseInt(e.target.value, 10) || 30000; savePrefs(prefs);
  setMsg(`클립보드 자동 비우기: ${e.target.options[e.target.selectedIndex].textContent}`);
});
$("set-notify").addEventListener("change", async (e) => {
  prefs.notifications = e.target.checked; savePrefs(prefs);
  if (prefs.notifications) await ensureNotificationPermission();
  setMsg(`시스템 알림: ${e.target.checked ? "켬" : "끔"}`);
});
$("set-keychain").addEventListener("change", async (e) => {
  try {
    if (e.target.checked) {
      await invoke("keychain_save_current");
      const st = await invoke("keychain_status");
      if (!st.present) throw new Error(`저장했지만 다시 읽지 못했습니다 — ${st.reason || "원인 불명"}. macOS 권한 창에서 거부했을 수 있습니다.`);
      setMsg("자동 잠금 해제를 켰습니다 — 다음 실행부터 자동으로 열립니다");
    } else {
      await invoke("keychain_clear");
      setMsg("자동 잠금 해제를 껐습니다");
    }
  } catch (err) { e.target.checked = !e.target.checked; setMsg(""); toast(errOf(err), "err"); }
});
$("set-backup-auto").addEventListener("change", (e) => saveAppSettings({ backup_auto: e.target.checked }, `자동 백업: ${e.target.checked ? "켬" : "끔"}`));
$("set-backup-interval").addEventListener("change", (e) => saveAppSettings({ backup_interval_days: parseInt(e.target.value, 10) }, "백업 주기를 바꿨습니다"));
$("set-backup-keep").addEventListener("change", (e) => saveAppSettings({ backup_keep: parseInt(e.target.value, 10) }, "보관 개수를 바꿨습니다 — 다음 백업 때 정리합니다"));
$("set-trash-days").addEventListener("change", (e) => saveAppSettings({ trash_retention_days: parseInt(e.target.value, 10) }, "휴지통 보관 기간을 바꿨습니다"));
$("set-update-auto").addEventListener("change", (e) => saveAppSettings({ update_auto_check: e.target.checked }, `업데이트 자동 확인: ${e.target.checked ? "켬" : "끔"}`));
$("set-backup-pick").addEventListener("click", async () => {
  try { const dir = await invoke("pick_backup_dir"); if (dir) await saveAppSettings({ backup_dir: dir }, "백업 폴더를 바꿨습니다"); }
  catch (e) { toast(errOf(e), "err"); }
});
$("set-backup-reset").addEventListener("click", () => saveAppSettings({ backup_dir: null }, "기본 백업 폴더로 되돌렸습니다"));
$("set-backup-open").addEventListener("click", async () => { try { await invoke("open_backup_dir"); } catch (e) { toast(errOf(e), "err"); } });
$("set-backup-now").addEventListener("click", async () => {
  const b = $("set-backup-now"); b.disabled = true; setMsg("백업하는 중…");
  try { const r = await invoke("backup_now"); setMsg(`백업했습니다 — ${r.path}`); await loadAppSettings(); }
  catch (e) { setMsg(""); toast(errOf(e), "err"); }
  finally { b.disabled = false; }
});
$("set-change-master").addEventListener("click", () => { closeDialog("modal-settings"); openMasterModal(); });

// ---- 테마 ----
const THEME_KEY = "boxpassword.theme";
function getThemePref() { try { return localStorage.getItem(THEME_KEY) || "auto"; } catch (_) { return "auto"; } }
function applyTheme(pref) {
  const dark = pref === "dark" || (pref === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark) document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", "light");
  try { localStorage.setItem("ag-theme", dark ? "dark" : "light"); } catch (_) {}
  $("theme-icon-auto").hidden = pref !== "auto";
  $("theme-icon-light").hidden = pref !== "light";
  $("theme-icon-dark").hidden = pref !== "dark";
  const label = pref === "auto" ? "시스템 설정" : pref === "light" ? "라이트" : "다크";
  $("theme-btn").setAttribute("aria-label", `테마: ${label} — 눌러서 바꾸기`);
  $("theme-btn").dataset.tip = `테마: ${label}`;
  syncThemeSegment();
}
function setThemePref(p) { try { localStorage.setItem(THEME_KEY, p); } catch (_) {} applyTheme(p); }
function syncThemeSegment() {
  const pref = getThemePref();
  document.querySelectorAll("#set-theme [data-theme-pref]").forEach((b) => b.classList.toggle("is-active", b.dataset.themePref === pref));
}
$("theme-btn").addEventListener("click", () => {
  const cur = getThemePref();
  setThemePref(cur === "auto" ? "light" : cur === "light" ? "dark" : "auto");
});
$("set-theme").addEventListener("click", (e) => { const b = e.target.closest("[data-theme-pref]"); if (b) setThemePref(b.dataset.themePref); });
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (getThemePref() === "auto") applyTheme("auto"); });
applyTheme(getThemePref());

// ============================================================ 마스터 비밀번호 변경
function openMasterModal() {
  ["mp-old", "mp-new", "mp-new2"].forEach((id) => { $(id).value = ""; });
  clearError($("mp-msg")); renderStrength($("mp-strength"), null);
  openDialog("modal-master");
  setTimeout(() => $("mp-old").focus(), 30);
}
bindStrength("mp-new", "mp-strength");
$("mp-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const oldp = $("mp-old").value, newp = $("mp-new").value, newp2 = $("mp-new2").value, m = $("mp-msg"); clearError(m);
  if (!oldp) return showError(m, "현재 비밀번호를 입력하세요.");
  if (newp.length < 8) return showError(m, "새 비밀번호는 8자 이상이어야 합니다.");
  if (newp !== newp2) return showError(m, "새 비밀번호 확인이 일치하지 않습니다.");
  if (newp === oldp) return showError(m, "새 비밀번호가 지금과 같습니다.");
  $("mp-save").disabled = true;
  try {
    await invoke("change_master_password", { oldPassword: oldp, newPassword: newp });
    closeDialog("modal-master");
    toast("마스터 비밀번호를 바꿨습니다", "ok");
  } catch (e) { showError(m, errOf(e)); }
  finally { $("mp-save").disabled = false; }
});

// ============================================================ 시작 · 잠금
bindStrength("setup-pw", "setup-strength");
$("setup-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const pw = $("setup-pw").value, pw2 = $("setup-pw2").value, m = $("setup-msg"); clearError(m);
  if (pw.length < 8) return showError(m, "8자 이상으로 입력하세요.");
  if (pw !== pw2) return showError(m, "두 입력이 일치하지 않습니다.");
  const b = $("setup-btn"); b.disabled = true; b.textContent = "만드는 중… (Argon2id)";
  try {
    await invoke("initialize_vault", { password: pw });
    $("setup-pw").value = ""; $("setup-pw2").value = "";
    await refreshStatus();
  } catch (e) { showError(m, errOf(e)); }
  finally { b.disabled = false; b.textContent = "Vault 만들기"; }
});
$("lock-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const pw = $("lock-pw").value, m = $("lock-msg"); clearError(m);
  if (!pw) return;
  const b = $("lock-btn"); b.disabled = true;
  try {
    await invoke("unlock_vault", { password: pw });
    $("lock-pw").value = "";
    await refreshStatus();
  } catch (e) { showError(m, errOf(e)); $("lock-pw").select(); }
  finally { b.disabled = false; }
});
async function lockNow() {
  try { await invoke("lock_vault"); selectedId = null; closeAllDialogs(); await refreshStatus(); }
  catch (e) { toast(errOf(e), "err"); }
}
$("lock-now-btn").addEventListener("click", lockNow);

// ============================================================ 자동 잠금 (판단은 백엔드)
let lastActivityAt = Date.now();
function pushLockPolicy() {
  invoke("set_lock_policy", { policy: { auto_lock_ms: prefs.autoLockMs || 0, lock_on_sleep: !!prefs.lockOnSleep } }).catch(() => {});
  lastActivityAt = Date.now();
}
let lastActivitySentAt = 0;
function noteActivity() {
  lastActivityAt = Date.now();
  if (!isUnlockedView()) return;
  if (lastActivityAt - lastActivitySentAt >= 5000) { lastActivitySentAt = lastActivityAt; invoke("note_activity").catch(() => {}); }
}
["mousemove", "mousedown", "keydown", "wheel", "touchstart"].forEach((ev) => document.addEventListener(ev, noteActivity, { passive: true }));
window.addEventListener("blur", () => { if (prefs.lockOnBlur && isUnlockedView()) lockNow(); });
window.addEventListener("focus", () => { lastActivitySentAt = 0; noteActivity(); });

function fmtMs(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
setInterval(() => {
  const pill = $("autolock-pill");
  if (!isUnlockedView() || !prefs.autoLockMs) { pill.hidden = true; return; }
  const left = prefs.autoLockMs - (Date.now() - lastActivityAt);
  pill.hidden = left > 60_000;    // 마지막 1분만 보인다 — 평소에는 화면을 조용히
  $("autolock-text").textContent = `${fmtMs(left)} 뒤 잠김`;
  pill.classList.toggle("is-warning", left <= 30_000);
}, 500);

// ---- 클립보드 카운트다운 ----
let clipboardTimer = null;
function startClipboardPill(totalMs) {
  stopClipboardPill();
  const start = Date.now();
  $("cb-pill").hidden = false;
  const tick = () => {
    const left = totalMs - (Date.now() - start);
    if (left <= 0) { stopClipboardPill(); return; }
    $("cb-text").textContent = `${Math.ceil(left / 1000)}초 뒤 비움`;
    clipboardTimer = setTimeout(tick, 250);
  };
  tick();
}
function stopClipboardPill() {
  if (clipboardTimer) { clearTimeout(clipboardTimer); clipboardTimer = null; }
  $("cb-pill").hidden = true;
}
$("cb-clear").addEventListener("click", async () => {
  try { await invoke("clear_clipboard"); } catch (_) {}
  stopClipboardPill();
  toast("클립보드를 비웠습니다", "ok");
});

// ============================================================ 업데이트
let lastUpdateInfo = null;
let shownUpdateVersion = null;
async function showUpdateDialog(info) {
  const res = await showDialog({
    title: `새 버전 v${info.version}`,
    bodyHtml: `
      <p class="ag-text-2">지금 v${esc(info.current_version)} → <b>v${esc(info.version)}</b></p>
      ${(info.notes || "").trim() ? `<div class="ag-card ag-card--sm ag-scroll-y--sm"><div class="bp-notes">${esc(info.notes.trim())}</div></div>` : ""}
      <div class="ag-alert ag-alert--info"><i class="ph ph-info"></i><div>설치 전에 Vault 백업(<code>pre-${esc(info.version)}</code>)을 만들고, 잠근 뒤 설치 · 재시작합니다. macOS 에서 키체인 접근을 다시 물으면 「항상 허용」을 누르세요.</div></div>`,
    primaryLabel: "지금 설치", secondaryLabel: "나중에", tertiaryLabel: "이 버전 건너뛰기",
  });
  if (res === "tertiary") {
    try { await invoke("update_skip", { version: info.version }); toast(`v${info.version} 알림을 건너뜁니다`, "ok"); }
    catch (e) { toast(errOf(e), "err"); }
    return;
  }
  if (res === true) installUpdate(info);
}
async function installUpdate(info) {
  showDialog({
    title: `v${info.version} 설치 중`,
    bodyHtml: `<div class="ag-stack"><div class="ag-progress"><div class="ag-progress__bar bp-bar" id="upd-bar"></div></div><p class="ag-text-sm ag-text-2" id="upd-progress">다운로드 준비 중…</p><p class="ag-hint">끝나면 앱이 다시 시작됩니다.</p></div>`,
  });
  try { await invoke("update_install"); }
  catch (e) {
    closeDialog("modal-dialog");
    await showDialog({ title: "업데이트를 설치하지 못했습니다", bodyText: errOf(e), primaryLabel: "확인" });
  }
}
async function checkForUpdate(showResult) {
  const st = $("set-update-state");
  st.textContent = "확인 중…";
  try {
    const info = await invoke("update_check");
    lastUpdateInfo = info;
    if (info.available) { st.textContent = `새 버전 v${info.version}`; shownUpdateVersion = info.version; showUpdateDialog(info); }
    else { st.textContent = "최신 버전"; if (showResult) toast("최신 버전입니다", "ok"); }
  } catch (e) { st.textContent = "확인 실패"; if (showResult) toast(errOf(e), "err"); }
}
$("set-update-check").addEventListener("click", () => checkForUpdate(true));
$("error-update").addEventListener("click", () => checkForUpdate(true));

// ============================================================ 알림
async function ensureNotificationPermission() {
  try {
    const n = window.__TAURI__?.notification; if (!n) return false;
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    return granted;
  } catch (_) { return false; }
}
async function notify(title, body) {
  if (!prefs.notifications) return;
  try {
    const n = window.__TAURI__?.notification; if (!n) return;
    if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== "granted") return;
    n.sendNotification({ title, body });
  } catch (_) {}
}

// ============================================================ 단축키
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if (mod && e.key.toLowerCase() === "l") { e.preventDefault(); if (isUnlockedView()) lockNow(); return; }
  if (!isUnlockedView() || document.querySelector("dialog[open]")) return;
  if (mod && e.key.toLowerCase() === "n") { e.preventDefault(); openNewModal(); }
  else if (mod && e.key.toLowerCase() === "f") { e.preventDefault(); $("search").focus(); $("search").select(); }
  else if (mod && e.key === ",") { e.preventDefault(); openSettings(); }
  else if (!typing && mod && e.key.toLowerCase() === "c" && selectedId && viewMode === "entry" && !window.getSelection()?.toString()) { e.preventDefault(); copySecret(selectedId); }
  else if (!typing && (e.key === "ArrowDown" || e.key === "ArrowUp") && viewMode === "entry") { e.preventDefault(); moveSelection(e.key === "ArrowDown" ? 1 : -1); }
});

// ============================================================ 트레이 · 백엔드 이벤트
if (window.__TAURI__?.event?.listen) {
  const { listen } = window.__TAURI__.event;
  listen("bp:status-changed", () => { selectedId = null; refreshStatus(); }).catch(() => {});
  listen("bp:clipboard-set", (e) => { startClipboardPill((e.payload || 30) * 1000); }).catch(() => {});
  listen("bp:clipboard-cleared", () => { stopClipboardPill(); toast("클립보드를 비웠습니다", "ok"); }).catch(() => {});
  listen("bp:update-available", (event) => {
    const info = event.payload;
    if (!info?.available) return;
    lastUpdateInfo = info;
    $("set-update-state").textContent = `새 버전 v${info.version}`;
    if (shownUpdateVersion === info.version) return;
    shownUpdateVersion = info.version;
    notify("BoxPassword", `새 버전 v${info.version} 이 있습니다.`);
    showUpdateDialog(info);
  }).catch(() => {});
  listen("bp:show-update", () => checkForUpdate(true)).catch(() => {});
  listen("bp:update-progress", (event) => {
    const { downloaded, total } = event.payload || {};
    const el = $("upd-progress"); if (!el) return;
    if (total) {
      const pct = Math.floor((downloaded / total) * 100);
      el.textContent = `다운로드 중… ${pct}%`;
      $("upd-bar")?.style.setProperty("--bp-pct", `${pct}%`);
    } else el.textContent = `다운로드 중… ${(downloaded / 1048576).toFixed(1)} MB`;
  }).catch(() => {});
  listen("bp:backup-done", (event) => { if (event.payload?.automatic) toast("자동 백업을 만들었습니다", "ok"); }).catch(() => {});
  listen("bp:auto-locked", async (event) => {
    const { reason, seconds } = event.payload || {};
    selectedId = null;
    closeAllDialogs();
    await refreshStatus();
    if (reason === "sleep") notify("BoxPassword", `잠자기(${seconds}초)에서 깨어나 잠갔습니다.`);
    else notify("BoxPassword", "사용하지 않아 자동으로 잠갔습니다.");
  }).catch(() => {});
}

pushLockPolicy();
refreshStatus();
