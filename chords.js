// Chord engine: parse, transpose, simplify, and pick the capo that best fits the player.
const NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const NOTE_INDEX = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, Fb: 4, "E#": 5, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11, Cb: 11, "B#": 0 };

const CHORD_RE = /^([A-G][#b]?)([^/\s]*)(?:\/([A-G][#b]?))?$/;
const QUALITY_RE = /^(m|min|maj|M|dim|aug|sus|add|\d|\+|°|ø|-|\(|\))*$/;

// Fingerings, low E → high e. "x" = muted string.
const SHAPES = {
  C: "x32010", D: "xx0232", E: "022100", G: "320003", A: "x02220",
  Am: "x02210", Em: "022000", Dm: "xx0231",
  E7: "020100", A7: "x02020", D7: "xx0212", G7: "320001", C7: "x32310", B7: "x21202",
  Cmaj7: "x32000", Fmaj7: "xx3210", Gmaj7: "320002", Dmaj7: "xx0222", Amaj7: "x02120",
  Am7: "x02010", Bm7: "x20202", Em7: "022030", Dm7: "xx0211",
  Asus2: "x02200", Dsus2: "xx0230", Asus4: "x02230", Dsus4: "xx0233", Esus4: "022200",
  Cadd9: "x32030",
  F: "133211", Bm: "x24432", "F#m": "244222", Bb: "x13331", B: "x24442",
  Gm: "355333", Cm: "x35543", "C#m": "x46654", Fm: "133111", "G#m": "466444",
  Eb: "x65343", Ab: "466544", "F#": "244322", "C#": "x46664", "Bbm": "x13321", "Ebm": "x68876",
};
const BARRE_CHORDS = new Set(["F", "Bm", "F#m", "Bb", "B", "Gm", "Cm", "C#m", "Fm", "G#m", "Eb", "Ab", "F#", "C#", "Bbm", "Ebm"]);
const PICKER_CHORDS = ["C", "D", "E", "G", "A", "Am", "Em", "Dm", "E7", "A7", "D7", "G7", "B7", "Am7", "Em7", "Cmaj7", "Fmaj7", "Cadd9", "Asus2", "Dsus4"];

const DEFAULT_PROFILE = { known: ["C", "D", "E", "G", "A", "Am", "Em", "Dm"], barre: false, simplify: true };
const PROFILE_KEY = "guitar-profile";

function loadProfile() {
  try {
    return { ...DEFAULT_PROFILE, ...JSON.parse(localStorage.getItem(PROFILE_KEY) || "{}") };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

function saveProfile(p) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

function parseChord(token) {
  const m = CHORD_RE.exec(token);
  if (!m || NOTE_INDEX[m[1]] == null || !QUALITY_RE.test(m[2])) return null;
  if (m[3] && NOTE_INDEX[m[3]] == null) return null;
  return { root: NOTE_INDEX[m[1]], quality: m[2], bass: m[3] ? NOTE_INDEX[m[3]] : null };
}

const isChord = (token) => parseChord(token) !== null;
const FILLER = /^(\||\/|-+|x\d+|\(?\d+x\)?|\.+|:|%|\[|\]|\(|\))$/i;

function isChordLine(line) {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return false;
  const chords = tokens.filter(isChord).length;
  return chords > 0 && tokens.every((t) => isChord(t) || FILLER.test(t));
}

function chordName({ root, quality, bass }) {
  return NOTES[root] + quality + (bass != null ? "/" + NOTES[bass] : "");
}

function transposeChord(c, n) {
  return { ...c, root: (c.root + n + 120) % 12, bass: c.bass == null ? null : (c.bass + n + 120) % 12 };
}

// Reduce to the closest triad: keep minor/major (and dim), drop extensions and slash bass.
function simplifyChord(c) {
  const q = c.quality;
  let quality = "";
  if (/^(dim|°)/.test(q)) quality = "m";
  else if (/^(m(?!aj)|min|-)/.test(q)) quality = "m";
  return { root: c.root, quality, bass: null };
}

function uniqueChords(text) {
  const out = new Map();
  for (const line of text.split("\n")) {
    if (!isChordLine(line)) continue;
    for (const t of line.trim().split(/\s+/)) {
      const c = parseChord(t);
      if (c) out.set(t, c);
    }
  }
  return [...out.values()];
}

function playable(name, profile) {
  const base = name.split("/")[0];
  if (profile.known.includes(base)) return true;
  if (profile.simplify && Object.values(EASY_SUB).includes(base)) return true;
  return profile.barre && BARRE_CHORDS.has(base);
}

const EASY_SUB = { F: "Fmaj7", Bm: "Bm7", B: "B7" };

// The shape actually played for one chord, given capo, key shift and profile.
function playName(c, { capo, shift, profile }) {
  let x = transposeChord(c, shift - capo);
  if (profile.simplify) x = simplifyChord(x);
  const name = chordName(x);
  return profile.simplify && !playable(name, profile) && EASY_SUB[name] ? EASY_SUB[name] : name;
}

// Try every capo 0–7 (and, if allowed, every key shift) and keep the version with the fewest unplayable shapes.
function bestVersion(chords, profile, { allowKeyChange = false } = {}) {
  let best = null;
  const shifts = allowKeyChange ? [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5, 6] : [0];
  for (const shift of shifts) {
    for (let capo = 0; capo <= 7; capo++) {
      const shapes = [...new Set(chords.map((c) => playName(c, { capo, shift, profile })))];
      const missing = shapes.filter((s) => !playable(s, profile));
      const score = missing.length * 100 + capo * 2 + Math.abs(shift) * 3;
      if (!best || score < best.score) best = { capo, shift, shapes, missing, score };
    }
  }
  return best;
}

// Chord lines become positioned chords; each keeps its original column (nudged right if names now collide).
function renderSheetLines(text, opts) {
  return text.split("\n").map((line) => {
    if (!isChordLine(line)) return { kind: "lyric", text: line };
    const items = [];
    let end = 0;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(line))) {
      const c = parseChord(m[0]);
      const name = c ? playName(c, opts) : m[0];
      const col = Math.max(m.index, items.length ? end + 1 : 0);
      items.push({ col, at: m.index, name });
      end = col + name.length;
    }
    return { kind: "chords", items };
  });
}

function chordDiagram(name) {
  const shape = SHAPES[name.split("/")[0]];
  if (!shape) return null;
  const frets = [...shape].map((f) => (f === "x" ? null : Number(f)));
  const played = frets.filter((f) => f > 0);
  const min = played.length ? Math.min(...played) : 1;
  const start = Math.max(...frets.filter((f) => f != null)) > 4 ? min : 1;
  const W = 72, H = 86, x0 = 10, y0 = 18, dx = 10.4, dy = 14;
  let svg = `<svg viewBox="0 0 ${W} ${H}" class="chord-svg" role="img" aria-label="${name}">`;
  svg += `<rect x="${x0}" y="${y0 - (start === 1 ? 3 : 0)}" width="${dx * 5}" height="${start === 1 ? 3 : 0}" class="nut"/>`;
  for (let s = 0; s < 6; s++) svg += `<line x1="${x0 + s * dx}" y1="${y0}" x2="${x0 + s * dx}" y2="${y0 + dy * 4}" class="str"/>`;
  for (let f = 0; f <= 4; f++) svg += `<line x1="${x0}" y1="${y0 + f * dy}" x2="${x0 + dx * 5}" y2="${y0 + f * dy}" class="fret"/>`;
  if (start > 1) svg += `<text x="${x0 + dx * 5 + 4}" y="${y0 + dy * 0.7}" class="fret-no">${start}</text>`;
  frets.forEach((f, s) => {
    const x = x0 + s * dx;
    if (f == null) svg += `<text x="${x}" y="${y0 - 6}" class="mark" text-anchor="middle">×</text>`;
    else if (f === 0) svg += `<circle cx="${x}" cy="${y0 - 9}" r="3" class="open"/>`;
    else svg += `<circle cx="${x}" cy="${y0 + (f - start + 0.5) * dy}" r="4.2" class="dot"/>`;
  });
  return svg + "</svg>";
}
