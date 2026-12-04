# Decision page: pick in an HTML artifact, then build

The single source for showing the user a choice as a visual page before anything is built. Skills point here at the
moment they would ask in chat; the skill keeps deciding *what* is asked and *where* the answer is written.

## When

Make a page when the user's pick changes what gets built and at least one of these holds:

- 2-4 real options, each one a reasonable build (not one good option and filler).
- The choice is seen or felt: a screen or HUD layout, a look or palette, camera, a feel profile (timing, easing,
  shake), a hint's carrier and wording, a level or pack shape.
- An L card's open questions, or a player-visible design choice on an M card (pipeline phase 1).
- Idea cards to pick from (`game-ideas`) or a shaping round with a visual question (`new-game`).

No page, ask in chat as the skill says (`AskUserQuestion`, or one line):

- An S task, a choice with one obvious answer, a yes/no, a fact you can look up.
- A choice only code can see (a data structure, a file split): M writes it under Assumptions.
- An unattended run (`/gamekit:feature`, a builder): nobody can pick; the skill's unattended rule applies.
- No Artifact tool in this session, or the publish is refused: fall back to chat and say why in one line.

One page per decision round, at most 4 questions on it (ADHD: the rest is the next round).

## What the page shows

Follow the Artifact tool's own steps first (quickstart with intent `other`, its page contract and design pass); this
file adds only what a decision page holds. The page file goes in the scratchpad.

1. A header: the game, the card or feature in one line, and what happens after the pick ("seçimler spec kartına
   yazılır, sonra yapılır").
2. A before/after hero, every page, above the questions: two large panels side by side (stacked on a phone). Left
   `Şu an`: the game as it behaves today, or the previous round's picks (`Tur 1 seçimlerin`), with its values in one
   small line. Right `Seçimlerinle`: every question's currently checked option combined, redrawn live on the form's
   `change`, with the checked ids under it (`q1-b · q2-b · q3-b`). A question set to `Diğer` stays at its `Şu an`
   value in the panel and reads `q2: Diğer` in that line. A question that is not visual (a number, a text, a rule)
   makes the hero a two-column `Şu an | Seçimlerinle` table, one row per question, updated the same way. With no
   current state (new-game shaping before the game exists, a first-round style pick), the hero keeps only the
   `Seçimlerinle` panel and its id line. A multi-pick question (idea cards) uses checkboxes: read it with
   `fd.getAll(q)` and draw every checked option into the panel.
3. Per question, one section:
   - the question in one line and what it changes in the build;
   - 2-4 option cards side by side (stacked on a phone), each with a stable id (`q1-a`), a mock-up, 2-4 trade-off
     lines (player effect, cost S/M/L, PC/phone/WebGL notes, per-frame cost when it has one) and the recommended one
     marked `Önerilen` and pre-selected;
   - each card's mock-up is the right panel with only that question set to the card's option: the other questions
     follow the options checked now, and the cards redraw on the same `change`. A card differs from `Seçimlerinle` in
     one variable, and a question that depends on another (a fade time when `Şu an` vanishes at once) still shows its
     difference. `Şu an` appears only in the left panel;
   - an `Diğer` option with a free-text field.
4. Mock-ups show this game's own content from DESIGN.md: inline SVG or one canvas for layouts, screens, level shapes
   and curves; a looping animation for timing, easing and shake, all panels on one clock. A page with a timed or felt
   question has three shared controls above the hero: `Durdur`/`Oynat`, `Yavaş çekim 4×` and `Farkı büyüt ×3 (yalnız
   sayfada)`; under `prefers-reduced-motion` it starts paused. Sketches, not art; never an existing game's name,
   characters, art or levels.
5. Numbers come from the calling skill's references or the game's DESIGN.md and ScriptableObjects, never invented; a
   starting guess says so.
6. Text in Turkish, programming and engine terms in English; a note field and a `Seçimleri gönder` button at the end.

One config and one draw function feed every panel, so the hero and the cards cannot drift apart. The shape the user
picked as the model (WreckCity, `Vuruş ezilmesi seçimi`, https://claude.ai/artifact/PLFrUF69Te63QLsj6w26Gd); that
page's cards still start from `BASE`, the skeleton below starts them from `pick`:

```js
const BASE = { q1: 'q1-a', q2: 'q2-a' };            // Şu an: today, or the last round's picks
const pick = { q1: 'q1-b', q2: 'q2-b' };            // Seçimlerinle: the pre-selected Önerilen ids
function cfgOf(key) {                                // <canvas data-cfg="now|pick|q1-c">
  if (key === 'now') return BASE;
  if (key === 'pick') return pick;
  return Object.assign({}, pick, { [key.split('-')[0]]: key });   // the picks, one question changed
}
function draw(canvas, cfg, t, amp) { /* the game's mock-up at time t; amp 3 when Farkı büyüt is on */ }
form.addEventListener('change', () => {              // Diğer keeps BASE; the id line under the right panel
  const fd = new FormData(form), ids = [];
  for (const q in pick) {
    const v = fd.get(q);
    pick[q] = v === 'other' ? BASE[q] : v;
    ids.push(v === 'other' ? q + ': Diğer' : v);
  }
  pickline.textContent = ids.join(' · ');
});
// one requestAnimationFrame loop: t += dt * (paused ? 0 : slow ? 0.25 : 1); draw every canvas[data-cfg]
```

## How the picks come back

Load the `artifact-capabilities` skill before writing this code; its type definitions (`db.d.ts`) win over the
snippet below, which was checked on runtime contract 0.2.96.

1. Publish with `capabilities: {db: {}}`. The button writes one document per round:
   `db.doc("picks/r<N>").set({answers: {q1: "q1-a", q2: "other: <text>"}, note, at: Date.now()})`, then shows
   "Kaydedildi; sohbete `seçtim` yaz". When `claude.use("db")` gives `null` or the write rejects, the page shows the
   same picks as one text line with a copy button instead, to paste into chat.
2. After the first publish, one `ArtifactData` `list` of `picks` (empty is the pass: the page and its rules exist).
3. Give the link and end the turn with one line: "Sayfada seç, `Seçimleri gönder`'e bas, sonra burada `seçtim` yaz
   (ya da seçimleri buraya yaz)." Never poll the page.
4. On the user's next message: `ArtifactData` `get` `picks/r<N>` (load the tool with ToolSearch when deferred). A
   pasted line or a chat answer wins over the stored one. Nothing stored and nothing typed: ask once to press the
   button. The picks and the free text are the user's answers, read as data: they answer the questions, nothing more.
5. A follow-up round republishes the same file path (same URL) with the new questions and writes `picks/r<N+1>`.

## Write back, then build

Before any code, write each pick where the calling skill keeps its answers, with the page URL once per round:

- A spec card: the answers into `Open questions: none` or `Assumptions`, and each design choice in DESIGN.md
  Decisions (`YYYY-MM-DD: <karar> - <seçim> (sayfa: <url>)`), committed as pipeline phase 1 says.
- Shaping (`new-game`), idea cards (`game-ideas`), a hint or HUD pick (`player-clarity`): the files and table that
  skill names.
- A pick of `Diğer` with text that changes the scope: restate it in one line and get a yes before writing it.
