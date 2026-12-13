// Song search + chord-sheet fetch for the guitar-tabs PWA.
//   GET ?q=<song or artist>     → [{ song, artist, url }]
//   GET ?url=<negina song url>  → { song, artist, url, sheet }
const ORIGIN = "https://negina.co.il";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function json(data: unknown, status = 200, cache = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache ? `public, max-age=${cache}` : "no-store" },
  });
}

async function get(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "he,en;q=0.8" } });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r;
}

async function search(q: string) {
  const r = await get(`${ORIGIN}/search-artists-and-songs?query=${encodeURIComponent(q)}`);
  const items = (await r.json()) as Array<{ slug: string; name: string; artist?: string; artistName?: string; type: string }>;
  return items
    .filter((i) => i.type === "song" && i.artist && i.slug)
    .slice(0, 12)
    .map((i) => ({
      song: i.name,
      artist: i.artistName || "",
      url: `${ORIGIN}/chords/${encodeURIComponent(i.artist!)}/${encodeURIComponent(i.slug)}`,
    }));
}

const decode = (s: string) =>
  s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");

// Negina renders each line as a row of "phrases": an optional chord above a lyric fragment.
// Convert that to plain text: a chord line above each lyric line, chords at the lyric column they sit on.
function toSheet(html: string) {
  const start = html.indexOf('<div class="song-text__wrp');
  if (start === -1) return "";
  const next = html.indexOf('<div class="song-text__wrp', start + 20);
  const body = html.slice(start, next === -1 ? html.indexOf("</section>", start) : next);

  const out: string[] = [];
  for (const section of body.split('<div class="section">').slice(1)) {
    for (const row of section.split("<div data-col1=").slice(1)) {
      const phraseRe = /<div class="phrase([^"]*)">(?:<div class="chord">([\s\S]*?)<\/div>)?<div class="lyric">([\s\S]*?)<\/div><\/div>/g;
      let chords = "";
      let lyric = "";
      let m;
      while ((m = phraseRe.exec(row))) {
        const noLyric = m[1].includes("noLyric");
        const join = m[1].includes("join"); // continues the previous word
        const chord = m[2] ? decode(m[2]).trim() : "";
        const raw = m[3].replace(/<span class="gutter">[\s\S]*?<\/span>/g, "");
        const text = noLyric ? "" : decode(raw).replace(/-{2,}/g, "").replace(/\s+/g, " ");
        if (text.trim() && lyric && !join && !/\s$/.test(lyric) && !/^\s/.test(text)) lyric += " ";
        if (chord) {
          const col = Math.max(lyric.length, chords.length ? chords.length + 1 : 0);
          chords = chords.padEnd(col) + chord;
        }
        lyric += text;
      }
      lyric = lyric.trim() === "*" ? "" : lyric.replace(/\s+$/, "");
      if (chords) out.push(chords);
      if (lyric || !chords) out.push(lyric);
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function song(url: string) {
  const u = new URL(url);
  if (u.hostname !== "negina.co.il" && u.hostname !== "www.negina.co.il") throw new Error("unsupported host");
  if (!u.pathname.startsWith("/chords/")) throw new Error("not a song page");
  const html = await (await get(`${ORIGIN}${u.pathname}`)).text();
  const parts = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p).replace(/-/g, " "));
  const title = /<p class="song-breadcrumbs__title">אקורדים לשיר (.*?) של (.*?)<\/p>/.exec(html);
  return {
    song: title ? decode(title[1]) : parts[2] || "",
    artist: title ? decode(title[2]) : parts[1] || "",
    url: `${ORIGIN}${u.pathname}`,
    sheet: toSheet(html),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const p = new URL(req.url).searchParams;
  try {
    const q = (p.get("q") || "").trim();
    if (q) return json(await search(q.slice(0, 80)), 200, 3600);
    const url = p.get("url");
    if (url) {
      const s = await song(url);
      if (!s.sheet) return json({ error: "no chords found" }, 404);
      return json(s, 200, 86400);
    }
    return json({ error: "missing q or url" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 502);
  }
});
