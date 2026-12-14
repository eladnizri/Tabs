const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let profile = loadProfile();
let song = null; // the saved tab object being played
let view = { capo: 0, shift: 0 };

const CHORDS_API = "https://gytxwjlicawlfdehszil.supabase.co/functions/v1/chords";

function showOnly(id) {
  for (const s of ["finder", "editor", "player"]) $(s).hidden = s !== id;
}

// ─── Finder ───────────────────────────────────────────────
function showFinder() {
  showOnly("finder");
  song = null;
  document.querySelector('[data-nav="play"]').classList.add("active");
  document.title = "נגינה · מדף הטאבים";
  releaseWake();
  renderRecent();
  $("q").focus();
}

const SUGGESTIONS = ["עומר אדם", "שלמה ארצי", "אריק איינשטיין", "נועה קירל", "עידן רייכל"];

function renderRecent() {
  const tabs = loadTabs()
    .filter((t) => t.sheet || CHORD_SITE_RE.test(t.link || ""))
    .sort((a, b) => String(b.lastPlayed || b.addedAt).localeCompare(String(a.lastPlayed || a.addedAt)))
    .slice(0, 5);
  $("q-recent").replaceChildren(
    ...(tabs.length
      ? [
          h("h2", { class: "finder-sub" }, "נוגנו לאחרונה"),
          h("ul", { class: "tab-list" }, tabs.map((t) =>
            h("li", { class: "tab-card result-card" }, avatar(t.artist),
              h("a", { class: "tab-main result-btn", href: `play.html?id=${t.id}` },
                h("span", { class: "tab-song" }, t.song),
                h("span", { class: "tab-meta" }, h("span", { class: "tab-artist" }, t.artist)))))),
        ]
      : []),
    h("h2", { class: "finder-sub" }, "רעיונות לחיפוש"),
    h("div", { class: "suggest-chips" }, SUGGESTIONS.map((q) =>
      h("button", { type: "button", class: "chord-chip", onclick: () => { $("q").value = q; $("q").dispatchEvent(new Event("input")); } }, q)))
  );
}

function setStatus(text) {
  $("q-status").textContent = text;
}

let searchTimer;
let searchSeq = 0;
$("q").addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = $("q").value.trim();
  $("q-recent").hidden = q.length >= 2;
  if (q.length < 2) {
    $("q-results").replaceChildren();
    return setStatus("");
  }
  searchTimer = setTimeout(() => runSearch(q), 350);
});

async function runSearch(q) {
  const seq = ++searchSeq;
  setStatus("מחפש…");
  try {
    const r = await fetch(`${CHORDS_API}?q=${encodeURIComponent(q)}`);
    if (!r.ok) throw new Error();
    const items = await r.json();
    if (seq !== searchSeq) return;
    setStatus(items.length ? "" : `לא נמצאו שירים עבור "${q}"`);
    $("q-results").replaceChildren(
      ...items.map((it) =>
        h(
          "li",
          { class: "tab-card result-card" },
          avatar(it.artist),
          h(
            "button",
            { type: "button", class: "tab-main result-btn", onclick: () => loadFromUrl(it.url, null, it.alt) },
            h("span", { class: "tab-song" }, it.song),
            h("span", { class: "tab-meta" }, h("span", { class: "tab-artist" }, it.artist), h("span", { class: "result-src" }, it.source === "tab4u" ? "Tab4U" : "נגינה"))
          )
        )
      )
    );
  } catch {
    if (seq === searchSeq) setStatus("אין חיבור לחיפוש כרגע. נסה שוב בעוד רגע.");
  }
}

// Fetch a song's chords, save it to the library (or refresh the saved copy) and open it.
async function loadFromUrl(url, tabId, alt) {
  showOnly("player");
  $("p-song").textContent = "טוען אקורדים…";
  $("p-artist").textContent = "";
  $("p-source").hidden = true;
  $("p-fit").replaceChildren();
  $("p-diagrams").replaceChildren(...Array.from({ length: 4 }, () => h("div", { class: "diagram skeleton" })));
  $("p-sheet").replaceChildren(...Array.from({ length: 8 }, (_, i) => h("div", { class: "skeleton skeleton-line", style: `width:${60 + ((i * 37) % 35)}%` })));
  $("q-results").replaceChildren();
  try {
    let r = await fetch(`${CHORDS_API}?url=${encodeURIComponent(url)}`).catch(() => null);
    if ((!r || !r.ok) && alt) r = await fetch(`${CHORDS_API}?url=${encodeURIComponent(alt)}`);
    if (!r || !r.ok) throw new Error();
    const data = await r.json();
    const link = canonicalUrl(data.url);
    const tabs = loadTabs();
    let tab = tabs.find((t) => (tabId ? t.id === tabId : canonicalUrl(t.link || "").split("?")[0] === link));
    if (tab) {
      if (tab.sheet !== data.sheet) delete tab.fit;
      tab.sheet = data.sheet;
    } else {
      tab = { id: newId(), song: data.song, artist: data.artist, link, source: sourceLabel(link), sheet: data.sheet, addedAt: new Date().toISOString() };
      tabs.unshift(tab);
    }
    saveTabs(tabs);
    history.replaceState(null, "", `play.html?id=${tab.id}`);
    setStatus("");
    openSong(tab);
  } catch {
    showFinder();
    setStatus("לא הצלחנו להביא את האקורדים לשיר הזה. נסה שיר אחר או הדבק ידנית.");
  }
}

$("manual-btn").addEventListener("click", () => showEditor(null));

// ─── Editor ───────────────────────────────────────────────
function showEditor(tab) {
  showOnly("editor");
  document.querySelector('[data-nav="play"]').classList.toggle("active", !tab);
  $("f-song").value = tab?.song || "";
  $("f-artist").value = tab?.artist || "";
  $("f-sheet").value = tab?.sheet || "";
  $("f-link").value = tab?.link ? prettyUrl(tab.link) : "";
  updateDetect();
  ($("f-song").value ? $("f-sheet") : $("f-song")).focus();
}

function updateDetect() {
  const text = $("f-sheet").value;
  const el = $("f-detect");
  if (!text.trim()) return (el.hidden = true);
  const chords = uniqueChords(text);
  el.className = `detect-status ${chords.length ? "success" : "warn"}`;
  el.replaceChildren(
    icon(chords.length ? "sparkle" : "alert"),
    h("span", {}, chords.length ? `זוהו ${chords.length} אקורדים שונים` : "לא זוהו אקורדים — ודא שכל אקורד בשורה נפרדת מעל המילים")
  );
  el.hidden = false;
}

$("f-sheet").addEventListener("input", updateDetect);

$("f-paste").addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) return showToast("הלוח ריק", { type: "error" });
    $("f-sheet").value = text;
    updateDetect();
  } catch {
    showToast("אין גישה ללוח — הדבק ידנית בתיבה", { type: "info" });
    $("f-sheet").focus();
  }
});

$("song-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const err = $("f-error");
  const fail = (msg, field) => {
    err.replaceChildren(icon("alert"), h("span", {}, msg));
    err.hidden = false;
    field.focus();
  };
  err.hidden = true;
  const name = $("f-song").value.trim();
  const artist = $("f-artist").value.trim() || "לא ידוע";
  const sheet = $("f-sheet").value.replace(/\r\n?/g, "\n").replace(/\s+$/, "");
  const rawLink = $("f-link").value.trim();
  const link = rawLink ? canonicalUrl(normalizeUrl(rawLink)) : "";
  if (!name) return fail("חסר שם שיר.", $("f-song"));
  if (!uniqueChords(sheet).length) return fail("לא זוהו אקורדים בטקסט.", $("f-sheet"));
  if (rawLink && !link) return fail("הקישור לא תקין.", $("f-link"));

  const tabs = loadTabs();
  let tab = song && tabs.find((t) => t.id === song.id);
  if (tab) {
    const changed = tab.sheet !== sheet;
    Object.assign(tab, { song: name, artist, sheet, link, source: link ? sourceLabel(link) : "" });
    if (changed) delete tab.fit; // re-fit after the chords changed
  } else {
    tab = { id: newId(), song: name, artist, sheet, link, source: link ? sourceLabel(link) : "", addedAt: new Date().toISOString() };
    tabs.unshift(tab);
  }
  saveTabs(tabs);
  history.replaceState(null, "", `play.html?id=${tab.id}`);
  openSong(tab);
});

// ─── Player ───────────────────────────────────────────────
function openSong(tab) {
  const all = loadTabs();
  const stored = all.find((t) => t.id === tab.id);
  if (stored) {
    stored.lastPlayed = new Date().toISOString();
    saveTabs(all);
  }
  song = tab;
  requestWake();
  showOnly("player");
  document.querySelector('[data-nav="play"]').classList.remove("active");
  document.title = `${tab.song} · מדף הטאבים`;
  $("p-song").textContent = tab.song;
  $("p-artist").textContent = tab.artist;
  $("p-source").hidden = !tab.link;
  if (tab.link) $("p-source").href = tab.link;
  $("p-simplify").checked = tab.fit?.simplify ?? profile.simplify;
  if (tab.fit) view = { capo: tab.fit.capo, shift: tab.fit.shift };
  else autoFit(false);
  renderPlayer();
}

function currentProfile() {
  return { ...profile, simplify: $("p-simplify").checked };
}

function autoFit(announce = true) {
  const best = bestVersion(uniqueChords(song.sheet), currentProfile());
  view = { capo: best.capo, shift: best.shift };
  persistFit();
  if (announce) showToast(best.missing.length ? "זו ההתאמה הכי קרובה לאקורדים שלך" : "הותאם — כל האקורדים מוכרים לך", { type: "success" });
}

function persistFit() {
  const tabs = loadTabs();
  const t = tabs.find((x) => x.id === song.id);
  if (!t) return;
  t.fit = { ...view, simplify: $("p-simplify").checked };
  song.fit = t.fit;
  saveTabs(tabs);
}

function renderPlayer() {
  const p = currentProfile();
  const opts = { ...view, profile: p };
  $("p-capo").textContent = view.capo;
  $("p-shift").textContent = view.shift > 0 ? `+${view.shift}` : view.shift;
  const best = bestVersion(uniqueChords(song.sheet), p);
  const isBest = best.capo === view.capo && best.shift === view.shift;

  const shapes = [...new Set(uniqueChords(song.sheet).map((c) => playName(c, opts)))];
  const missing = shapes.filter((s) => !playable(s, p));

  $("p-fit").replaceChildren(
    h("span", { class: "fit-capo" }, view.capo ? `קאפו בסריג ${view.capo}` : "בלי קאפו"),
    h("span", { class: "fit-sep" }, "·"),
    missing.length
      ? h("span", { class: "fit-warn" }, `${missing.length === 1 ? "אקורד אחד חדש" : `${missing.length} אקורדים חדשים`}: `, h("bdi", {}, missing.join(", ")))
      : h("span", { class: "fit-ok" }, icon("check"), "כל האקורדים מוכרים לך"),
    isBest ? null : h("button", { type: "button", class: "btn btn-ghost btn-sm fit-reset", onclick: () => { autoFit(); renderPlayer(); } }, "חזרה להמלצה")
  );

  $("p-diagrams").replaceChildren(
    ...shapes.map((name) => {
      const svg = chordDiagram(name);
      const box = h("figure", { class: `diagram${missing.includes(name) ? " is-new" : ""}` });
      if (svg) box.insertAdjacentHTML("beforeend", svg);
      else box.append(h("div", { class: "diagram-none" }, "?"));
      box.append(h("figcaption", { dir: "ltr" }, name));
      return box;
    })
  );

  const dir = /[\u0590-\u05FF]/.test(song.sheet) ? "rtl" : "ltr";
  $("p-sheet").dir = dir;
  $("p-sheet").replaceChildren(...buildSheet(renderSheetLines(song.sheet, opts)));
}

const SECTION_RE = /^\s*(פתיחה|בית|פזמון|מעבר|סיום|גשר|אינטרו|סולו|קודה)(?=$|[\s:\d(\-–]).{0,20}$/;

// Chords sit directly above the syllable they belong to: each chord + the lyric
// fragment under it is one inline block, so lines wrap without breaking alignment.
function buildSheet(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.kind === "lyric") {
      if (!line.text.trim()) out.push(h("div", { class: "sheet-gap" }));
      else if (SECTION_RE.test(line.text)) out.push(h("div", { class: "sheet-section" }, line.text.trim()));
      else out.push(h("div", { class: "sheet-line" }, h("span", { class: "seg" }, h("span", { class: "seg-text" }, line.text))));
      continue;
    }
    const next = lines[i + 1];
    const items = line.items;
    if (!next || next.kind !== "lyric" || !next.text.trim() || SECTION_RE.test(next.text)) {
      out.push(h("div", { class: "sheet-line chord-only" }, items.map((it) =>
        h("span", { class: "seg" }, h("span", { class: "seg-chord", dir: "ltr" }, it.name)))));
      continue;
    }
    i++;
    const text = next.text;
    const segs = [];
    const first = items.length ? Math.min(items[0].at, text.length) : text.length;
    if (first > 0) segs.push(h("span", { class: "seg" }, h("span", { class: "seg-chord" }, " "), h("span", { class: "seg-text" }, text.slice(0, first))));
    items.forEach((it, k) => {
      const from = Math.min(it.at, text.length);
      const to = k + 1 < items.length ? Math.min(items[k + 1].at, text.length) : text.length;
      segs.push(h("span", { class: "seg" },
        h("span", { class: "seg-chord", dir: "ltr" }, it.name),
        h("span", { class: "seg-text" }, text.slice(from, to) || " ")));
    });
    out.push(h("div", { class: "sheet-line" }, segs));
  }
  return out;
}

// ─── Text size ───────────────────────────────────────────
let textSize = Number(localStorage.getItem("guitar-text-size")) || 1;
function applySize() {
  $("p-sheet").style.setProperty("--sheet-size", textSize);
  $("p-size").textContent = `${Math.round(textSize * 100)}%`;
}
applySize();

document.querySelectorAll("[data-step]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const key = btn.dataset.step;
    const dir = Number(btn.dataset.dir);
    if (key === "size") {
      textSize = Math.round(Math.min(1.6, Math.max(0.9, textSize + dir * 0.1)) * 10) / 10;
      try { localStorage.setItem("guitar-text-size", textSize); } catch {}
      return applySize();
    }
    if (key === "capo") view.capo = Math.min(9, Math.max(0, view.capo + dir));
    else view.shift = ((view.shift + dir + 17) % 12) - 5; // keep within −5…+6
    persistFit();
    renderPlayer();
  })
);

$("p-simplify").addEventListener("change", () => {
  persistFit();
  renderPlayer();
});
$("p-auto").addEventListener("click", () => {
  autoFit();
  renderPlayer();
});
$("p-tune").addEventListener("click", () => ($("tune-modal").hidden = false));
$("tune-done").addEventListener("click", () => ($("tune-modal").hidden = true));
$("tune-modal").addEventListener("click", (e) => {
  if (e.target.id === "tune-modal") $("tune-modal").hidden = true;
});
$("p-edit").addEventListener("click", () => showEditor(song));

// ─── Auto-scroll ─────────────────────────────────────────
const SPEEDS = [0, 18, 30, 45];
const SPEED_LABELS = ["גלילה", "איטי", "בינוני", "מהיר"];
let speedIdx = 0;
let scrollRaf = 0;
let lastTs = 0;
let scrollAcc = 0;

function scrollTick(ts) {
  if (lastTs) {
    scrollAcc += (SPEEDS[speedIdx] * (ts - lastTs)) / 1000;
    if (scrollAcc >= 1) {
      window.scrollBy(0, Math.floor(scrollAcc));
      scrollAcc %= 1;
    }
  }
  lastTs = ts;
  if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 2) return setSpeed(0);
  scrollRaf = requestAnimationFrame(scrollTick);
}

function setSpeed(i) {
  speedIdx = i;
  cancelAnimationFrame(scrollRaf);
  lastTs = 0;
  const on = i > 0;
  $("p-scroll").setAttribute("aria-pressed", String(on));
  $("p-scroll-label").textContent = SPEED_LABELS[i];
  if (on) scrollRaf = requestAnimationFrame(scrollTick);
}

$("p-scroll").addEventListener("click", () => setSpeed((speedIdx + 1) % SPEEDS.length));
window.addEventListener("touchstart", (e) => {
  if (speedIdx && !e.target.closest(".play-bar")) setSpeed(0);
}, { passive: true });

// ─── Profile ─────────────────────────────────────────────
function openProfile() {
  $("profile-chips").replaceChildren(
    ...PICKER_CHORDS.map((name) =>
      h(
        "button",
        {
          type: "button",
          class: "chord-chip",
          dir: "ltr",
          "aria-pressed": String(profile.known.includes(name)),
          onclick: (e) => {
            const on = e.currentTarget.getAttribute("aria-pressed") !== "true";
            e.currentTarget.setAttribute("aria-pressed", String(on));
          },
        },
        name
      )
    )
  );
  $("profile-barre").checked = profile.barre;
  $("profile-simplify").checked = profile.simplify;
  $("profile-modal").hidden = false;
}

function closeProfile(save) {
  if (save) {
    profile = {
      known: [...$("profile-chips").querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent),
      barre: $("profile-barre").checked,
      simplify: $("profile-simplify").checked,
    };
    saveProfile(profile);
    if (song) {
      autoFit();
      renderPlayer();
    }
  }
  $("profile-modal").hidden = true;
}

$("p-profile").addEventListener("click", () => {
  $("tune-modal").hidden = true;
  openProfile();
});
$("profile-done").addEventListener("click", () => closeProfile(true));
$("profile-modal").addEventListener("click", (e) => {
  if (e.target.id === "profile-modal") closeProfile(false);
});

// ─── Wake lock: keep the screen on while playing ─────────
let wakeLock = null;
async function requestWake() {
  try {
    if ("wakeLock" in navigator && !wakeLock && document.visibilityState === "visible") {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => (wakeLock = null));
    }
  } catch {}
}
function releaseWake() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && song && !$("player").hidden) requestWake();
});

// ─── Start ───────────────────────────────────────────────
function start() {
  const id = params.get("id");
  const tab = id && loadTabs().find((t) => t.id === id);
  if (tab && tab.sheet) return openSong(tab);
  if (tab && CHORD_SITE_RE.test(tab.link || "")) return loadFromUrl(tab.link, tab.id);
  if (CHORD_SITE_RE.test(params.get("url") || "")) return loadFromUrl(params.get("url"));
  // Text shared in from another app's share sheet.
  const shared = params.get("text");
  if (shared || tab) {
    showEditor(tab || null);
    if (shared) {
      $("f-sheet").value = shared;
      $("f-song").value = params.get("title") || "";
      updateDetect();
    }
    return;
  }
  showFinder();
}

window.addEventListener("sync-updated", () => {
  if (!song) return;
  const fresh = loadTabs().find((t) => t.id === song.id);
  if (fresh && fresh.sheet) openSong(fresh);
});

start();
