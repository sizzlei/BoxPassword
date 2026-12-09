// 첫 페인트 전에 테마를 적용한다(<head> 에서 동기 로드). CSP 가 인라인 스크립트를 막아 파일로 둔다.
// 저장값: boxpassword.theme = auto | light | dark (기본 auto — OS 설정 추종).
// argus.js 는 localStorage 'ag-theme' 을 읽어 data-theme 을 다시 정하므로 실제 적용값을 거기에도 맞춰 둔다.
(function () {
  var pref = "auto";
  try { pref = localStorage.getItem("boxpassword.theme") || "auto"; } catch (e) {}
  var dark = pref === "dark" ||
    (pref === "auto" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  if (dark) root.removeAttribute("data-theme"); else root.setAttribute("data-theme", "light");
  try { localStorage.setItem("ag-theme", dark ? "dark" : "light"); } catch (e) {}
})();
