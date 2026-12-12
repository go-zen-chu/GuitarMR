/**
 * The play view: the song's measures in play order (repeats and jumps
 * expanded), each showing its chords at their beats, the lyrics of the
 * current verse, the tab and chord diagrams when the gts file has them (a
 * score with both chords and tab can show either alone). Playing
 * follows the tempo: the current measure is highlighted, its beat marks
 * (4, 8 or 16 per 4/4 measure, from the song's feel) fill in, and the
 * view scrolls so the current line stays near the top, on any screen size.
 * The chords and the tab can be heard (synth.ts), each switched on its own.
 * The explanation (explain.ts) adds each chord's degree in the key and
 * brackets over the song's telling progressions; a bracket's name opens
 * what the progression does.
 */

import {
  type Beat,
  type GtsDocument,
  type Key,
  type PlayStep,
  type Progression,
  type SongScale,
  type SoundEvent,
  type SoundingChords,
  type TimedBeat,
  degreeName,
  lyricsFor,
  playOrder,
  progressions,
  songKey,
  songScale,
  soundEvents,
  soundingChords,
  tabBeats,
  tuningOf,
} from "@guitarmr/gts";
import { type BracketPiece, brackets, keyNote, progressionDetail, scaleDetail } from "./explain.ts";
import type { Messages } from "./i18n.ts";
import { type Synth, createSynth } from "./synth.ts";

export const SVG = "http://www.w3.org/2000/svg";
const ZOOM_KEY = "guitarmr.player.zoom";
const CLICK_KEY = "guitarmr.player.click";
const CHORD_SOUND_KEY = "guitarmr.player.chordSound";
const TAB_SOUND_KEY = "guitarmr.player.tabSound";
const EXPLAIN_KEY = "guitarmr.player.explain";
const VIEW_KEY = "guitarmr.player.view";
/** Seconds of sound scheduled ahead on the audio clock. */
const LOOKAHEAD = 0.12;

/** "F#m7-5" → "F♯m7-5", "Bb" → "B♭" (display only). */
export function prettyChord(symbol: string): string {
  return symbol.replace(/^([A-G])#/, "$1♯").replace(/^([A-G])b/, "$1♭").replace(/\/([A-G])#/, "/$1♯").replace(/\/([A-G])b/, "/$1♭");
}

/** What the measures show: the chord names, the tab, or both. */
type View = "both" | "chords" | "tab";
const isView = (value: string | null | undefined): value is View => value === "both" || value === "chords" || value === "tab";

type Note = NonNullable<Beat["notes"]>[number];

/** A tab note as written on its line: "5", "x" (dead), "(5)" (ghost), "<12>" (harmonic). */
function fretText(note: Note): string {
  const fret = note.dead ? "x" : String(note.fret ?? "");
  return note.ghost ? `(${fret})` : note.harmonic ? `<${fret}>` : fret;
}

/** How a note moves on: h (hammer-on), p (pull-off), / (slide), b (bend), ~ (vibrato). */
function techniqueText(note: Note): string {
  const slur = note.slur === "hammer-on" ? "h" : note.slur === "pull-off" ? "p" : note.slur === "slide" ? "/" : "";
  return `${slur}${note.bend ? "b" : ""}${note.vibrato ? "~" : ""}`;
}

/** A small chord diagram: strings 6 (left) to 1, frets from the lowest used. */
function diagram(frets: (number | null)[]): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 60 70");
  svg.setAttribute("class", "diagram");
  const played = frets.filter((f): f is number => typeof f === "number" && f > 0);
  const base = played.length && Math.max(...played) > 4 ? Math.min(...played) : 1;
  const x = (s: number) => 8 + (5 - s) * 9; // s: 0 = string 1 (high)
  const add = (name: string, attrs: Record<string, string | number>, text?: string) => {
    const el = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (text) el.textContent = text;
    svg.append(el);
  };
  for (let s = 0; s < 6; s++) add("line", { x1: x(s), y1: 14, x2: x(s), y2: 66, class: "dg-line" });
  for (let f = 0; f <= 4; f++) add("line", { x1: 8, y1: 14 + f * 13, x2: 53, y2: 14 + f * 13, class: f === 0 && base === 1 ? "dg-nut" : "dg-line" });
  if (base > 1) add("text", { x: 56, y: 24, class: "dg-text" }, String(base));
  frets.forEach((f, s) => {
    if (f === null || f === -1) add("text", { x: x(s), y: 10, class: "dg-text", "text-anchor": "middle" }, "×");
    else if (f === 0) add("circle", { cx: x(s), cy: 7, r: 3, class: "dg-open" });
    else add("circle", { cx: x(s), cy: 14 + (f - base + 0.5) * 13, r: 4, class: "dg-dot" });
  });
  return svg;
}

/** The play view, its words in the language of `text`. */
export function createPlayer(text: Messages) {
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const el = {
    root: $<HTMLElement>("player"),
    title: $<HTMLElement>("player-title"),
    meta: $<HTMLElement>("player-meta"),
    bars: $<HTMLElement>("player-bars"),
    play: $<HTMLButtonElement>("player-play"),
    bpm: $<HTMLInputElement>("player-bpm"),
    slower: $<HTMLButtonElement>("player-slower"),
    faster: $<HTMLButtonElement>("player-faster"),
    click: $<HTMLInputElement>("player-click"),
    chordSound: $<HTMLInputElement>("player-chord-sound"),
    tabSound: $<HTMLInputElement>("player-tab-sound"),
    smaller: $<HTMLButtonElement>("player-smaller"),
    larger: $<HTMLButtonElement>("player-larger"),
    count: $<HTMLElement>("player-count"),
    close: $<HTMLButtonElement>("player-close"),
    feel: $<HTMLElement>("player-feel"),
    view: $<HTMLElement>("player-view"),
    explain: $<HTMLButtonElement>("player-explain"),
    notes: $<HTMLElement>("player-notes"),
    detail: $<HTMLElement>("player-detail"),
    detailBody: $<HTMLElement>("player-detail-body"),
    detailClose: $<HTMLButtonElement>("player-detail-close"),
  };

  let doc: GtsDocument | null = null;
  /** Beat marks per 4/4 measure: 4 (quarters), 8 (eighths) or 16 (sixteenths). */
  let feel: 4 | 8 | 16 = 4;
  let currentSlot = -1;
  let steps: PlayStep[] = [];
  let cells: HTMLElement[] = [];
  let totalBeats = 0;
  // Timing: position in beats = anchorBeat + (clock() - anchorTime) * bpm / 60.
  let playing = false;
  let anchorBeat = 0;
  let anchorTime = 0;
  let current = -1;
  let rowTop = -1;
  let frame = 0;
  let audio: AudioContext | null = null;
  let nextClick = 0;
  let synth: Synth | null = null;
  let sounds: SoundEvent[] = [];
  let nextSound = 0;
  let wakeLock: { release(): Promise<void> } | null = null;
  let key: Key | null = null;
  let found: Progression[] = [];
  let scale: SongScale | null = null;

  const store = {
    get: (k: string) => {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set: (k: string, v: string) => {
      try {
        localStorage.setItem(k, v);
      } catch {
        // per-viewer convenience only
      }
    },
  };
  let zoom = Number(store.get(ZOOM_KEY)) || 1;
  el.click.checked = store.get(CLICK_KEY) === "1";
  el.chordSound.checked = store.get(CHORD_SOUND_KEY) !== "0";
  el.tabSound.checked = store.get(TAB_SOUND_KEY) !== "0";
  let explainWanted = store.get(EXPLAIN_KEY) === "1";
  let explaining = false;
  const storedView = store.get(VIEW_KEY);
  let viewWanted: View = isView(storedView) ? storedView : "both";
  let view: View = "both";
  const applyZoom = () => el.root.style.setProperty("--zoom", String(zoom));
  applyZoom();

  const bpm = () => Math.min(Math.max(Number(el.bpm.value) || 80, 30), 300);
  const clock = () => (audio ? audio.currentTime : performance.now() / 1000);
  const position = () => (playing ? anchorBeat + ((clock() - anchorTime) * bpm()) / 60 : anchorBeat);
  const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function build() {
    if (!doc) return;
    steps = playOrder(doc);
    const sounding: SoundingChords[] = soundingChords(steps);
    totalBeats = steps.length ? steps[steps.length - 1]!.start + steps[steps.length - 1]!.beats : 0;
    sounds = soundEvents(doc, steps);
    // Each switch only shows when the score has that layer to hear.
    el.chordSound.closest("label")!.hidden = !sounds.some((e) => e.part === "chord");
    el.tabSound.closest("label")!.hidden = !sounds.some((e) => e.part === "tab");
    key = songKey(doc, steps);
    found = key ? progressions(steps, key) : [];
    scale = key ? songScale(doc, steps, key) : null;
    el.notes.replaceChildren(...(key ? keyNote(key, scale, doc.meta.capo ?? 0, found.length, text) : []));
    const lanes = brackets(found, steps, sounding);
    const shapes = doc.chordShapes ?? {};
    const hasLyrics = steps.some((s) => s.measure.lyrics?.length);
    const timed = tabBeats(doc, steps);
    const hasTab = timed.some((beats) => beats.length);
    // Choosing chords or tab alone only makes sense when the score has both.
    el.view.hidden = !hasTab || !sounding.some((s) => s.chords.length);
    el.title.textContent = doc.meta.title;
    const facts = [
      doc.meta.key ? `Key ${prettyChord(doc.meta.key)}` : "",
      doc.meta.capo ? `Capo ${doc.meta.capo}` : "",
      doc.meta.timeSignature ?? "",
      text.measures(steps.length),
    ].filter(Boolean);
    el.meta.textContent = facts.join(" · ");
    cells = steps.map((step, k) => {
      const m = step.measure;
      const cell = document.createElement("div");
      cell.className = "bar";
      cell.dataset.k = String(k);
      cell.tabIndex = 0;
      cell.setAttribute("role", "button");
      if (step.section) cell.classList.add("starts-section");
      if (m.barStart === "repeat-start") cell.classList.add("repeat-start");
      if (m.barEnd === "repeat-end") cell.classList.add("repeat-end");
      if (m.barEnd === "double" || m.barEnd === "final") cell.classList.add(m.barEnd);
      const head = document.createElement("div");
      head.className = "bar-head";
      const marks: string[] = [];
      if (step.section) marks.push(`[${step.section}]`);
      if (m.volta) marks.push(`${m.volta.join(",")}.`);
      if (m.navigation?.includes("segno")) marks.push("𝄋");
      if (m.navigation?.includes("coda")) marks.push("𝄌");
      if (m.navigation?.includes("to-coda")) marks.push("To 𝄌");
      if (m.navigation?.some((n) => n.startsWith("ds"))) marks.push("D.S.");
      if (m.navigation?.some((n) => n.startsWith("dc"))) marks.push("D.C.");
      if (m.navigation?.includes("fine")) marks.push("Fine");
      if (m.simile) marks.push("%");
      for (const text of marks) {
        const span = document.createElement("span");
        span.className = text.startsWith("[") ? "mark section" : "mark";
        span.textContent = text;
        head.append(span);
      }
      if (step.pass > 1) {
        const pass = document.createElement("span");
        pass.className = "mark pass";
        pass.textContent = text.pass(step.pass);
        head.append(pass);
      }
      const lane = document.createElement("div");
      const { chords, carried } = sounding[k]!;
      lane.className = `chords${carried ? " carried" : ""}`;
      // Each chord takes room in proportion to how long it sounds, but never
      // less than its name: long names push the next one along instead of
      // overlapping it.
      const firstBeat = chords[0]?.beat ?? 1;
      if (firstBeat > 1) {
        const lead = document.createElement("span");
        lead.className = "lead";
        lead.style.flexGrow = String(firstBeat - 1);
        lane.append(lead);
      }
      chords.forEach((c, j) => {
        const chord = document.createElement("span");
        chord.className = "chord";
        const end = chords[j + 1]?.beat ?? step.beats + 1;
        chord.style.flexGrow = String(Math.max(end - (c.beat ?? 1), 0.25));
        chord.textContent = prettyChord(c.symbol);
        lane.append(chord);
      });
      cell.append(head, lane);
      if (key) cell.append(degreeLane(chords, carried, step.beats, key));
      if (lanes.tracks) cell.append(bracketLane(lanes.pieces.get(k) ?? [], lanes.tracks));
      // Like lyrics, every measure of a song with tab gets its staff.
      if (hasTab) cell.append(tabLane(timed[k]!, step.beats));
      // Lyrics get their line in every measure of a song that has lyrics, so
      // chords and lyrics sit at the same height across a row; diagrams,
      // which only some measures have, come last.
      const lyric = lyricsFor(step);
      if (hasLyrics) {
        const p = document.createElement("div");
        p.className = "lyric";
        p.textContent = lyric ?? "";
        cell.append(p);
      }
      cell.append(beatMarks(step.beats));
      const withShapes = chords.filter((c) => c.shape && shapes[c.shape]);
      if (withShapes.length && !carried) {
        const row = document.createElement("div");
        row.className = "diagrams";
        for (const c of withShapes) row.append(diagram(shapes[c.shape!]!.frets as (number | null)[]));
        cell.append(row);
      }
      // Named by its contents (the tab and the beat marks are hidden from
      // screen readers), so the name holds the visible text, after the
      // measure number that is only spoken.
      const number = document.createElement("span");
      number.className = "sr-only";
      number.textContent = text.measureLabel(k + 1);
      cell.prepend(number);
      return cell;
    });
    el.bars.replaceChildren(...cells);
    current = -1;
    rowTop = -1;
    fit();
  }

  /**
   * Shrink chord names (and lyrics) that do not fit their measure, in two
   * steps; every measure of a row takes the step its tightest measure
   * needs, so a row keeps one size and its baselines line up.
   */
  function fit() {
    const levels = (selector: string) =>
      [...el.bars.querySelectorAll<HTMLElement>(selector)].map((node) => {
        node.classList.remove("fit-1", "fit-2");
        let level = 0;
        for (const cls of ["fit-1", "fit-2"]) {
          if (node.scrollWidth <= node.clientWidth + 1) break;
          node.classList.remove("fit-1");
          node.classList.add(cls);
          level++;
        }
        node.classList.remove("fit-1", "fit-2");
        return { node, level, top: node.closest<HTMLElement>(".bar")!.offsetTop };
      });
    for (const selector of [".chords", ".degrees", ".lyric"]) {
      const items = levels(selector);
      const rowLevel = new Map<number, number>();
      for (const { level, top } of items) rowLevel.set(top, Math.max(rowLevel.get(top) ?? 0, level));
      for (const { node, top } of items) {
        const level = rowLevel.get(top)!;
        if (level) node.classList.add(`fit-${level}`);
      }
    }
    placeBrackets();
  }

  /** The brackets' line under the degrees; every measure gets one, so lyrics stay level across a row. */
  function bracketLane(pieces: readonly BracketPiece[], tracks: number): HTMLElement {
    const lane = document.createElement("div");
    lane.className = "brackets";
    lane.style.setProperty("--tracks", String(tracks));
    for (const piece of pieces) {
      const part = document.createElement("div");
      part.className = "bracket";
      part.style.setProperty("--track", String(piece.track));
      if (piece.fromChord !== null) {
        part.classList.add("from");
        part.dataset.fromChord = String(piece.fromChord);
        const name = document.createElement("button");
        name.type = "button";
        name.className = "bracket-name";
        name.dataset.pick = String(piece.progression);
        name.dataset.place = String(piece.place);
        const id = found[piece.progression]!.id;
        name.textContent = text.progressions[id]?.name ?? id;
        part.append(name);
      }
      if (piece.toChord !== null) {
        part.classList.add("to");
        part.dataset.toChord = String(piece.toChord);
      }
      lane.append(part);
    }
    return lane;
  }

  /** Stretch each bracket piece from its first chord's name to the end of its last chord, as laid out. */
  function placeBrackets() {
    if (!explaining) return;
    for (const part of el.bars.querySelectorAll<HTMLElement>(".bracket")) {
      const lane = part.parentElement!.getBoundingClientRect();
      const names = [...part.closest(".bar")!.querySelectorAll(".chords .chord")].map((c) => c.getBoundingClientRect());
      const from = part.dataset.fromChord === undefined ? undefined : names[Number(part.dataset.fromChord)];
      const to = part.dataset.toChord === undefined ? undefined : names[Number(part.dataset.toChord) + 1];
      const left = from ? from.left - lane.left : 0;
      const right = to ? to.left - lane.left - 4 : lane.width;
      part.style.left = `${left}px`;
      part.style.width = `${Math.max(right - left, 8)}px`;
    }
  }


  /** The tab on six lines (string 1 at the top), each beat placed by its time in the measure. */
  function tabLane(beats: readonly TimedBeat[], length: number): HTMLElement {
    const lane = document.createElement("div");
    lane.className = "tab";
    lane.setAttribute("aria-hidden", "true");
    for (const { beat, at } of beats) {
      const left = `${(Math.min(at / length, 1) * 100).toFixed(2)}%`;
      if (beat.slash) {
        const slash = document.createElement("span");
        slash.className = "tab-slash";
        slash.style.left = left;
        lane.append(slash);
        continue;
      }
      for (const note of beat.notes ?? []) {
        const fret = document.createElement("span");
        fret.className = note.tie ? "tab-note tie" : "tab-note";
        fret.style.left = left;
        fret.style.setProperty("--string", String(note.string));
        fret.textContent = fretText(note);
        const technique = techniqueText(note);
        if (technique) {
          const small = document.createElement("small");
          small.textContent = technique;
          fret.append(small);
        }
        lane.append(fret);
      }
    }
    return lane;
  }

  /** Each chord's degree under its name, taking the same room as the chord line. */
  function degreeLane(chords: SoundingChords["chords"], carried: boolean, beats: number, inKey: Key): HTMLElement {
    const lane = document.createElement("div");
    lane.className = `degrees${carried ? " carried" : ""}`;
    lane.setAttribute("aria-hidden", "true");
    const firstBeat = chords[0]?.beat ?? 1;
    if (firstBeat > 1) {
      const lead = document.createElement("span");
      lead.className = "lead";
      lead.style.flexGrow = String(firstBeat - 1);
      lane.append(lead);
    }
    chords.forEach((c, j) => {
      const degree = document.createElement("span");
      degree.className = "degree";
      const end = chords[j + 1]?.beat ?? beats + 1;
      degree.style.flexGrow = String(Math.max(end - (c.beat ?? 1), 0.25));
      degree.textContent = degreeName(c.symbol, inKey) ?? "";
      lane.append(degree);
    });
    return lane;
  }

  /** Show or hide the degrees, the brackets and the key note; they explain the chords, so not with the tab alone. */
  function setExplaining(next: boolean) {
    explaining = next && !!key && view !== "tab";
    el.root.classList.toggle("explaining", explaining);
    el.notes.hidden = !explaining;
    el.explain.setAttribute("aria-pressed", String(explaining));
    if (!explaining) pick(null);
    fit();
    rowTop = -1;
  }

  /** Show the chords, the tab or both (both when the score does not have the two to choose from). */
  function setView(next: View) {
    view = el.view.hidden ? "both" : next;
    el.root.classList.toggle("only-chords", view === "chords");
    el.root.classList.toggle("only-tab", view === "tab");
    for (const b of el.view.querySelectorAll<HTMLButtonElement>("button")) {
      b.setAttribute("aria-pressed", String(b.dataset.view === view));
    }
    el.explain.hidden = !key || view === "tab";
    setExplaining(explainWanted);
  }

  /** Mark the measures of one place of a progression and show its details; null hides them. */
  function pick(target: { progression: number; place: number } | null) {
    for (const cell of el.bars.querySelectorAll(".picked")) cell.classList.remove("picked");
    for (const b of el.root.querySelectorAll(".bracket-name[aria-current], .scale-name[aria-current]")) b.removeAttribute("aria-current");
    const progression = target ? found[target.progression] : undefined;
    const occurrence = target && progression?.occurrences[target.place];
    el.detail.hidden = !occurrence;
    if (!target || !progression || !occurrence) return;
    for (const k of occurrence.steps) cells[k]?.classList.add("picked");
    el.bars
      .querySelector(`.bracket-name[data-pick="${target.progression}"][data-place="${target.place}"]`)
      ?.setAttribute("aria-current", "true");
    el.detailBody.replaceChildren(...progressionDetail(progression, target.progression, target.place, text));
  }

  /** Show the details of the song's scale ("main") or of another fitting one (its index). */
  function showScale(which: string) {
    pick(null);
    const fit = which === "main" ? scale?.main : scale?.others[Number(which)];
    if (!doc || !key || !scale || !fit) return;
    el.notes.querySelector(`.scale-name[data-scale="${which}"]`)?.setAttribute("aria-current", "true");
    el.detailBody.replaceChildren(...scaleDetail(fit, key, scale, tuningOf(doc), text));
    el.detail.hidden = false;
    el.detail.scrollTop = 0;
  }

  /** The progression place a tapped name or button stands for. */
  const pickOf = (button: HTMLElement) => ({ progression: Number(button.dataset.pick), place: Number(button.dataset.place) });

  /** One mark per counted note of the measure; marks on the beat are taller. */
  function beatMarks(beats: number): HTMLElement {
    const row = document.createElement("div");
    row.className = `beats feel-${feel}`;
    row.setAttribute("aria-hidden", "true");
    const perBeat = feel / 4;
    for (let i = 0; i < beats * perBeat; i++) {
      const tick = document.createElement("span");
      tick.className = i % perBeat === 0 ? "tick on-beat" : "tick";
      row.append(tick);
    }
    return row;
  }

  function setFeel(next: 4 | 8 | 16) {
    feel = next;
    for (const b of el.feel.querySelectorAll<HTMLButtonElement>("button")) {
      b.setAttribute("aria-pressed", String(Number(b.dataset.feel) === feel));
    }
    cells.forEach((cell, k) => cell.querySelector(".beats")?.replaceWith(beatMarks(steps[k]!.beats)));
    currentSlot = -1;
    if (current >= 0) markBeat(Math.max(position(), steps[current]!.start));
  }

  /** Fill the marks of the current measure up to the note being played. */
  function markBeat(beat: number) {
    const step = steps[current];
    if (!step) return;
    const ticks = cells[current]!.querySelectorAll<HTMLElement>(".tick");
    const slot = Math.min(Math.floor((beat - step.start) * (feel / 4)), ticks.length - 1);
    if (slot === currentSlot) return;
    currentSlot = slot;
    ticks.forEach((t, i) => {
      t.classList.toggle("done", i < slot);
      t.classList.toggle("now", i === slot);
    });
  }

  function stepAt(beat: number): number {
    let lo = 0;
    let hi = steps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (steps[mid]!.start <= beat) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function show(beat: number) {
    if (!steps.length) return;
    const k = stepAt(Math.max(beat, 0));
    if (k !== current) {
      cells[current]?.classList.remove("current");
      for (const t of cells[current]?.querySelectorAll(".tick") ?? []) t.classList.remove("done", "now");
      current = k;
      currentSlot = -1;
      const cell = cells[k]!;
      cell.classList.add("current");
      // Keep the current line about a quarter down the screen.
      if (cell.offsetTop !== rowTop) {
        rowTop = cell.offsetTop;
        const bar = el.root.querySelector<HTMLElement>(".player-bar")!;
        const top = el.bars.offsetTop + cell.offsetTop - bar.offsetHeight - el.root.clientHeight * 0.18;
        el.root.scrollTo({ top: Math.max(top, 0), behavior: reduceMotion() ? "auto" : "smooth" });
      }
    }
    markBeat(Math.max(beat, 0));
  }

  function click(at: number, accent: boolean) {
    if (!audio || !el.click.checked) return;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = accent ? 1600 : 1000;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.06);
  }

  function tick() {
    const beat = position();
    if (beat >= totalBeats) {
      pause();
      anchorBeat = 0;
      show(0);
      el.root.scrollTo({ top: 0, behavior: reduceMotion() ? "auto" : "smooth" });
      return;
    }
    el.count.hidden = beat >= 0;
    if (beat < 0) el.count.textContent = String(Math.ceil(-beat));
    show(beat);
    if (audio) {
      // Schedule clicks and notes a little ahead on the audio clock (steady timing).
      const secondsPerBeat = 60 / bpm();
      while (anchorTime + (nextClick - anchorBeat) * secondsPerBeat < audio.currentTime + LOOKAHEAD) {
        const at = anchorTime + (nextClick - anchorBeat) * secondsPerBeat;
        const k = stepAt(Math.max(nextClick, 0));
        const downbeat = nextClick < 0 ? nextClick === -steps[0]!.beats : steps[k]!.start === nextClick;
        if (at >= audio.currentTime - 0.01) click(at, downbeat);
        nextClick++;
      }
      for (; nextSound < sounds.length; nextSound++) {
        const event = sounds[nextSound]!;
        const at = anchorTime + (event.at - anchorBeat) * secondsPerBeat;
        if (at >= audio.currentTime + LOOKAHEAD) break;
        const wanted = event.part === "chord" ? el.chordSound.checked : el.tabSound.checked;
        if (wanted && at >= audio.currentTime - 0.01) synth?.play(event, at, secondsPerBeat);
      }
    }
    frame = requestAnimationFrame(tick);
  }

  /** Time from `beat` on; `rewind` also starts the sound over from there (else what is scheduled stays). */
  function anchor(beat: number, rewind = true) {
    anchorBeat = beat;
    anchorTime = clock();
    if (!rewind) return;
    nextClick = Math.ceil(beat);
    synth?.stop();
    nextSound = sounds.findIndex((e) => e.at >= beat - 1e-6);
    if (nextSound < 0) nextSound = sounds.length;
  }

  async function play() {
    if (!steps.length) return;
    if (!audio) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      try {
        audio = Ctx ? new Ctx() : null;
      } catch {
        audio = null;
      }
    }
    await audio?.resume().catch(() => undefined);
    if (audio && !synth) synth = createSynth(audio);
    synth?.prepare(sounds);
    // Count in one measure before the first beat.
    const from = steps[stepAt(Math.max(anchorBeat, 0))]!;
    playing = true;
    anchor(Math.max(anchorBeat, 0) === 0 ? -from.beats : from.start - from.beats);
    el.play.textContent = text.pause;
    el.play.setAttribute("aria-pressed", "true");
    try {
      wakeLock = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null;
    } catch {
      wakeLock = null;
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  }

  function pause() {
    if (!playing) return;
    anchorBeat = Math.max(position(), 0);
    playing = false;
    cancelAnimationFrame(frame);
    synth?.stop();
    el.count.hidden = true;
    el.play.textContent = text.play;
    el.play.setAttribute("aria-pressed", "false");
    void wakeLock?.release().catch(() => undefined);
    wakeLock = null;
  }

  function seek(k: number) {
    const beat = steps[k]?.start ?? 0;
    if (playing) anchor(beat);
    else anchorBeat = beat;
    el.count.hidden = true;
    show(beat);
  }

  function setBpm(value: number) {
    const beat = position();
    el.bpm.value = String(Math.round(Math.min(Math.max(value, 30), 300)));
    if (playing) anchor(beat, false);
  }

  el.play.addEventListener("click", () => (playing ? pause() : void play()));
  el.slower.addEventListener("click", () => setBpm(bpm() - 4));
  el.faster.addEventListener("click", () => setBpm(bpm() + 4));
  el.bpm.addEventListener("change", () => setBpm(bpm()));
  el.click.addEventListener("change", () => store.set(CLICK_KEY, el.click.checked ? "1" : "0"));
  el.chordSound.addEventListener("change", () => store.set(CHORD_SOUND_KEY, el.chordSound.checked ? "1" : "0"));
  el.tabSound.addEventListener("change", () => store.set(TAB_SOUND_KEY, el.tabSound.checked ? "1" : "0"));
  el.smaller.addEventListener("click", () => {
    zoom = Math.max(0.7, Math.round((zoom - 0.15) * 100) / 100);
    store.set(ZOOM_KEY, String(zoom));
    applyZoom();
    fit();
    rowTop = -1;
  });
  el.larger.addEventListener("click", () => {
    zoom = Math.min(2, Math.round((zoom + 0.15) * 100) / 100);
    store.set(ZOOM_KEY, String(zoom));
    applyZoom();
    fit();
    rowTop = -1;
  });
  el.bars.addEventListener("click", (e) => {
    const name = (e.target as Element).closest<HTMLElement>(".bracket-name");
    if (name) {
      pick(pickOf(name));
      return;
    }
    const cell = (e.target as Element).closest<HTMLElement>(".bar");
    if (cell) seek(Number(cell.dataset.k));
  });
  el.bars.addEventListener("keydown", (e) => {
    if ((e.target as Element).closest("button")) return;
    const cell = (e.target as Element).closest<HTMLElement>(".bar");
    if (cell && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      seek(Number(cell.dataset.k));
    }
  });
  el.close.addEventListener("click", () => close());
  el.explain.addEventListener("click", () => {
    explainWanted = !explaining;
    store.set(EXPLAIN_KEY, explainWanted ? "1" : "0");
    setExplaining(explainWanted);
  });
  el.view.addEventListener("click", (e) => {
    const value = (e.target as Element).closest<HTMLElement>("[data-view]")?.dataset.view;
    if (!isView(value)) return;
    viewWanted = value;
    store.set(VIEW_KEY, viewWanted);
    setView(viewWanted);
  });
  el.detail.addEventListener("click", (e) => {
    const button = (e.target as Element).closest<HTMLElement>("[data-pick]");
    if (!button) return;
    const target = pickOf(button);
    pick(target);
    seek(found[target.progression]!.occurrences[target.place]!.steps[0]!);
  });
  el.detailClose.addEventListener("click", () => pick(null));
  el.notes.addEventListener("click", (e) => {
    const button = (e.target as Element).closest<HTMLElement>("[data-scale]");
    if (button) showScale(button.dataset.scale!);
  });
  el.feel.addEventListener("click", (e) => {
    const value = Number((e.target as Element).closest<HTMLElement>("[data-feel]")?.dataset.feel);
    if (value === 4 || value === 8 || value === 16) setFeel(value);
  });
  addEventListener("keydown", (e) => {
    if (el.root.hidden) return;
    if (e.key === "Escape") {
      if (el.detail.hidden) close();
      else pick(null);
    }
    if (e.key === " " && !(e.target as Element).closest?.(".bar, input, button")) {
      e.preventDefault();
      if (playing) pause();
      else void play();
    }
  });
  // Re-place the current line after the layout changes (rotation, resize).
  addEventListener("resize", () => {
    if (el.root.hidden) return;
    fit();
    rowTop = -1;
    const k = current;
    current = -1;
    if (k >= 0) show(Math.max(position(), steps[k]!.start));
  });

  function open(next: GtsDocument) {
    doc = next;
    el.bpm.value = String(Math.round(next.meta.tempo ?? 80));
    feel = next.meta.beat ?? 4;
    anchorBeat = 0;
    el.root.hidden = false;
    document.body.classList.add("in-player");
    build();
    setView(viewWanted);
    setFeel(feel);
    el.root.scrollTo({ top: 0 });
    show(0);
    el.play.focus();
  }

  function close() {
    pause();
    pick(null);
    el.root.hidden = true;
    document.body.classList.remove("in-player");
  }

  return { open, close, isOpen: () => !el.root.hidden };
}
