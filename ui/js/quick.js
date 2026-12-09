// Quick Search 팝오버(⌘⇧K / Win+Shift+K) — Argus ⌘K 상자(ag-cmdk)로 그린다.
const t = window.__TAURI__;
const invoke = (cmd, args) => t.core.invoke(cmd, args);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

let entries = [];
let visible = [];
let activeIdx = 0;
let locked = false;

function toast(text, kind) { if (window.AG?.toast) AG.toast(text, kind || "good", 1600); }

function emptyHtml(icon, title, desc, tone) {
  return `<div class="ag-empty ag-empty--sm${tone ? " ag-empty--error" : ""}"><span class="ag-empty__icon"><i class="ph ${icon}"></i></span><div class="ag-empty__title">${esc(title)}</div>${desc ? `<p>${esc(desc)}</p>` : ""}</div>`;
}

async function reload() {
  try {
    let status = await invoke("vault_status");
    // 트레이와 같이 — UI 만 잠겼고 vault 가 열려 있거나 키체인에 키가 있으면 쓸 수 있다.
    if (!status.vault_unlocked) {
      try { await invoke("keychain_try_unlock"); } catch (_) {}
      status = await invoke("vault_status");
    }
    locked = !status.vault_unlocked;
    if (locked) {
      entries = [];
      $("list").innerHTML = emptyHtml("ph-lock", "Vault 가 잠겨 있습니다", "메인 창에서 먼저 잠금을 해제하세요.");
      return;
    }
    entries = await invoke("list_entries");
  } catch (e) {
    $("list").innerHTML = emptyHtml("ph-warning-circle", "불러오지 못했습니다", String(e?.message || e), true);
    return;
  }
  filter($("q").value);
}

function highlight(text, q) {
  const s = String(text || "");
  if (!q) return esc(s);
  const i = s.toLowerCase().indexOf(q);
  if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length));
}

let query = "";
function filter(q) {
  query = (q || "").trim().toLowerCase();
  visible = entries.filter((e) => !query || [e.title, e.username, e.url].some((v) => (v || "").toLowerCase().includes(query)));
  // 즐겨찾기 먼저, 그다음 최근 수정
  visible.sort((a, b) => (a.favorite !== b.favorite ? (a.favorite ? -1 : 1) : (b.updated_at || "").localeCompare(a.updated_at || "")));
  activeIdx = 0;
  render();
}

function render() {
  const list = $("list");
  if (locked) return;
  if (!visible.length) {
    list.innerHTML = entries.length
      ? emptyHtml("ph-magnifying-glass", "검색 결과가 없습니다", "")
      : emptyHtml("ph-vault", "항목이 없습니다", "메인 창에서 첫 항목을 추가하세요.");
    return;
  }
  const favs = visible.filter((e) => e.favorite), rest = visible.filter((e) => !e.favorite);
  let idx = 0;
  const item = (e) => {
    const i = idx++;
    return `<a href="#" class="ag-cmdk__item${i === activeIdx ? " is-active" : ""}" data-idx="${i}" role="option" aria-selected="${i === activeIdx}">
      ${e.favorite ? '<i class="ph-fill ph-star bp-star"></i>' : '<i class="ph ph-key"></i>'}
      <span class="ag-cmdk__label">${highlight(e.title, query)}</span>
      <span class="ag-cmdk__hint">${highlight(e.username || e.url || "", query)}</span>
    </a>`;
  };
  list.innerHTML =
    (favs.length ? `<div class="ag-cmdk__group">즐겨찾기</div>${favs.map(item).join("")}` : "") +
    (rest.length ? `<div class="ag-cmdk__group">${query ? "검색 결과" : "최근 수정"}</div>${rest.map(item).join("")}` : "");
  list.querySelector(".ag-cmdk__item.is-active")?.scrollIntoView({ block: "nearest" });
}

function ordered() { return visible.filter((e) => e.favorite).concat(visible.filter((e) => !e.favorite)); }

async function activateCurrent(usernameOnly) {
  const e = ordered()[activeIdx];
  if (!e) return;
  try {
    if (usernameOnly) {
      if (!e.username) { toast("사용자명이 없습니다", "warn"); return; }
      await navigator.clipboard.writeText(e.username);
      toast(`사용자명 복사 — ${e.title}`);
    } else {
      await invoke("copy_to_clipboard", { entryId: e.id, delayMs: 30000 });
      toast(`비밀번호 복사 — ${e.title}`);
    }
  } catch (err) { toast(String(err?.message || err), "crit"); return; }
  setTimeout(() => invoke("hide_quick_window"), 300);
}

$("q").addEventListener("input", (e) => filter(e.target.value));
document.addEventListener("keydown", async (e) => {
  if (e.key === "Escape") { invoke("hide_quick_window"); return; }
  if (e.key === "ArrowDown") { e.preventDefault(); activeIdx = Math.min(visible.length - 1, activeIdx + 1); render(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); activeIdx = Math.max(0, activeIdx - 1); render(); }
  else if (e.key === "Enter") { e.preventDefault(); await activateCurrent(e.shiftKey); }
});
$("list").addEventListener("click", async (e) => {
  const item = e.target.closest(".ag-cmdk__item"); if (!item) return;
  e.preventDefault();
  activeIdx = parseInt(item.dataset.idx, 10);
  render();
  await activateCurrent(false);
});

if (t?.event?.listen) {
  t.event.listen("tauri://focus", () => { $("q").value = ""; reload(); setTimeout(() => $("q").focus(), 30); }).catch(() => {});
}
reload();
