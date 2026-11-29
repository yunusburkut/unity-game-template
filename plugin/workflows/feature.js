export const meta = {
  name: 'feature',
  description: 'PLAN.md Now\'daki kartı gözetimsiz yapar: bağlam, plan, birim birim derleme kontrolü ve commit, doğrulama, 9/10 olana kadar puanlı review (en çok 3 tur), teslim',
  whenToUse: 'The user asked for the workflow on a game feature sized M or L, the Unity Editor is open, and either PLAN.md Now holds its spec card with the open questions answered or the request is typed after the command (args)',
  phases: [
    { title: 'Bağlam', detail: 'kart kontrolü, iki ajan kodu okur' },
    { title: 'Plan', detail: 'birimler karta yazılır' },
    { title: 'Yap', detail: 'birim birim: kod, derleme kontrolü, commit' },
    { title: 'Doğrula', detail: 'kabul maddeleri kanıtla işaretlenir' },
    { title: 'Review', detail: 'yeni reviewer\'lar 10 üzerinden puanlar; 9 olana kadar düzelt ve tekrar' },
    { title: 'Teslim', detail: 'PLAN.md teslim commit\'i, ya da kart açık bulgularıyla kalır' },
  ],
}

// Ceiling: a workflow cannot ask the user anything, so it refuses a card with open questions and stops at the first
// FAIL or UNKNOWN gate instead of guessing. Builders run one at a time: Unity code has one writer (no worktrees), and
// the main session writes nothing until this run reports.
const SPEC = 'PLAN.md'
const ISSUES = 'docs/issues.md' // Pending Play Mode checks and Known issues (the game's CLAUDE.md)
const MAX_ROUNDS = 3
// the request typed after /gamekit:feature, if any; with no card in Now it becomes one (pipeline phase 1)
const ask = (args == null ? '' : typeof args === 'string' ? args : JSON.stringify(args)).trim()
// an agent awaited directly that stalls on every retry would end the run with a bare error: make it null, so each
// step's own stop message (with the word to type) reaches the user
const call = (prompt, opts) => agent(prompt, opts).catch(e => { log(opts.label + ': ' + String(e && e.message || e)); return null })

const CHECK = {
  type: 'object',
  properties: {
    card: { enum: ['none', 'same', 'other'], description: 'none: "## Now" holds no spec card and no prototype line (only its TODO line or nothing); same: a card, and the typed request (if any) asks for its goal; other: a card for something else, or a `prototype <Name>: <question>` line (a running gamekit:prototype spike, never built over)' },
    ready: { type: 'boolean' },
    reason: { type: 'string' },
    base: { type: 'string', description: 'the card\'s "Base:" line after "Base:", as written when it holds a sha; else recovered as the prompt says, "<sha>" or "<sha> (önce: <x>)", or "yok"' },
    goal: { type: 'string' },
    accept: { type: 'array', items: { type: 'string' } },
    done: { type: 'array', items: { type: 'string' }, description: 'Plan lines already ticked [x]' },
    disputes: { type: 'array', items: { type: 'string' }, description: 'docs/issues.md "## Known issues" lines "review <the card\'s Base>: disputed ...", verbatim' },
  },
  required: ['card', 'ready', 'reason', 'base', 'goal', 'accept', 'done'],
}
const CARD = {
  type: 'object',
  properties: {
    goal: { type: 'string' },
    open: { type: 'array', items: { type: 'string' }, description: 'open questions that change the build, else empty' },
  },
  required: ['goal', 'open'],
}
const PLAN = {
  type: 'object',
  properties: {
    units: {
      type: 'array',
      description: 'only the units still to build',
      items: {
        type: 'object',
        properties: {
          line: { type: 'integer', minimum: 1, description: 'the number of its line in the card\'s "Plan:" list, as written there (ticked lines keep theirs)' },
          title: { type: 'string' },
          files: { type: 'string' },
          platforms: { type: 'array', items: { enum: ['android', 'ios', 'webgl'] }, description: 'players whose code the unit touches: #if UNITY_ANDROID / UNITY_IOS / UNITY_WEBGL, or #if !UNITY_EDITOR code they compile' },
        },
        required: ['line', 'title', 'files', 'platforms'],
      },
    },
    reviewers: {
      type: 'array',
      // a bare name is a project agent in the game's .claude/agents (pipeline 6.1), such as the coop-multiplayer
      // pack's net-auditor; one the plan names wrongly never answers and the card stays open with "review missing"
      items: {
        type: 'string',
        pattern: '^(gamekit:(unity-reviewer|clarity-reviewer|design-critic)|[a-z0-9][a-z0-9-]*)$',
        description: 'a gamekit reviewer, or the name of a project agent whose .claude/agents/<name>.md exists',
      },
    },
    rulings: { type: 'array', items: { type: 'string' } },
    coopGate: { type: 'boolean', description: 'true when .claude/skills/coop-chaos-design exists and the card builds or changes a co-op mechanic' },
  },
  required: ['units', 'reviewers', 'rulings', 'coopGate'],
}
const BUILD = {
  type: 'object',
  properties: {
    status: { enum: ['PASS', 'FAIL', 'UNKNOWN'], description: 'the verdict of `gk-bridge refresh`, or FAIL when a platform compile failed; a platform compile UNKNOWN (module not installed) leaves it PASS' },
    gate: { type: 'string', description: 'the gk-bridge verdict line, plus "compile <p> unverified" for each platform compile that was UNKNOWN' },
    commit: { type: 'string', description: 'short sha and subject, or empty' },
    note: { type: 'string', description: 'a step the user must do (Inspector, scene, a build check), else empty' },
    playerText: { type: 'boolean', description: 'true when this commit adds or changes player-facing text (UI strings, hints, labels)' },
    extras: { type: 'array', items: { type: 'string' }, description: 'work outside the unit the change needs, one line each, else empty' },
    disputes: { type: 'array', items: { type: 'string' }, description: 'review findings judged wrong, each "<the finding\'s where, as given> - <file:line evidence>"' },
  },
  required: ['status', 'gate', 'commit', 'note', 'playerText', 'extras', 'disputes'],
}
const VERIFY = {
  type: 'object',
  properties: {
    accept: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          item: { type: 'string' },
          state: { enum: ['ticked', 'playmode', 'failed', 'not run'], description: 'playmode: needs the user\'s hands, moved to Pending; failed: its check ran and failed; not run: its check could not run' },
          evidence: { type: 'string', description: 'the evidence, or how it failed, or why it did not run' },
        },
        required: ['item', 'state', 'evidence'],
      },
    },
    unverified: { type: 'array', items: { type: 'string' } },
    playerText: { type: 'boolean', description: 'true when the range adds or changes player-facing text (UI strings, hints, labels)' },
  },
  required: ['accept', 'unverified', 'playerText'],
}
const SCORE = {
  type: 'object',
  properties: {
    score: { type: 'number', minimum: 0, maximum: 10 },
    findings: {
      type: 'array',
      description: 'every deduction, including missing (yüksek) or unevidenced (orta) Accept items',
      items: {
        type: 'object',
        properties: {
          severity: { enum: ['yüksek', 'orta', 'düşük', 'karar'], description: 'karar = Karar/Ölç: the user\'s call or a playtest, 0 points' },
          where: { type: 'string', description: 'file:line or a quoted line' },
          what: { type: 'string' },
          breaks: { type: 'string' },
          fix: { type: 'string', description: 'for karar: the options and the cost of each, or the playtest to run' },
        },
        required: ['severity', 'where', 'what', 'breaks', 'fix'],
      },
    },
    inspector: { type: 'string', description: 'Inspector/scene steps the diff needs, or "yok"' },
    older: { type: 'string', description: 'the unscored "Önceden:" line (problems older than the range), or "yok"' },
  },
  required: ['score', 'findings', 'inspector', 'older'],
}
const GATE = {
  type: 'object',
  properties: {
    blocking: { type: 'array', items: { type: 'string' }, description: 'failed rows whose "Fail means" starts "Do not build" or "Fix before building": "<#> <test> - <why it fails> - seçenekler: <fix it> ya da zayıflığı adıyla gönder"' },
    other: { type: 'array', items: { type: 'string' }, description: 'any other failed row, "<#> <test> - <why>"' },
  },
  required: ['blocking', 'other'],
}
const HANDOFF = {
  type: 'object',
  properties: {
    commit: { type: 'string', description: 'short sha of the LAST commit you made, or "yok"' },
    subject: { type: 'string', description: 'that commit\'s subject line, or "yok"' },
    playmode: { type: 'array', items: { type: 'string' } },
    assumptions: { type: 'array', items: { type: 'string' }, description: 'the card\'s Assumptions, else empty' },
    outOfScope: { type: 'array', items: { type: 'string' }, description: 'each addition of the card\'s commits outside its Scope or inside its Not ("<file> - <what> - kept"), else empty' },
  },
  required: ['commit', 'subject', 'playmode', 'assumptions', 'outOfScope'],
}

const short = t => t.replace('gamekit:', '')
const fmt = (f, who) => '[' + f.severity + '] ' + f.where + ' - ' + f.what + (who ? ' (' + short(who) + ')' : '')
const given = t => t && !/^\s*yok\s*\.?\s*$/i.test(t)
const uniq = xs => Array.from(new Set(xs))
const list = (title, xs) => xs.length ? title + ':\n- ' + xs.join('\n- ') + '\n' : ''
// the same shapes in PLAN.md as a main-session round writes (pipeline 6.4)
const decided = s => s.findings.filter(f => f.severity === 'karar').map(f => fmt(f, s.reviewer) + ' - ' + f.fix)
const olderLine = s => 'önceden ' + s.older + ' (' + short(s.reviewer) + ')'
// the score is the rubric's arithmetic on the listed findings; a reviewer's own number is logged, never used. The
// weights (yüksek -3, orta -1, floor 0) come from the Score table in skills/pipeline/references/review-rubric.md: change them there first
// and mirror them here
const points = s => Math.max(0, 10 - 3 * s.findings.filter(f => f.severity === 'yüksek').length -
  s.findings.filter(f => f.severity === 'orta').length)
// a stopped gate, in the user's words: FAIL is Claude's to fix, UNKNOWN needs the Editor fixed first (REHBER: Sinyaller)
const gateStop = b => b.status + ': ' + b.gate + (b.status === 'FAIL'
  ? '. `devam` yaz, Claude düzeltir' : '. Satırdaki nedeni gider (Unity\'yi aç, Play\'den çık), sonra `devam`')

const checkCard = () => call(
  'Read ' + SPEC + ' (the spec card under "## Now", format in the gamekit:pipeline skill) and run, in Bash, ' +
  '`git rev-parse HEAD`, `git status --short` and `gk-bridge refresh`.' +
  (ask ? ' The user typed this request with the command: "' + ask + '".' : '') +
  ' ready=false when: card is not "same", its "Open questions" line lists anything unanswered, an Accept line has no ' +
  'evidence named, a `*.cs`, `*.asmdef` or `*.asmref` has uncommitted changes (other dirty files are fine: builders ' +
  'leave them unstaged), gk-bridge exits 1 (the build is already broken; unless every error is in a file of the ' +
  'card\'s own unticked Plan line committed as "compile unverified", which its builder gates again), or gk-bridge ' +
  'exits 2 (Editor closed, Play Mode, busy; "command not found" is no reason, the builders have a fallback). Say which ' +
  'in reason, in Turkish, with what the user should do (card none: "`/gamekit:feature <istek>` yaz"; card other: ' +
  '"Now\'da başka kart var: `devam` ile bitir ya da `kartı Next\'e taşı` yaz"; a prototype line: "Now\'da bir prototip ' +
  'var: `devam` ile oyna ve karar ver (PROCEED / PIVOT / KILL)"; dirty code: "commit edilmemiş kod var: ' +
  '`commit et` ya da geri al"; exit 1: "derleme zaten kırık (<first error>): bu satırı yapıştır, Claude düzeltir"; exit 2: ' +
  'its line). base = the card\'s "Base:" line as written when it holds a sha; else recover it by the gamekit:pipeline ' +
  'skill, "Longer than one session" (skills/pipeline/SKILL.md, the single source), without writing it: a line with no ' +
  'sha (say "TBD") -> the parent of the oldest commit whose body carries "Card: TBD", returned "<sha> (önce: TBD)"; ' +
  'no line -> the parent of the oldest commit that added the card\'s goal line (`git log --reverse --format=%h ' +
  '-S\'<goal>\' -- PLAN.md`), whether or not a Plan line is ticked (a "compile unverified" unit is committed but ' +
  'unticked), returned "<sha> (önce: <x>)" when the card\'s commits carry "Card: <x>"; nothing found and no Plan line ' +
  'ticked -> `git rev-parse --short=7 HEAD`; nothing found with a Plan line ticked -> "yok". ' +
  'done = the Plan lines already ticked. ' +
  'disputes = the card\'s "review <Base>: disputed" lines under "## Known issues" in ' + ISSUES + '. Do not edit anything.',
  { label: 'kart kontrol', phase: 'Bağlam', schema: CHECK })

phase('Bağlam')
let check = await checkCard()
if (check && check.card === 'none' && ask) {
  const card = await call(
    'Write the spec card for this request under "## Now" in ' + SPEC + ', following the gamekit:pipeline skill, phase ' +
    '1 (load it with the Skill tool): "' + ask + '". Read the code it touches first. Nobody can answer questions during ' +
    'this run: settle anything with two reasonable readings under "Assumptions:" (the reversible reading), and list ' +
    'under "Open questions:" only what changes the build and has no reversible default. Its "Base:" line is ' +
    '`git rev-parse --short=7 HEAD`, run now. Commit ' + SPEC + ' alone with ' +
    '`git commit -F -`, subject "design: spec <goal>", and the line "Verified: spec card only".',
    { label: 'kart yaz', phase: 'Bağlam', schema: CARD })
  if (!card) return { stopped: 'Bağlam', reason: 'Kartı yazan ajan cevap vermedi: PLAN.md Now\'a bak, sonra yine `/gamekit:feature`' }
  if (card.open.length) {
    return { stopped: 'Bağlam', reason: 'Kart yazıldı, açık soruları var: cevapla; Claude cevapları karta yazıp commit eder, sonra /gamekit:feature', questions: card.open }
  }
  check = await checkCard()
}
if (!check || !check.ready) {
  return { stopped: 'Bağlam', reason: check ? check.reason : 'Kart kontrolü cevap vermedi: yine `/gamekit:feature`' }
}
log('Kart: ' + check.goal + ' (' + check.accept.length + ' kabul maddesi, ' + check.done.length + ' birim hazır)')
// the card's key (pipeline phase 1): its commits carry "Card: <KEY>", so other work inside KEY..HEAD (an S task
// between sessions, another card while this one was parked) is neither reviewed nor pruned as this card's
// an agent's string: the sha may come in backticks or after "Base:", and a wrong key loses every later commit
const keyMatch = /\b[0-9a-f]{7,40}\b/i.exec(String(check.base).replace(/`/g, ''))
if (!keyMatch) {
  return { stopped: 'Bağlam', reason: 'Kartın Base satırı okunamadı ("' + check.base + '"): `devam` yaz, Claude düzeltir' }
}
const KEY = keyMatch[0].slice(0, 7).toLowerCase()
// a Base repaired by `devam` (pipeline, Longer than one session): commits made before the repair carry "Card: <x>"
const before = /\(önce: ([^)]*)\)/.exec(String(check.base))
const ALIAS = before ? before[1].trim() : ''
const BASE = KEY + (ALIAS ? ' (önce: ' + ALIAS + ')' : '')
const RANGE = "the card's commits (`git log --format=%h --grep='^Card: " + KEY + "'" +
  (ALIAS ? " --grep='^Card: " + ALIAS + "'" : '') + ' ' + KEY + '..HEAD`; other ' +
  'commits in that span are other work: leave them out)'
const CARDLINE = ' Its commit body carries the line "Card: ' + KEY + '".'

const scouts = await parallel([
  'Which files implement or must respect this goal, and which Core/Game types, helpers or config assets already do part of it?',
  'Which scenes, prefabs and assets use the scripts this goal will change (by GUID), which serialized fields it may rename, and which platform #if, static or per-frame risks sit in that code?',
].map((q, i) => () => agent(
  'Goal: ' + check.goal + '\nSpec card: ' + SPEC + ' "## Now".\nQuestion: ' + q,
  { agentType: 'gamekit:scout', label: 'scout ' + (i + 1), phase: 'Bağlam' })))
const context = scouts.filter(Boolean).join('\n\n---\n\n')
if (!context) log('Scout raporu yok: plan kodu kendisi okur')

phase('Plan')
const plan = await call(
  'You plan a Unity game change. Follow the gamekit:pipeline skill, phase 3 (load it with the Skill tool).\n' +
  'Spec card: ' + SPEC + ' "## Now". Scout reports:\n' + context + '\n\n' +
  (check.done.length ? 'Already built (keep these lines ticked, do not plan them again):\n- ' + check.done.join('\n- ') + '\n' : '') +
  'Order the remaining units so each compiles alone and is one commit of about 1-3 files; climb the lean ladder ' +
  'first. Write them as the card\'s "Plan:" lines (`1. [ ] <unit> - <files> - gate: gk-bridge refresh`), its line ' +
  '"Base: ' + BASE + '" and any design choice under "Assumptions:" in ' + SPEC + '; edit nothing ' +
  'else. A design choice with two viable options: take the reversible one. Return each ruling in Turkish as "Seçim: ' +
  '<ne> - <neden> - <yanlışsa maliyeti>". Reviewers: always gamekit:unity-reviewer (it covers per-frame cost); add clarity-reviewer ' +
  'for player-facing text, design-critic for a level or mechanic, and each project agent in the game\'s ' +
  '.claude/agents whose description matches the change, by its bare name (read those files now; in a co-op game ' +
  'net-auditor for a change to Game/Net, a NetworkBehaviour, spawning or a moving device; a generator such as ' +
  'idea-forge reviews nothing). coopGate: pipeline 6.1, a co-op mechanic card in a game with ' +
  '.claude/skills/coop-chaos-design. WebGL-only code ' +
  'gets platform webgl (`gk-bridge compile webgl`, GameKit 0.1.3+). PC-player-only code (`#if !UNITY_EDITOR` that ' +
  'phones and WebGL do not compile, such as Steam) has no compile gate: say so in a ruling.',
  { label: 'plan', phase: 'Plan', schema: PLAN })
if (!plan || (!plan.units.length && !check.done.length)) {
  return { stopped: 'Plan', reason: 'Plan çıkmadı: `devam` yaz, Claude planı burada yapar', context }
}
plan.rulings.forEach(r => log(r))
const reviewers = Array.from(new Set(['gamekit:unity-reviewer'].concat(plan.reviewers)))

phase('Yap')
const built = []
for (let i = 0; i < plan.units.length; i++) {
  const u = plan.units[i]
  const r = await call(
    'Build unit ' + (i + 1) + '/' + plan.units.length + ' of this run, the card\'s Plan line ' + u.line + ', in ' + SPEC +
    ': "' + u.title + '" (files: ' + u.files + '). Tick that line, number ' + u.line + ', and no other.' +
    (u.platforms.length ? ' It touches platform #if code: also run ' + u.platforms.map(p => '`gk-bridge compile ' + p + '`').join(', then ') + ', one at a time. Your status is the refresh gate\'s (FAIL if a platform compile fails); a platform UNKNOWN (module not installed, or an older GameKit for webgl) is not a stop: write "compile <p> unverified" in gate and Not, and go on (pipeline 4.3).' : '') +
    (built.length ? ' Already built: ' + built.map(b => b.commit).join('; ') + '.' : '') + CARDLINE,
    { agentType: 'gamekit:builder', label: 'birim ' + (i + 1), phase: 'Yap', schema: BUILD })
  if (!r) return { stopped: 'Yap', reason: 'Birim ' + (i + 1) + ' cevap vermedi: `devam` yaz', built }
  built.push(r)
  log('Birim ' + (i + 1) + ': ' + r.status + ' ' + r.commit)
  if (r.status !== 'PASS') {
    return { stopped: 'Yap', reason: 'Birim ' + (i + 1) + ' kapısı ' + gateStop(r), note: r.note, built }
  }
}

phase('Doğrula')
const verify = await call(
  'Verify ' + RANGE + ' against the spec card in ' + SPEC + '. Follow the ' +
  'gamekit:implementation-verification skill (load it with the Skill tool): run each Accept line\'s evidence check ' +
  'and tick it in ' + SPEC + ' with its evidence, move Play Mode items to "## Pending Play Mode checks" in ' + ISSUES + ', and do not ' +
  'commit. Do not edit code.',
  { label: 'doğrula', phase: 'Doğrula', schema: VERIFY })
// Accept items whose check failed or could not run: the reviewers score them, Teslim keeps the ones still unticked
const gaps = verify
  ? verify.accept.filter(a => a.state === 'failed' || a.state === 'not run').map(a => a.item + ' - ' + a.state + ': ' + a.evidence)
  : ['verification agent did not answer: no Accept item was checked']
gaps.forEach(g => log('Doğrulanmadı: ' + g))
// the plan picked reviewers before anything was built: text a unit or a fix round adds still gets its reviewer
const needClarity = () => { if (reviewers.indexOf('gamekit:clarity-reviewer') < 0) reviewers.push('gamekit:clarity-reviewer') }
if (built.some(b => b.playerText) || (verify && verify.playerText)) needClarity()

phase('Review')
// pipeline 6.1: a co-op mechanic passes coop-chaos-design's gate table before round 1 (design-critic leaves the ship
// verdict to it); a blocking row is the user's [karar] and holds the handoff, any other failed row is named in it
const gate = plan.coopGate ? await call(
  'Run the coop-chaos-design skill\'s gate table (load it with the Skill tool) on the co-op mechanic built in ' + RANGE +
  ', against the spec card in ' + SPEC + ' "## Now". Judge every row from the code and the card; edit nothing.',
  { label: 'co-op kapısı', phase: 'Review', schema: GATE }) : null
if (plan.coopGate && !gate) return { stopped: 'Review', reason: 'Co-op kapısı cevap vermedi: `devam` yaz', built }
const gateBlocks = gate ? gate.blocking.filter(given).map(r => '[karar] co-op kapısı ' + r) : []
const gateNotes = gate ? gate.other.filter(given).map(r => 'co-op kapısı ' + r) : []
gateBlocks.concat(gateNotes).forEach(r => log(r))
const rounds = []
// a rerun on a card left "review open" keeps what its earlier rounds disputed (pipeline 6.2)
// a dispute's key is the finding's where: "review <key>: disputed <where> - <evidence>" (a rerun) or
// "<where> - <evidence>" (a fix round); one line per where, the latest evidence kept
// the key may be a repaired Base with its own colon ("abc1234 (önce: x)"): strip up to the first ": disputed "
const disputedPrefix = /^review .*?: disputed /
const disputeKey = d => String(d).replace(disputedPrefix, '').split(' - ')[0].trim().toLowerCase()
const dedupeDisputes = ds => Array.from(new Map(ds.filter(given).map(d => [disputeKey(d), d])).values())
// a reviewer may word the where a little differently: the same file:line matches, else the same text; a bare file
// never matches, so a dispute about one line does not swallow another finding in that file
const fileLine = t => { const m = /[\w./\\-]+\.\w+:\d+/.exec(t); return m ? m[0].replace(/\\/g, '/') : '' }
const sameWhere = (w, k) => { const a = fileLine(w), b = fileLine(k); return a || b ? a === b : w === k }
const disputedBy = f => {
  const w = String(f.where).trim().toLowerCase()
  const d = w && disputes.find(x => { const k = disputeKey(x); return k && sameWhere(w, k) })
  return d ? String(d).replace(disputedPrefix, '') : ''
}
let disputes = dedupeDisputes(check.disputes || [])
let stalled = []
let last = []
// every review of every round: a decision or an older problem only round 1 named still reaches Teslim
const everyRound = []
// Lean re-review (pipeline 6.5): from round 2 a reviewer starts from the round's fix commits and its own previous
// findings instead of re-reading the whole range, and a reviewer already at 9+ whose area no fix touched keeps its
// result. The round-specific text goes last, so every reviewer's prompt keeps the same cacheable prefix.
const fixCommits = []
let prev = []
const rescore = (type, round) => {
  const mine = round > 1 && prev.find(s => s.reviewer === type)
  if (!mine) return ''
  return '\nRound ' + round + ': you scored this range ' + mine.score + ' last round; the fix commits since are ' +
    fixCommits.join(', ') + '. Read those diffs (`git show`) and the code your previous findings point at first; ' +
    'read the rest of the range only where a fix reaches into it. List every finding still true (the fixed ones drop ' +
    'out) plus any a fix introduced, and the Inspector steps the range still needs.' +
    (mine.findings.length ? '\nYour previous findings:\n- ' + mine.findings.map(f => fmt(f)).join('\n- ') : '')
}
// unity-reviewer always re-reads (every fix commit is code); clarity-reviewer again when a fix changed player text
const keeps = (s, fix) => s.score >= 9 && s.reviewer !== 'gamekit:unity-reviewer' &&
  !(s.reviewer === 'gamekit:clarity-reviewer' && fix && fix.playerText)
let lastFix = null
const review =(types, round, retry) => parallel(types.map(type => () => agent(
    'Score this change with the review rubric. Range: ' + RANGE + '. Spec card: ' + SPEC + ' "## Now". ' +
    'List every deduction as a finding, including missing or unevidenced Accept items.' +
    (type.startsWith('gamekit:') ? '' : ' The rubric is the gamekit plugin\'s skills/pipeline/references/review-rubric.md: ' +
      'map each finding to its severities and list them in its format.') +
    (gaps.length ? '\nVerification left these Accept items open; one still unticked in the card scores as the rubric ' +
      'says:\n- ' + gaps.join('\n- ') : '') +
    (disputes.length ? '\nDisputed findings from earlier rounds (re-judge each):\n- ' + disputes.join('\n- ') : '') +
    rescore(type, round),
    { agentType: type, label: short(type) + ' r' + round + (retry ? ' tekrar' : ''), phase: 'Review', schema: SCORE })
    .then(s => s && Object.assign({ reviewer: type }, s, { score: points(s) }, s.score !== points(s) ? { claimed: s.score } : {}))))
for (let round = 1; round <= MAX_ROUNDS; round++) {
  const kept = prev.filter(s => keeps(s, lastFix) && reviewers.indexOf(s.reviewer) >= 0)
  if (kept.length) log('Tur ' + round + ': ' + kept.map(s => short(s.reviewer) + ' ' + s.score).join(', ') + ' korunuyor (düzeltme alanına girmedi)')
  const fresh = (await review(reviewers.filter(t => !kept.some(s => s.reviewer === t)), round)).filter(Boolean)
  last = kept.concat(fresh)
  // a reviewer that did not answer is asked once more inside the round (a fresh call, that one only): re-running
  // every reviewer, or spending a round on it, costs contexts and rounds without a fix being tried
  const missed = reviewers.filter(t => !last.some(s => s.reviewer === t))
  if (missed.length) {
    log('Tur ' + round + ': cevap vermeyen reviewer yeniden soruluyor: ' + missed.join(', '))
    const again = (await review(missed, round, true)).filter(Boolean)
    fresh.push(...again)
    last = last.concat(again)
  }
  everyRound.push(...fresh)
  prev = last
  last.filter(s => 'claimed' in s).forEach(s => log(short(s.reviewer) + ': ' + s.claimed + ' dedi, bulguları ' + s.score + ' ediyor'))
  const silent = reviewers.filter(t => !last.some(s => s.reviewer === t))
  if (silent.length) log('Tur ' + round + ': cevap vermeyen reviewer: ' + silent.join(', '))
  rounds.push(last.map(s => ({ reviewer: s.reviewer, score: s.score })))
  const line = 'r' + round + ' ' + last.map(s => short(s.reviewer) + ' ' + s.score).join(', ')
  log('Tur ' + line)
  if (!silent.length && last.every(s => s.score >= 9)) break
  if (round === MAX_ROUNDS) break
  const findings = last.flatMap(s => s.findings.filter(f => f.severity === 'yüksek' || f.severity === 'orta')
    .map(f => fmt(f, s.reviewer) + ' - ' + f.breaks + ' - düzeltme: ' + f.fix))
  // a score below 9 always has findings (the arithmetic); with none, only a reviewer silent twice is left: a new
  // round would only ask it a third time, so the card stays open with "review missing" and a rerun asks it again
  if (!findings.length) break
  // tie-break: when every finding still costing points is one the builder already disputed with evidence, another
  // round only repeats the disagreement; it becomes the user's [karar] (accept the finding, or keep the code)
  const costing = last.flatMap(s => s.findings.filter(f => f.severity === 'yüksek' || f.severity === 'orta')
    .map(f => ({ f, s })))
  if (disputes.length && costing.every(({ f }) => disputedBy(f))) {
    stalled = costing.map(({ f, s }) => '[karar] ' + f.where + ' - ' + f.what + ' (' + short(s.reviewer) + ', disputed: ' +
      disputedBy(f) + ') - seçenekler: bulguyu kabul et (Claude düzeltir) ya da kodu koru (bulgu kapanır)')
    log('Tur ' + round + ': kalan bulguların hepsi itirazlı; karar kullanıcıya kaldı')
    break
  }
  const fix = await call(
    'Unit: review fixes, round ' + round + ', for the spec card in ' + SPEC + '. This is gamekit:pipeline phase 6.4 ' +
    '(load it with the Skill tool; where it and this brief differ, the brief is the workflow\'s own state and wins). ' +
    'Before fixing, write the round into ' + ISSUES + ' and ' +
    SPEC + ', so a later session can go on from it: set the card\'s "Review:" line to "' + line + '", and write the rest ' +
    'of the round as gamekit:pipeline 6.4 says (skills/pipeline/SKILL.md; the card key is ' + KEY + ', each ' +
    'finding below is already in its line form). Then judge each finding against the code. Fix the real ones in one ' +
    'commit (gate first) with ' + SPEC + ' and ' + ISSUES + ', and drop their lines; an Accept item you fix gets its evidence check run ' +
    'again and is ticked with it, and so does every ticked Accept item whose evidence file a fix commit touched (`git ' +
    'show --stat` over the round\'s fix commits: its file:line may have moved). For a finding that is wrong, change no code: add a ' +
    'dispute "<the finding\'s where, as given> - <file:line evidence>", and its line becomes "review ' + KEY +
    ': disputed <that where> - <evidence>" (one per where: a newer dispute of the same where replaces the line).' +
    ' Write the lists after the findings too, each line once (one already there is not added again).' +
    CARDLINE + ' Findings:\n- ' + findings.join('\n- ') + '\n' +
    list('Decisions for "## Next", with their options', uniq(last.flatMap(decided))) +
    list('Known issues lines "review ' + KEY + ': <line>"', uniq(last.filter(s => given(s.older)).map(olderLine))),
    { agentType: 'gamekit:builder', label: 'düzelt r' + round, phase: 'Review', schema: BUILD })
  if (!fix || fix.status !== 'PASS') {
    return { stopped: 'Review', reason: 'Düzeltme turu ' + round + ' ' + (fix ? 'kapısı ' + gateStop(fix) : 'cevap vermedi: `devam` yaz'), rounds, last }
  }
  built.push(fix)
  if (given(fix.commit)) fixCommits.push(fix.commit)
  lastFix = fix
  if (fix.playerText) needClarity()
  disputes = dedupeDisputes(disputes.concat(fix.disputes))
}
const silent = reviewers.filter(t => !last.some(s => s.reviewer === t))
// a blocking co-op gate row holds the handoff until the user answers it (pipeline 6.1), even at 9/10
const reviewed = !silent.length && last.every(s => s.score >= 9)
const passed = reviewed && !gateBlocks.length
// a stalled dispute is the user's decision (Next), not an open finding as well
const open = last.flatMap(s => s.findings.filter(f => (f.severity === 'yüksek' || f.severity === 'orta') &&
  !(stalled.length && disputedBy(f)))
  .map(f => fmt(f, s.reviewer) + ' - ' + f.breaks + ' - düzeltme: ' + f.fix))
  .concat(silent.map(t => 'review missing: ' + short(t) + ' did not answer'))
// a decision keeps its options (or the playtest to run), so the user can choose from PLAN.md Next alone; one per
// file:line and question across rounds, the latest options kept (the handoff merges reworded repeats)
const decisions = Array.from(new Map(everyRound.flatMap(s => s.findings.filter(f => f.severity === 'karar')
  .map(f => [f.where + ' | ' + f.what, fmt(f, s.reviewer) + ' - ' + f.fix]))).values()).concat(stalled, gateBlocks)
// Inspector steps from the last round only, so the fix rounds do not write them: each re-run reviewer names the steps
// the range still needs and a kept reviewer's carry over
// (a step still needed is named again), and a fix may have made an earlier step obsolete (wired in code)
const steps = uniq(last.map(s => s.inspector).filter(given).concat(built.map(b => b.note).filter(given)))
const extras = uniq(built.flatMap(b => b.extras || []).filter(given))
// problems older than the range are not scored, but they are not dropped either
const older = uniq(everyRound.filter(s => given(s.older)).map(olderLine))
const scores = rounds.map((r, i) => 'r' + (i + 1) + ' ' + r.map(s => short(s.reviewer) + ' ' + s.score).join(', '))

phase('Teslim')
// only lines the pipeline wrote are pruned: a Known issue the user reported (a failed Play Mode check) has no prefix
const unticked = 'Every line you add under "## Known issues" in ' + ISSUES + ' starts with "review ' + KEY + ': "; Accept items still ' +
  'unticked in the card that are not Play Mode checks go there too. A "review ' + KEY + ': " line' +
  (ALIAS ? ' or "review ' + ALIAS + ': " line (this card\'s key before its Base was repaired)' : '') + ' already there that ' +
  'the lists below no longer name leaves the file; other lines (another card\'s key, or the user\'s with no prefix) ' +
  'stay. Lines that say the same thing become one. "## Next" keeps at most 5 items: merge related ones, and list ' +
  'what still does not fit in the commit body, older non-decision items first; a [karar] line always stays in Next ' +
  '(the user looks there), past 5 if it must. '
const handoff = await call(passed
  ? 'Hand off the spec card in ' + SPEC + ': this is gamekit:pipeline phase 7 (load it with the Skill tool; where it ' +
    'and this brief differ, the brief is the workflow\'s own state and wins). First set the card\'s "Review:" line to "' +
    scores[scores.length - 1] + '" and commit ' + SPEC + ' alone (`git commit -F -`, subject "design: review passed ' +
    check.goal + '", "Card: ' + KEY + '", "Verified: workflow review rounds ' + scores.join('; ') + '"), so the ' +
    'record survives if the rest stops. Then audit scope: run `git show --stat` on each of ' + RANGE + ' (never one ' +
    'plain diff of the span) and compare what they add with the card\'s "Scope:" and "Not:". Nobody can choose a cut ' +
    'during this run, so keep the code: return each addition outside Scope or inside Not in outOfScope as "<file> - ' +
    '<what> - kept", and add each under "## Next" as "[karar] kapsam dışı: <file> - <what> - seçenekler: tut (Scope\'a ' +
    'yaz) ya da kes (gk-bridge refresh ve bir Pending kontrolü ister)". ' +
    'Then copy the card\'s "Assumptions:" (unless "none") into DESIGN.md "## Decisions", one line each, and ' +
    'return them. ' + unticked + 'Then put "## Now" back to its TODO line (move nothing up from "## Next": a Next item ' +
    'reaches Now only when the user asks for it) and keep "## Pending Play Mode checks" in ' + ISSUES + ' as concrete actions with the ' +
    'expected result for PC and, when input, UI or performance changed, the phone.\n' +
    list('Add these Inspector/scene steps to Pending Play Mode checks in ' + ISSUES, steps) +
    list('Add these under "## Known issues" in ' + ISSUES, open.concat(gateNotes, older)) +
    list('Add these user decisions under "## Next", options included', decisions) +
    list('Add these needed extras under "## Next"', extras) +
    'Commit only PLAN.md, ' + ISSUES + ' and DESIGN.md with `git commit -F -`, subject "design: hand off ' + check.goal + '", a body ' +
    'listing the review scores (' + scores.join('; ') + '), the line "Card: ' + KEY + '", and "Verified: workflow ' +
    'gates as listed in the earlier commits".'
  : 'The review of the spec card in ' + SPEC + (reviewed ? ' reached 9/10, but the co-op gate has blocking rows the user must answer first' : ' did not reach 9/10') + ' (gamekit:pipeline phase 6.6; load it with the Skill ' +
    'tool, and where it and this brief differ, the brief wins). Do NOT clear "## Now": keep the card, set its ' +
    '"Review:" line to "' + scores[scores.length - 1] + '", and add the open findings under "## Known issues" in ' + ISSUES + '. ' + unticked + 'Return the card\'s Assumptions, and outOfScope empty (the scope audit is phase 7\'s).\n' + list('Open findings', open.concat(gateNotes, older)) +
    list('Disputes, each kept as its "review ' + KEY + ': disputed" line', disputes) +
    list('Inspector/scene steps for Pending Play Mode checks in ' + ISSUES, steps) +
    list('User decisions for "## Next", options included', decisions) + list('Needed extras for "## Next"', extras) +
    'Commit only PLAN.md and ' + ISSUES + ' with `git commit -F -`, subject "design: review open for ' + check.goal + '", a body listing ' +
    'the scores (' + scores.join('; ') + '), the line "Card: ' + KEY + '", and "Verified: ' +
    'workflow gates as listed in the earlier commits".',
  { label: passed ? 'teslim' : 'kart açık kaldı', phase: 'Teslim', schema: HANDOFF })
// the sha may come wrapped in backticks or after a word; the subject proves the last commit is the handoff, not only
// the "review passed" record before it
if (!handoff || !/\b[0-9a-f]{7,40}\b/i.test(handoff.commit.replace(/`/g, '')) ||
    !/\bdesign: (hand off|review open)\b/.test(handoff.subject)) {
  return {
    stopped: 'Teslim', passed, rounds, open, older, decisions, extras, inspector: steps, gaps, commits: built.map(b => b.commit),
    reason: 'Teslim commit edilmedi; kart hâlâ PLAN.md Now\'da (' + scores[scores.length - 1] + '): `' +
      'devam' + '` yaz',
  }
}

return {
  goal: check.goal,
  range: KEY + '..HEAD, commits with "Card: ' + KEY + '"' + (ALIAS ? ' or "Card: ' + ALIAS + '"' : ''),
  passed,
  commits: built.map(b => b.commit).concat(handoff.commit + ' ' + handoff.subject),
  rounds,
  open,
  older,
  coopGate: gateNotes,
  decisions,
  extras,
  inspector: steps,
  assumptions: handoff.assumptions,
  outOfScope: handoff.outOfScope || [],
  gaps,
  unverified: verify ? verify.unverified : ['verification agent did not answer'],
  accept: verify ? verify.accept : [],
  playmode: handoff.playmode,
  rulings: plan.rulings,
  push: 'the main session pushes now, without asking (gamekit:pipeline phase 6 step 4; no origin: push nothing)',
}
