const t = window.__TAURI__;
const invoke = (cmd, args) => t.core.invoke(cmd, args);

let entries = [];
let visible = [];
let activeIdx = 0;

const $ = (id) => document.getElementById(id);
const escapeHtml = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

let toastTimer = null;
function toast(text) {
  const el = $("toast"); el.textContent = text; el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1500);
}

async function reload() {
  try {
    let status = await invoke("vault_status");
    // Quick Search 는 트레이와 동일하게 동작 — UI 잠금 상태여도 vault 가
    // 실제로 unlock 되어 있거나 keychain 에 키가 있으면 사용 가능해야 함.
    if (!status.vault_unlocked) {
      try { await invoke("keychain_try_unlock"); } catch (_) {}
      status = await invoke("vault_status");
    }
    if (!status.vault_unlocked) {
      entries = [];
      $("list").innerHTML = `<div class="q-empty">Vault가 잠겨 있습니다.<br/>메인 창에서 먼저 잠금을 해제하세요.</div>`;
      return;
    }
    entries = await invoke("list_entries");
  } catch (e) {
    $("list").innerHTML = `<div class="q-empty" style="color: var(--danger)">${escapeHtml(String(e))}</div>`;
    return;
  }
  filter($("q").value);
}

function filter(q) {
  q = (q || "").trim().toLowerCase();
  visible = entries.filter((e) =>
    !q ||
    (e.title || "").toLowerCase().includes(q) ||
    (e.username || "").toLowerCase().includes(q) ||
    (e.url || "").toLowerCase().includes(q));
  // 최근 사용 우선
  visible.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  activeIdx = 0;
  render();
}

function render() {
  const list = $("list");
  if (!visible.length) {
    list.innerHTML = `<div class="q-empty">${entries.length === 0 ? "표시할 항목이 없습니다" : "검색 결과가 없습니다"}</div>`;
    return;
  }
  list.innerHTML = visible.map((e, i) => {
    const init = (e.title || "?").trim().charAt(0).toUpperCase();
    return `
      <div class="q-item ${i === activeIdx ? "active" : ""}" data-idx="${i}">
        <span class="avatar">${escapeHtml(init)}</span>
        <span class="title">${escapeHtml(e.title)}</span>
        <span class="sub">${escapeHtml(e.username || e.url || "")}</span>
      </div>`;
  }).join("");
  // scroll active into view
  const active = list.querySelector(".q-item.active");
  if (active) active.scrollIntoView({ block: "nearest" });
}

async function activateCurrent() {
  const e = visible[activeIdx];
  if (!e) return;
  try {
    await invoke("copy_to_clipboard", { entryId: e.id, delayMs: 30000 });
    toast(`복사됨 — ${e.title}`);
  } catch (err) {
    toast(String(err));
  }
  setTimeout(() => invoke("hide_quick_window"), 250);
}

// ----- 이벤트 핸들러 -----
$("q").addEventListener("input", (e) => filter(e.target.value));

document.addEventListener("keydown", async (e) => {
  if (e.key === "Escape") { invoke("hide_quick_window"); return; }
  if (e.key === "ArrowDown") {
    e.preventDefault();
    activeIdx = Math.min(visible.length - 1, activeIdx + 1); render();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    activeIdx = Math.max(0, activeIdx - 1); render();
  } else if (e.key === "Enter") {
    e.preventDefault();
    await activateCurrent();
  }
});

$("list").addEventListener("click", async (e) => {
  const item = e.target.closest(".q-item");
  if (!item) return;
  activeIdx = parseInt(item.dataset.idx, 10);
  render();
  await activateCurrent();
});

// 윈도우가 보일 때마다 새로 로드
if (t?.event?.listen) {
  t.event.listen("tauri://focus", () => {
    $("q").value = "";
    reload();
    setTimeout(() => $("q").focus(), 30);
  }).catch(() => {});
}

reload();
