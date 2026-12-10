/* Manual-known words for the deployed Word Atlas TOEFL build.
 * Selection happens in the real atlas index, not in a capped secondary list.
 */
const api = () => window.__LRX_TOEFL_KNOWN__;
const FAR_FUTURE = 4102444800000; // knownManual also excludes reviews explicitly.
const selectedIds = new Set();
const manageSelected = new Set();
let selectionMode = false;
let selectionBar = null;
let dialog = null;
let dialogMode = "paste";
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
function snapshot(value) {
  return value ? JSON.parse(JSON.stringify(value)) : null;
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
  const ids = [...new Set(input)].filter((id) => api().atlas?.byId.has(id) && !isManual(id));
  if (!ids.length) {
    toast("没有需要转为手动点亮的词。");
    return false;
  }
  if (ids.length > 50 && !window.confirm(`将点亮 ${ids.length} 个词，并跳过它们的新课与自动复习。继续吗？`)) return false;
  store.progress((p) => {
    const cards = { ...p.cards };
    const knownUndo = { ...(p.knownUndo ?? {}) };
    for (const id of ids) {
      const previous = snapshot(cards[id]);
      const now = Math.max(Date.now(), (knownUndo[id] ?? 0) + 1);
      cards[id] = {
        due: FAR_FUTURE,
        s: 21,
        d: previous?.d ?? 5,
        el: previous?.el ?? 0,
        sd: previous?.sd ?? 0,
        ls: previous?.ls ?? 0,
        // Preserve review counts so an older real card cannot outrank this newer mark.
        reps: previous?.reps ?? 0,
        lapses: previous?.lapses ?? 0,
        st: 2,
        last: now,
        seen: previous?.seen ?? now,
        knownManual: true,
        knownAt: now,
        knownPrevious: previous,
      };
    }
    return { ...p, cards, knownUndo, session: pruneSession(p.session, new Set(ids)) };
  });
  toast(`已点亮 ${ids.length} 个词；原学习记录已保留，可在管理页撤销。`);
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
      const previous = cards[id].knownPrevious;
      const at = Math.max(Date.now(), cards[id].knownAt ?? 0);
      if (previous && typeof previous === "object" && !previous.knownManual) cards[id] = previous;
      else delete cards[id];
      knownUndo[id] = at;
    }
    return { ...p, cards, knownUndo };
  });
  toast(`已撤销 ${ids.length} 个手动点亮；有学习记录的词已恢复原进度。`);
  refresh();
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
function idForIndexCard(element) {
  const word = element.querySelector(".w")?.textContent?.trim().toLowerCase();
  return word ? lookup().get(word) ?? null : null;
}
function currentPageIds() {
  return [...document.querySelectorAll(".ms-cols .ms-e")].map(idForIndexCard).filter(Boolean);
}
function currentFilteredIds() {
  const hash = location.hash;
  const params = new URLSearchParams(hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "");
  const query = (params.get("q") ?? "").trim().toLowerCase();
  const level = params.get("level");
  const topic = params.get("topic");
  const topicIndex = topic ? api().atlas.topics.findIndex(([id]) => id === topic) : -1;
  return api().atlas.words.filter((word) => {
    if (level && api().atlas.cefr[word.cefr] !== level) return false;
    if (topicIndex >= 0 && word.topic !== topicIndex) return false;
    return !query || word.id.toLowerCase().includes(query) || word.word.toLowerCase().includes(query) || word.zh.toLowerCase().includes(query);
  }).map((word) => word.id);
}
function setText(element, value) {
  if (element && element.textContent !== value) element.textContent = value;
}

function syncSelectionUI() {
  const active = selectionMode && location.hash.startsWith("#/atlas");
  for (const id of [...selectedIds]) if (isManual(id)) selectedIds.delete(id);
  document.body.classList.toggle("known-selecting", active);
  for (const element of document.querySelectorAll(".ms-cols .ms-e")) {
    const id = idForIndexCard(element);
    const selected = !!id && selectedIds.has(id);
    element.classList.toggle("is-known-selected", selected);
    element.classList.toggle("is-known-manual", !!id && isManual(id));
    if (selectionMode) {
      element.setAttribute("aria-pressed", String(selected));
      element.setAttribute("aria-label", `${element.querySelector(".w")?.textContent ?? id}${isManual(id) ? "，已手动点亮" : selected ? "，已选择" : "，选择为已认识"}`);
    } else {
      element.removeAttribute("aria-pressed");
      element.removeAttribute("aria-label");
    }
  }
  const launch = document.querySelector(".known-launch");
  setText(launch, selectionMode ? "退出点亮模式" : "✦ 点亮已认识的词");
  const note = document.querySelector(".known-launch-note");
  if (note) {
    const manualCount = Object.values(progress()?.cards ?? {}).filter((c) => c.knownManual).length;
    setText(note, selectionMode
      ? `点词卡即可选择；翻页和字母切换不会清空。已选 ${selectedIds.size} 词。`
      : manualCount ? `已手动点亮 ${manualCount} 词 · 可批量管理或撤销` : "认识就不用重学，支持索引选择与批量粘贴");
  }
  if (selectionBar) {
    selectionBar.hidden = !active;
    setText(selectionBar.querySelector("[data-selected-count]"), `已选 ${selectedIds.size} 词`);
    const submit = selectionBar.querySelector("[data-submit-known]");
    submit.disabled = !selectedIds.size;
    setText(submit, `点亮选中（${selectedIds.size}）`);
  }
}

function setSelectionMode(on) {
  selectionMode = on;
  if (on && !location.hash.startsWith("#/atlas")) location.hash = "#/atlas";
  syncSelectionUI();
  if (on) toast("现在点词卡就能选中；学习中的词也可以选。");
}
function selectIds(ids) {
  for (const id of ids) if (!isManual(id)) selectedIds.add(id);
  syncSelectionUI();
}
function ensureSelectionBar() {
  if (selectionBar) return;
  selectionBar = document.createElement("section");
  selectionBar.className = "known-selection-bar";
  selectionBar.setAttribute("aria-label", "手动点亮选择工具");
  selectionBar.innerHTML = `
    <div class="known-selection-copy"><b>选择已认识的词</b><span data-selected-count></span><button type="button" class="known-clear-selection" data-clear-selection>清空</button><small>翻页、筛选和 A–Z 都不会清空选择</small></div>
    <div class="known-selection-actions">
      <button type="button" data-select-page>本页全选</button>
      <button type="button" data-select-filtered>筛选全选</button>
      <button type="button" data-open-paste>粘贴 / 管理</button>
      <button type="button" class="btn btn-primary" data-submit-known></button>
      <button type="button" data-exit-selection>退出</button>
    </div>`;
  document.body.appendChild(selectionBar);
  selectionBar.querySelector("[data-select-page]").addEventListener("click", () => selectIds(currentPageIds()));
  selectionBar.querySelector("[data-select-filtered]").addEventListener("click", () => selectIds(currentFilteredIds()));
  selectionBar.querySelector("[data-clear-selection]").addEventListener("click", () => { selectedIds.clear(); syncSelectionUI(); });
  selectionBar.querySelector("[data-open-paste]").addEventListener("click", () => openDialog("paste"));
  selectionBar.querySelector("[data-submit-known]").addEventListener("click", () => {
    if (markKnown([...selectedIds])) {
      selectedIds.clear();
      setSelectionMode(false);
    }
  });
  selectionBar.querySelector("[data-exit-selection]").addEventListener("click", () => setSelectionMode(false));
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
    button.addEventListener("click", () => setSelectionMode(!selectionMode));
    const note = document.createElement("p");
    note.className = "known-launch-note";
    wrap.append(button, note);
    aside.querySelector(".ms-search")?.after(wrap);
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
      else markKnown([id]);
    });
    sheet.insertBefore(button, sheet.querySelector(".sheet-nav"));
  }
  button.dataset.wordId = id;
  setText(button, isManual(id) ? "✦ 已手动点亮 · 点击撤销" : card(id) ? "✦ 我认识，转为手动点亮" : "✦ 我认识这个词，直接点亮");
}

document.addEventListener("click", (event) => {
  if (!selectionMode) return;
  const element = event.target.closest(".ms-cols .ms-e");
  if (!element) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const id = idForIndexCard(element);
  if (!id) return;
  if (isManual(id)) {
    toast("这个词已经手动点亮，可在「粘贴 / 管理」中撤销。");
    return;
  }
  selectedIds.has(id) ? selectedIds.delete(id) : selectedIds.add(id);
  syncSelectionUI();
}, true);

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
    setText(summary, "每行一个，也支持逗号、空格分隔；学习中的词也可以转为已认识。");
    button.disabled = true;
    setText(button, "点亮有效词");
    return;
  }
  const { valid, unknown } = parsePaste(raw);
  const eligible = valid.filter((id) => !isManual(id));
  const already = valid.length - eligible.length;
  setText(summary, `识别 ${valid.length} 词，可点亮 ${eligible.length} 词，已手动点亮 ${already} 词。`
    + (unknown.length ? ` 未识别：${unknown.slice(0, 10).join("、")}${unknown.length > 10 ? "…" : ""}` : ""));
  button.disabled = !eligible.length;
  setText(button, `点亮有效词（${eligible.length}）`);
}
function updateDialogCounts() {
  if (!dialog) return;
  const undo = dialog.querySelector("[data-unmark-selected]");
  undo.disabled = !manageSelected.size;
  setText(undo, `撤销选中（${manageSelected.size}）`);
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
    zh.textContent = value.knownPrevious ? `${word.zh} · 撤销后恢复原学习记录` : word.zh;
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
  if (mode === "paste") dialog.querySelector(".known-paste-input")?.focus();
}
function openDialog(mode = "paste") {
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
        <div><h2 id="known-title">批量粘贴与撤销</h2></div>
        <button type="button" class="known-close" data-close aria-label="关闭">×</button>
      </header>
      <p class="known-rule">逐词选择请直接使用原图鉴索引；这里用于粘贴整份词表或管理已点亮内容。</p>
      <div class="known-tabs" role="tablist" aria-label="批量工具">
        <button type="button" role="tab" data-mode="paste">批量粘贴</button>
        <button type="button" role="tab" data-mode="manage">管理与撤销</button>
      </div>
      <div class="known-panel" data-panel="paste">
        <textarea class="known-paste-input" aria-label="粘贴已认识的词" placeholder="例如：\nlibrary\nThursday\nphotosynthesis"></textarea>
        <p class="known-paste-summary" aria-live="polite"></p>
        <footer class="known-panel-foot"><button type="button" class="btn btn-primary" data-mark-paste></button></footer>
      </div>
      <div class="known-panel" data-panel="manage" hidden>
        <p class="known-manage-help">撤销后，原有学习记录会恢复；从未学过的词才恢复为未学。</p>
        <div class="known-manage-list"></div>
        <footer class="known-panel-foot"><button type="button" class="known-danger" data-unmark-selected></button></footer>
      </div>
    </section>`;
  document.body.appendChild(backdrop);
  dialog = backdrop;
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeDialog(); });
  backdrop.querySelector("[data-close]").addEventListener("click", closeDialog);
  for (const tab of backdrop.querySelectorAll("[data-mode]")) tab.addEventListener("click", () => setDialogMode(tab.dataset.mode));
  backdrop.querySelector(".known-paste-input").addEventListener("input", renderPaste);
  backdrop.querySelector("[data-mark-paste]").addEventListener("click", () => {
    const { valid } = parsePaste(backdrop.querySelector(".known-paste-input").value);
    if (markKnown(valid.filter((id) => !isManual(id)))) closeDialog();
  });
  backdrop.querySelector("[data-unmark-selected]").addEventListener("click", () => {
    const ids = [...manageSelected];
    manageSelected.clear();
    unmarkKnown(ids);
    renderManage();
  });
  renderManage();
  renderPaste();
  setDialogMode(mode);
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
function refresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    ensureControls();
    renderManage();
    renderPaste();
    syncSelectionUI();
  });
}
function boot() {
  if (!api()?.store) return;
  ensureSelectionBar();
  api().store.subscribe(refresh);
  const root = document.getElementById("root");
  new MutationObserver(refresh).observe(root, { childList: true, subtree: true });
  window.addEventListener("hashchange", refresh);
  refresh();
}
const bootTimer = window.setInterval(() => {
  // The store exists before the dictionary request finishes; listeners stay ready.
  if (api()?.store) {
    window.clearInterval(bootTimer);
    boot();
  }
}, 100);
window.setTimeout(() => window.clearInterval(bootTimer), 30000);
