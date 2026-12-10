/* Manual-known words for the deployed Word Atlas TOEFL build.
 * Integration hooks are documented in tools/apply-known-patch.py.
 */
const api = () => window.__LRX_TOEFL_KNOWN__;
const FAR_FUTURE = 4102444800000; // 2100-01-01; knownManual also excludes reviews directly.
const browseSelected = new Set();
const manageSelected = new Set();
let dialog = null;
let dialogMode = "browse";
let browseQuery = "";
let browseLevel = "";
let previousFocus = null;
let previousOverflow = "";
let toastTimer = 0;
let refreshQueued = false;
let wordLookup = null;

function progress() {
  return api()?.store.get().progress;
}

function card(id) {
  return progress()?.cards?.[id];
}

function isManual(id) {
  return card(id)?.knownManual === true;
}

function toast(message) {
  let el = document.querySelector(".known-toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "known-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("is-on");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("is-on"), 3200);
}

function pruneSession(session, ids) {
  if (!session || session.finished) return session;
  const removed = (step) => ids.has(step.id);
  const steps = session.steps.filter((step) => !removed(step));
  if (!steps.length) return null;
  const before = session.steps.slice(0, session.index).filter((step) => !removed(step)).length;
  const index = Math.min(before, steps.length);
  const graded = { ...session.graded };
  for (const id of ids) delete graded[id];
  const pending = removed(session.steps[session.index]) ? undefined : session.pending;
  return {
    ...session,
    steps,
    index,
    graded,
    pending,
    newIds: session.newIds.filter((id) => !ids.has(id)),
    reviewIds: session.reviewIds.filter((id) => !ids.has(id)),
    finished: index >= steps.length ? Date.now() : session.finished,
  };
}

function markKnown(input) {
  const store = api()?.store;
  if (!store) return false;
  const ids = [...new Set(input)].filter((id) => api().atlas?.byId.has(id) && !card(id));
  if (!ids.length) {
    toast("没有可点亮的未学词。");
    return false;
  }
  if (ids.length > 50 && !window.confirm(`将直接点亮 ${ids.length} 个词，并跳过它们的新课与自动复习。继续吗？`)) return false;
  store.progress((p) => {
    const cards = { ...p.cards };
    const knownUndo = { ...(p.knownUndo ?? {}) };
    for (const id of ids) {
      const now = Math.max(Date.now(), (knownUndo[id] ?? 0) + 1);
      cards[id] = {
        due: FAR_FUTURE,
        s: 21,
        d: 5,
        el: 0,
        sd: 0,
        ls: 0,
        reps: 0,
        lapses: 0,
        st: 2,
        last: now,
        seen: now,
        knownManual: true,
        knownAt: now,
      };
    }
    return { ...p, cards, knownUndo, session: pruneSession(p.session, new Set(ids)) };
  });
  toast(`已点亮 ${ids.length} 个词；不会进入新课或自动复习。`);
  refresh();
  return true;
}

function unmarkKnown(input) {
  const store = api()?.store;
  if (!store) return;
  const ids = [...new Set(input)].filter((id) => isManual(id));
  if (!ids.length) return;
  store.progress((p) => {
    const cards = { ...p.cards };
    const knownUndo = { ...(p.knownUndo ?? {}) };
    for (const id of ids) {
      const at = Math.max(Date.now(), cards[id].knownAt ?? 0);
      delete cards[id];
      knownUndo[id] = at;
    }
    return { ...p, cards, knownUndo };
  });
  toast(`已撤销 ${ids.length} 个手动点亮；它们会重新成为未学词。`);
  refresh();
}

function currentWordId() {
  const hash = location.hash;
  const query = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
  const fromQuery = new URLSearchParams(query).get("w");
  if (fromQuery) return fromQuery;
  const match = hash.match(/^#\/w\/([^?]+)/);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

function ensureControls() {
  const aside = document.querySelector(".ms-atlas .ms-margin-filters");
  if (aside && !aside.querySelector(".known-launch-wrap")) {
    const wrap = document.createElement("section");
    wrap.className = "known-launch-wrap";
    wrap.setAttribute("aria-label", "手动点亮");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "known-launch";
    button.innerHTML = "<span aria-hidden=\"true\">✦</span> 点亮已认识的词";
    button.addEventListener("click", openDialog);
    const note = document.createElement("p");
    note.className = "known-launch-note";
    wrap.append(button, note);
    aside.querySelector(".ms-search")?.after(wrap);
  }
  const launch = aside?.querySelector(".known-launch-wrap");
  if (launch) {
    const count = Object.values(progress()?.cards ?? {}).filter((c) => c.knownManual).length;
    const note = launch.querySelector(".known-launch-note");
    const text = count ? `已手动点亮 ${count} 词 · 可批量管理或撤销` : "认识就不用重学，支持搜索与批量粘贴";
    if (note.textContent !== text) note.textContent = text;
  }

  const sheet = document.querySelector(".sheet");
  const entry = sheet?.querySelector("article.entry");
  const id = currentWordId();
  if (!sheet || !entry || !id || !api()?.atlas?.byId.has(id)) return;
  let button = sheet.querySelector(".known-detail-action");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "known-detail-action";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = button.dataset.wordId;
      if (!id) return;
      if (isManual(id)) unmarkKnown([id]);
      else if (!card(id)) markKnown([id]);
    });
    sheet.insertBefore(button, sheet.querySelector(".sheet-nav"));
  }
  button.dataset.wordId = id;
  const existing = card(id);
  button.disabled = !!existing && !existing.knownManual;
  const label = existing
    ? existing.knownManual ? "✦ 已手动点亮 · 点击撤销" : "这个词已有真实学习记录"
    : "✦ 我认识这个词，直接点亮";
  if (button.textContent !== label) button.textContent = label;
}

function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    ensureControls();
    renderBrowse();
    renderManage();
    renderPaste();
  });
}

function lookup() {
  if (wordLookup) return wordLookup;
  wordLookup = new Map();
  for (const word of api()?.atlas?.words ?? []) {
    wordLookup.set(word.id.toLowerCase(), word.id);
    wordLookup.set(word.word.toLowerCase(), word.id);
  }
  return wordLookup;
}

function filteredWords() {
  const query = browseQuery.trim().toLowerCase();
  return (api()?.atlas?.words ?? []).filter((word) => {
    if (browseLevel && api().atlas.cefr[word.cefr] !== browseLevel) return false;
    return !query || word.id.toLowerCase().includes(query) || word.word.toLowerCase().includes(query) || word.zh.toLowerCase().includes(query);
  });
}

function renderBrowse() {
  if (!dialog) return;
  const list = dialog.querySelector(".known-word-list");
  const words = filteredWords();
  const visible = words.slice(0, 200);
  list.replaceChildren();
  for (const word of visible) {
    const existing = card(word.id);
    const row = document.createElement("label");
    row.className = "known-word-row";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = browseSelected.has(word.id);
    checkbox.disabled = !!existing;
    checkbox.setAttribute("aria-label", `点亮 ${word.word}`);
    checkbox.addEventListener("change", () => {
      checkbox.checked ? browseSelected.add(word.id) : browseSelected.delete(word.id);
      updateDialogCounts();
    });
    const main = document.createElement("span");
    main.className = "known-word-main";
    const name = document.createElement("b");
    name.lang = "en";
    name.textContent = word.word;
    const zh = document.createElement("small");
    zh.textContent = word.zh;
    main.append(name, zh);
    const status = document.createElement("span");
    status.className = "known-word-status";
    status.textContent = existing
      ? existing.knownManual ? "已点亮" : "已有学习记录"
      : api().atlas.cefr[word.cefr];
    row.append(checkbox, main, status);
    list.appendChild(row);
  }
  if (!visible.length) {
    const empty = document.createElement("p");
    empty.className = "known-empty";
    empty.textContent = "没有匹配的词。";
    list.appendChild(empty);
  }
  const limit = dialog.querySelector(".known-result-limit");
  limit.textContent = words.length > 200 ? `匹配 ${words.length} 词，列表仅显示前 200；可继续搜索缩小范围。` : `匹配 ${words.length} 词`;
  updateDialogCounts();
}

function updateDialogCounts() {
  if (!dialog) return;
  const eligible = filteredWords().filter((word) => !card(word.id)).length;
  const selectAll = dialog.querySelector("[data-select-filtered]");
  selectAll.textContent = `选中当前筛选的未学词（${eligible}）`;
  selectAll.disabled = !eligible;
  const mark = dialog.querySelector("[data-mark-selected]");
  mark.textContent = `点亮选中（${browseSelected.size}）`;
  mark.disabled = !browseSelected.size;
  const undo = dialog.querySelector("[data-unmark-selected]");
  undo.textContent = `撤销选中（${manageSelected.size}）`;
  undo.disabled = !manageSelected.size;
}

function parsePaste(raw) {
  const lookupMap = lookup();
  const pieces = raw.split(/[\n\r,，;；、\t]+/).flatMap((piece) => {
    const trimmed = piece.trim();
    if (!trimmed) return [];
    return lookupMap.has(trimmed.toLowerCase()) ? [trimmed] : trimmed.split(/\s+/);
  });
  const valid = [];
  const unknown = [];
  const seen = new Set();
  for (const piece of pieces) {
    const id = lookupMap.get(piece.trim().toLowerCase());
    if (!id) {
      if (piece.trim() && !unknown.includes(piece.trim())) unknown.push(piece.trim());
    } else if (!seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  return { valid, unknown };
}

function renderPaste() {
  if (!dialog) return;
  const area = dialog.querySelector(".known-paste-input");
  const summary = dialog.querySelector(".known-paste-summary");
  const button = dialog.querySelector("[data-mark-paste]");
  const raw = area.value;
  if (!raw.trim()) {
    summary.textContent = "每行一个，也支持逗号、空格分隔；不认识的词会单独列出。";
    button.disabled = true;
    button.textContent = "点亮有效词";
    return;
  }
  const { valid, unknown } = parsePaste(raw);
  const eligible = valid.filter((id) => !card(id));
  const already = valid.length - eligible.length;
  summary.textContent = `识别 ${valid.length} 词，可点亮 ${eligible.length} 词，已有记录 ${already} 词。`
    + (unknown.length ? ` 未识别：${unknown.slice(0, 10).join("、")}${unknown.length > 10 ? "…" : ""}` : "");
  button.disabled = !eligible.length;
  button.textContent = `点亮有效词（${eligible.length}）`;
}

function renderManage() {
  if (!dialog) return;
  const list = dialog.querySelector(".known-manage-list");
  list.replaceChildren();
  const manual = Object.entries(progress()?.cards ?? {})
    .filter(([, value]) => value.knownManual)
    .sort((a, b) => (b[1].knownAt ?? 0) - (a[1].knownAt ?? 0));
  for (const id of [...manageSelected]) if (!isManual(id)) manageSelected.delete(id);
  for (const [id, value] of manual) {
    const word = api().atlas.byId.get(id);
    if (!word) continue;
    const row = document.createElement("label");
    row.className = "known-word-row";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = manageSelected.has(id);
    checkbox.setAttribute("aria-label", `撤销 ${word.word} 的手动点亮`);
    checkbox.addEventListener("change", () => {
      checkbox.checked ? manageSelected.add(id) : manageSelected.delete(id);
      updateDialogCounts();
    });
    const main = document.createElement("span");
    main.className = "known-word-main";
    const name = document.createElement("b");
    name.lang = "en";
    name.textContent = word.word;
    const zh = document.createElement("small");
    zh.textContent = word.zh;
    main.append(name, zh);
    const time = document.createElement("span");
    time.className = "known-word-status";
    time.textContent = new Date(value.knownAt ?? value.seen).toLocaleDateString();
    row.append(checkbox, main, time);
    list.appendChild(row);
  }
  if (!manual.length) {
    const empty = document.createElement("p");
    empty.className = "known-empty";
    empty.textContent = "还没有手动点亮的词。";
    list.appendChild(empty);
  }
  updateDialogCounts();
}

function setDialogMode(mode) {
  dialogMode = mode;
  if (!dialog) return;
  for (const tab of dialog.querySelectorAll("[data-mode]")) {
    const active = tab.dataset.mode === mode;
    tab.classList.toggle("is-on", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const panel of dialog.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== mode;
  if (mode === "browse") dialog.querySelector(".known-search")?.focus();
  if (mode === "paste") dialog.querySelector(".known-paste-input")?.focus();
}

function openDialog() {
  if (dialog) return;
  if (!api()?.atlas || !api()?.store) {
    toast("词库仍在加载，请稍后再试。");
    return;
  }
  previousFocus = document.activeElement;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  const backdrop = document.createElement("div");
  backdrop.className = "known-backdrop";
  backdrop.innerHTML = `
    <section class="known-dialog" role="dialog" aria-modal="true" aria-labelledby="known-title">
      <header class="known-dialog-head">
        <div><p class="known-eyebrow">KNOWN WORDS</p><h2 id="known-title">点亮已认识的词</h2></div>
        <button type="button" class="known-close" data-close aria-label="关闭">×</button>
      </header>
      <p class="known-rule">计入星图与剧情；不计学习时长、正确率或连续天数；不进入新课和自动复习。</p>
      <div class="known-tabs" role="tablist" aria-label="点亮方式">
        <button type="button" role="tab" data-mode="browse">搜索选择</button>
        <button type="button" role="tab" data-mode="paste">批量粘贴</button>
        <button type="button" role="tab" data-mode="manage">管理与撤销</button>
      </div>
      <div class="known-panel" data-panel="browse">
        <div class="known-filters">
          <input class="known-search" type="search" placeholder="输入英文或中文释义…" aria-label="搜索要点亮的词">
          <select class="known-level" aria-label="按难度筛选"><option value="">全部难度</option><option>A1</option><option>A2</option><option>B1</option><option>B2</option><option>C1</option><option>C2</option></select>
        </div>
        <div class="known-list-tools"><span class="known-result-limit"></span><button type="button" data-select-filtered></button><button type="button" data-clear-selection>清空选择</button></div>
        <div class="known-word-list"></div>
        <footer class="known-panel-foot"><button type="button" class="btn btn-primary" data-mark-selected></button></footer>
      </div>
      <div class="known-panel" data-panel="paste" hidden>
        <textarea class="known-paste-input" aria-label="粘贴已认识的词" placeholder="例如：\nlibrary\nThursday\nphotosynthesis"></textarea>
        <p class="known-paste-summary" aria-live="polite"></p>
        <footer class="known-panel-foot"><button type="button" class="btn btn-primary" data-mark-paste></button></footer>
      </div>
      <div class="known-panel" data-panel="manage" hidden>
        <p class="known-manage-help">这里只列手动点亮的词。撤销会恢复为未学，不会删除真实学习记录。</p>
        <div class="known-manage-list"></div>
        <footer class="known-panel-foot"><button type="button" class="known-danger" data-unmark-selected></button></footer>
      </div>
    </section>`;
  document.body.appendChild(backdrop);
  dialog = backdrop;
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeDialog(); });
  backdrop.querySelector("[data-close]").addEventListener("click", closeDialog);
  for (const tab of backdrop.querySelectorAll("[data-mode]")) tab.addEventListener("click", () => setDialogMode(tab.dataset.mode));
  const search = backdrop.querySelector(".known-search");
  search.addEventListener("input", () => { browseQuery = search.value; renderBrowse(); });
  const level = backdrop.querySelector(".known-level");
  level.addEventListener("change", () => { browseLevel = level.value; renderBrowse(); });
  backdrop.querySelector(".known-paste-input").addEventListener("input", renderPaste);
  backdrop.querySelector("[data-select-filtered]").addEventListener("click", () => {
    for (const word of filteredWords()) if (!card(word.id)) browseSelected.add(word.id);
    renderBrowse();
  });
  backdrop.querySelector("[data-clear-selection]").addEventListener("click", () => { browseSelected.clear(); renderBrowse(); });
  backdrop.querySelector("[data-mark-selected]").addEventListener("click", () => {
    const ids = [...browseSelected];
    if (markKnown(ids)) {
      browseSelected.clear();
      closeDialog();
    }
  });
  backdrop.querySelector("[data-mark-paste]").addEventListener("click", () => {
    const { valid } = parsePaste(backdrop.querySelector(".known-paste-input").value);
    const ids = valid.filter((id) => !card(id));
    if (markKnown(ids)) closeDialog();
  });
  backdrop.querySelector("[data-unmark-selected]").addEventListener("click", () => {
    const ids = [...manageSelected];
    manageSelected.clear();
    unmarkKnown(ids);
    renderManage();
  });
  renderBrowse();
  renderManage();
  renderPaste();
  setDialogMode(dialogMode);
}

function closeDialog() {
  if (!dialog) return;
  dialog.remove();
  dialog = null;
  document.body.style.overflow = previousOverflow;
  if (previousFocus?.isConnected) previousFocus.focus();
}

document.addEventListener("keydown", (event) => {
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeDialog();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...dialog.querySelectorAll("button:not(:disabled),input:not(:disabled),select,textarea,[tabindex='0']")]
    .filter((el) => !el.closest("[hidden]") && el.getClientRects().length);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

function boot() {
  if (!api()?.store) return;
  api().store.subscribe(refresh);
  const root = document.getElementById("root");
  new MutationObserver(refresh).observe(root, { childList: true, subtree: true });
  window.addEventListener("hashchange", refresh);
  refresh();
}

const bootTimer = window.setInterval(() => {
  // The store exists before the dictionary request finishes. Install listeners now;
  // ensureControls/openDialog will use the atlas whenever it becomes available.
  if (api()?.store) {
    window.clearInterval(bootTimer);
    boot();
  }
}, 100);
window.setTimeout(() => window.clearInterval(bootTimer), 30000);
