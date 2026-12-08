/**
 * The instruction sent with the system crops of one page. Claude sees only
 * this text and the images, so it states what the images are, what to read
 * and the exact JSON to answer with (see reading.ts for how it is checked).
 */

import type { SystemCrop } from "./crops.ts";

export interface PromptOptions {
  /**
   * Ask for the title, key, capo and tempo written at the top of the score;
   * the first image is then the top of the page, before the systems.
   */
  header: boolean;
}

/**
 * What the reader should know about pen marks added to the score later.
 * Users scan their lesson scores, where a teacher circles, boxes and
 * comments in colored pen; read as notation, those marks became zeros,
 * parenthesized frets, harmonics, dim chords and section boxes.
 */
export const ANNOTATIONS = `The score may also carry marks added later in colored pen (red, blue,
green, orange and so on), often by a teacher: circles or boxes around
notes, frets or chord names, underlines, arrows, check marks, fingering
numbers and words. They are not part of the score (the magenta strip on
top is the only thing added for you). Read what is written under and
inside them as if the marks were not there:
- a circle around a fret, a note or a chord name is not a fret "0", a
  fret in parentheses, a harmonic, a diminished "o" or a "°";
- a box around something is not a rehearsal mark, and an underline or a
  line across the TAB is not a slide, a tie, a beam or a bar line;
- numbers and letters in colored pen (fingerings, counts such as
  "1 2 3 4", string numbers, comments) are not frets or chord names.
On a scan without color, tell such marks by their stroke: another pen,
thicker or fainter than the score's own writing. When a mark hides the
writing under it so it cannot be read, say so in the note rather than
guess.`;

export function pagePrompt(crops: readonly SystemCrop[], options: PromptOptions): string {
  const offset = options.header ? 2 : 1;
  const systems = [
    ...(options.header ? ["- Image 1: the top of the page, above the first system (no measures)"] : []),
    ...crops.map((c, i) => `- Image ${i + offset}: measures ${c.measures.map((m) => m.id).join(", ")} (left to right)`),
  ].join("\n");
  const header = options.header
    ? `
Also read the header written at the top of the page (image 1) and above the
first system into "header": title, artist, key (as written, e.g. "Am"), capo
(number), tempo (quarter notes per minute), timeSignature (e.g. "4/4") and
beat (8 or 16 when the score names its feel, e.g. "8 beat", "16ビート").
Leave out what is not written.`
    : "";
  return `You are digitizing a handwritten guitar score (a scan). The images
are crops of one page, one image per system (a line of music: an optional
5-line staff above a 6-line TAB staff, with chord names above it). A white
strip was added on top of each image: in it, magenta ticks mark where each
measure starts and ends, and a magenta tag with the measure id sits above
the measure's left end. The strip is not part of the score. Each image
also shows a faded margin above and below the system (the edges of the
neighboring systems), only as context: use it to read writing that
crosses the boundary, but do not take chords or signs of the neighboring
systems into these measures.

${systems}

For every listed measure, read what is written in or above it:
- chords: the chord names as written (capo shapes), e.g. "Am", "G/B",
  "F#m7-5", "Esus4", "N.C.". beat = the 1-based beat where the chord
  starts, estimated from its horizontal position (4/4: left edge = 1,
  middle = 3); use 2.5 etc. for off-beats. Empty list if there is none.
  A chord written once applies until the next one: do not repeat it in
  following measures unless it is written there again. A sharp or flat
  may be written small above the root ("G" with "#" above = "G#"). Write
  a triangle (△7) as "M7" (e.g. "EM7") and a small circle (o7, °7) as
  "dim7"; handwritten △ and o look alike, so say so in the note when
  unsure.
- section: a rehearsal mark starting at this measure (a boxed letter like
  "A", "B", or a word like "Intro", "Verse", "サビ"), else leave it out.
- barStart: "repeat-start" for a repeat sign (thick line + two dots) at the
  start. barEnd: "repeat-end" for a repeat sign at the end, "double" for a
  thin double bar line, "final" for a thin + thick final bar line; leave
  it out for an ordinary bar line. repeatTimes: total plays when written
  at a repeat-end (e.g. "x3", "3回" = 3). A measure enclosed in large
  parentheses "( ... )" with a count such as "2x" above it is repeated on
  its own: give it barStart "repeat-start", barEnd "repeat-end" and that
  repeatTimes (the parentheses replace its bar lines).
- volta: ending numbers of a 1st/2nd ending bracket over the measure, e.g. [1].
- navigation: any of "segno", "coda" (the coda sign starting a coda),
  "to-coda", "ds", "ds-al-coda", "dc", "dc-al-coda", "fine".
- simile: 1 for a one-measure repeat sign (%, or a slash with dots
  across the TAB), 2 for a two-measure one. Still list the chord names
  written above it (the same pattern on a new chord), if any.
- timeSignature: only if a time signature is written at this measure.
- confidence: 0 to 1, how sure you are of this measure as a whole.
- note: a short note on anything unclear (in the language of the score),
  else leave it out.
${ANNOTATIONS} A sign asked for above that is written in colored pen (such as
"x3" at a repeat) still counts. Do not guess content that is not written.${header}

Layout detection can take something else for systems, such as a table of
chord diagrams drawn sideways (their strings look like TAB lines, their
frets like bar lines), a page of lyrics or a cover. If these images show
no guitar score at all, reply with only {"score": false} and nothing else.

Otherwise reply with only JSON, no prose, in this shape (one entry per
listed id, in order; leave out fields that do not apply):
{${options.header ? `"header": {"title": "...", "key": "Am", "capo": 2, "tempo": 72, "timeSignature": "4/4"}, ` : ""}"measures": [
  {"id": "m1", "chords": [{"symbol": "Am", "beat": 1}, {"symbol": "E7", "beat": 3}], "section": "A", "barStart": "repeat-start", "confidence": 0.9},
  {"id": "m2", "chords": [], "simile": 1, "confidence": 0.8, "note": "..."}
]}`;
}
