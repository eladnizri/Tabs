const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
let profile = loadProfile();
let song = null; // the saved tab object being played
let view = { capo: 0, shift: 0 };

// ─── Editor ───────────────────────────────────────────────
function showEditor(tab) {
  $("player").hidden = true;
  $("editor").hidden = false;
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
  song = tab;
  $("editor").hidden = true;
  $("player").hidden = false;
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

  const shapes = [...new Set(uniqueChords(song.sheet).map((c) => playName(c, opts)))];
  const missing = shapes.filter((s) => !playable(s, p));

  $("p-fit").replaceChildren(
    h("span", { class: "fit-capo" }, view.capo ? `קאפו בסריג ${view.capo}` : "בלי קאפו"),
    h("span", { class: "fit-sep" }, "·"),
    missing.length
      ? h("span", { class: "fit-warn" }, `${missing.length === 1 ? "אקורד אחד חדש" : `${missing.length} אקורדים חדשים`}: `, h("bdi", {}, missing.join(", ")))
      : h("span", { class: "fit-ok" }, icon("check"), "כל האקורדים מוכרים לך")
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
  $("p-sheet").replaceChildren(
    ...renderSheetLines(song.sheet, opts).map((line) =>
      line.kind === "chords"
        ? h("div", { class: "sheet-chords" }, line.items.map((it) => h("span", { dir: "ltr", style: `${dir === "rtl" ? "right" : "left"}:${it.col}ch` }, it.name)))
        : h("div", { class: "sheet-lyric" }, line.text || " ")
    )
  );
}

document.querySelectorAll("[data-step]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const key = btn.dataset.step;
    const dir = Number(btn.dataset.dir);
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
$("p-edit").addEventListener("click", () => showEditor(song));

// ─── Auto-scroll ─────────────────────────────────────────
const SPEEDS = [0, 18, 30, 45];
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
  $("p-scroll-label").textContent = on ? `מהירות ${i}` : "גלילה";
  if (on) scrollRaf = requestAnimationFrame(scrollTick);
}

$("p-scroll").addEventListener("click", () => setSpeed((speedIdx + 1) % SPEEDS.length));
window.addEventListener("touchstart", (e) => {
  if (speedIdx && !e.target.closest("#p-scroll")) setSpeed(0);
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

$("p-profile").addEventListener("click", openProfile);
$("profile-done").addEventListener("click", () => closeProfile(true));
$("profile-modal").addEventListener("click", (e) => {
  if (e.target.id === "profile-modal") closeProfile(false);
});

// ─── Start ───────────────────────────────────────────────
function start() {
  const id = params.get("id");
  const tab = id && loadTabs().find((t) => t.id === id);
  if (tab && tab.sheet) return openSong(tab);
  // Text shared in from another app's share sheet.
  const shared = params.get("text");
  showEditor(tab || null);
  if (shared) {
    $("f-sheet").value = shared;
    $("f-song").value = params.get("title") || "";
    updateDetect();
  }
}

window.addEventListener("sync-updated", () => {
  if (!song) return;
  const fresh = loadTabs().find((t) => t.id === song.id);
  if (fresh && fresh.sheet) openSong(fresh);
});

start();
