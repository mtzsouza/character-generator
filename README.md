# Character Population Generator

A client-side population generator for exploring independent personality and functionality traits.

## Waiting room

The home page lists the generated patients as intake cards: name, age,
occupation, referral and family history, the same level of information as the
session's anamnese. Each card shows how complex the case is (from the hidden
symptom network) as an unlabelled glyph and a level (leve, moderado, complexo),
plus how many sessions were already held with that patient.

- **Atender** prepares the case (generates the stories with Gemini, if not done
  yet) and opens the session in a new tab.
- Search by name or occupation, filter by case complexity and age range, or
  start with a random patient.
- The population and its stories are saved in the browser, so a reload keeps
  them. Generating a new population keeps every patient whose case was
  already prepared.
- The generator (sliders, scatter plot, full profiles with scores and stories)
  lives in the **Gerador** tab, out of the student's way.

## Features

- Generates up to 1,000 characters with unique IDs.
- Scores 30 personality facets and 6 functionality variables from 0 to 10.
- Uses configurable six-block probability distributions.
- Visualizes personality and functionality averages in a scatter plot.
- Opens complete character profiles from plotted points.
- Imports and exports populations as CSV files.
- Selects a Brazilian Portuguese name, age range, occupation, hobby, sexual orientation, physical health, hereditary psychopathology tendency, communication style, communication region, and reason for first visit to the psychologist for every character.
- Provides default score-distribution probabilities plus adjustable probabilities for every categorical trait.
- Loads trait names and descriptions from the JSON datasets in `data/`.
- Generates a set of biographical stories for a character via the Gemini API, from an icon next to the character ID in its profile.

## Character stories (Gemini)

Click the sparkles icon next to a character's ID (in its profile modal) to generate
~10-14 short biographical story beats for that character with Gemini, spanning
childhood, relationships, everyday life, the reason they sought a first consultation,
and more guarded material tied to their hereditary psychopathology tendency.

This requires a Gemini API key, set from the settings menu (gear icon in the
generator's page header), which opens a menu of configuration panels — currently
the API key and the session duration. Trying to generate stories or open a chat
without a key jumps straight to the API key panel. The key is saved only in the browser's `localStorage` and is never
written to any file in this repository — it is not safe to share this build
publicly with your own key saved in it, since the browser calls the Gemini API
directly with that key. Get a free key at
[Google AI Studio](https://aistudio.google.com/apikey).

## Patient chat

Once a character has stories, the speech-bubble icon next to its ID opens a
separate tab (`chat.html`) where you play the psychologist and the character
plays the patient, powered by Gemini.

- The chat tab is isolated: it receives only the selected patient's data, handed
  over through a one-off `chatSession:<id>` entry in `localStorage`.
- The side panel shows the patient's **anamnese** — intake-level information
  only. Personality scores, functionality scores and the generated stories stay
  hidden, since uncovering them through the conversation is the point.
- The chat tab has no settings of its own. In the top right it carries the
  session timer instead: it counts down from the configured duration (45 minutes
  by default), does not start on its own, and only lets you send messages while
  it is running. Press play to begin the session. When it reaches zero a tooltip
  drops from the timer and you still get exactly one closing message, so the
  consultation can be wrapped up instead of being cut mid-sentence; after that
  the composer closes for good. A stop button ends the session early (after a
  confirmation), which zeroes the clock and locks the chat immediately — with no
  closing message, since ending early is already a deliberate choice. The eye
  icon hides the countdown without pausing it, and
  the end time is persisted, so reloading resumes the real remaining time rather
  than handing back a fresh clock.
- Each click of the chat icon starts a brand new, independent conversation.
  Within a conversation the full history is resent on every turn, so the patient
  remembers everything said in that session (and survives a page reload).
- The patient stays in character, speaking in a way consistent with its
  communication style, personality and functionality scores, and only opens up
  about guarded material once trust is built.
- The patient also feels the clock. Under 20% of remaining time it starts closing
  down, and may mention that something exists it never got to say — the
  "doorknob" moment — without revealing what it is. Running the clock down is
  deliberately not a shortcut to guarded material, and a session that stayed
  superficial ends superficial. The one reply after the clock hits zero is framed
  as the session's goodbye.
- Every message you send is screened by a preemptive Gemini check before it
  reaches the patient, covering prompt injection, content offensive to the
  patient, tone unbecoming of a psychologist, and messages not written in
  Brazilian Portuguese. Clinically discussing violence, sex, abuse or suicide is
  explicitly *not* flagged — only messages directed against the patient are.
  Tone and language blocks offer "enviar mesmo assim"; injection and offensive
  content are hard blocked. The check fails closed, so a failed check blocks the
  message rather than letting it through. Blocked messages never enter the
  conversation history and never advance the session's pacing.
- Most characters speak region-neutral Brazilian Portuguese, but some carry a
  regional colouring (one of Brazil's five regions) that subtly shapes their
  vocabulary and expressions. It is deliberately kept out of the anamnese, so it
  is something you notice from how they talk rather than read off the chart.

## Present life of the patient

Patients used to have only a biography (stories), so they answered everything
with the past. Each prepared patient now also gets a present-life layer
(`prompts/lifePrompt.js`): who lives in the house, the real week with times,
work, money, health habits, three or four open situations, small recent
incidents, and the patient's own lay theory of the problem (usually present,
external or bodily), why they came, what they expect and what they avoid.
`pontoCego` (what the patient does not see) is the supervisor's answer key and
never reaches the patient prompt. The patient prompt tells the patient to talk
mostly about the present, to go to the past only when asked or cued, and to
sometimes answer something else, minimise or agree to please.

## What makes each patient different

The first evaluation on Claude showed that personality numbers alone do not
change how the model talks: every patient answered in about 60 well-formed
words, with the same stock phrases ("foi uma semana corrida" in 7 of 10). So
the differences are now drawn outside the model (`patientDesign.js`), per
patient and per turn:

- **Speech profile:** typical answer length (from very short to long and
  rambling, driven by communication style and extraversion), register from
  education, coherence from cognitive functioning, three habitual ways of
  answering (minimising, answering with facts, drifting, agreeing to please,
  answering a different question, intellectualising, joking...) and two
  verbal tics. The ways of answering are phenomena seen in real session
  transcripts, rewritten with invented examples.
- **Turn directive:** each answer gets its own target length and, sometimes,
  one of the patient's habitual ways of answering, so the same patient varies
  from one answer to the next.
- **Biography theme and core belief:** a formative theme (early
  responsibility, critical parent, poverty and shame, migration...) and one of
  Beck's core-belief families (helplessness, unlovability, worthlessness) are
  drawn, so hidden cores stop converging on the same cliché.

The present-life layer now carries a hidden **cognitive conceptualisation**:
core belief, its origin in the biography, rules, protective strategies,
typical automatic thoughts and where it shows today. The patient lives it
without naming it. The past is not where the patient goes on their own, but it
is alive: asked about it, the patient answers with real memories (gated by
trust), sometimes a present event brings an old one up in passing, and how far
the patient links past and present depends on insight. Supervision uses the
conceptualisation as the answer key for the student's diagram.

## Thinking before speaking

Before each answer the patient decides, in a hidden step, what they understood of the psychologist's message (sometimes wrongly), what they feel, what they want from answering, what they will tell, what they will keep and how much they feel like talking (`prompts/innerPrompt.js`). The answer is then written from that decision, with a hard word limit; a reply far over the limit gets one more try and the shorter one stays. Asked only to "answer briefly" or "misunderstand", models stay helpful and complete; as a decision of the character, a short or off-target answer has a reason.

The plan never appears in the session. It is kept with each reply and shown in the supervision report ("O que o paciente pensou antes de cada resposta"), and the supervisor uses it to show where the patient understood something else or held something back. It costs one extra, short model call per answer. If that call fails, the patient answers as before.

## Follow-up across sessions

When a session is over, **Próxima sessão** moves the case on by one week, two
weeks or a month (`caseEngine.js`, `sessionEngine.advanceToNextSession`).

1. A summary call extracts what the patient remembers of the session and
   whether a task was agreed.
2. The engine simulates the days on the hidden symptom network:
   - what moved in the session is kept in part, more with a better alliance
     (rapport at the end) and with the homework, with diminishing returns and a
     ceiling that is lower when the alliance is weak; harm is kept more readily;
   - homework is done, half done or not done, depending on conscientiousness,
     fatigue and anhedonia, alliance and the task's difficulty;
   - life events are drawn (`data/lifeEvents.js`), more and more negative with
     high neuroticism and poor functioning; big ones weigh for weeks;
   - slow natural recovery, and small daily ups and downs.
3. The same days are replayed without the session, without the homework and
   without the events, to split the change by source.
4. A narrative call turns the drawn events into concrete facts of this
   patient's life and updates the open situations.

The next session's patient remembers the earlier sessions in their own words,
knows what happened in between (and tells it their own way), starts from the
carried symptom state and rapport, and fills in PHQ-9 and GAD-7 consistently
with it (menu **Escalas**). The supervision report of a follow-up session shows
what happened between the sessions and where the change came from.

Calibration (12 weekly sessions, 100 seeds, PHQ-9 start to end;
`node scripts/calibrar-acompanhamento.mjs` reproduces it):

| Patient | Good therapy | Weak alliance | Time only | Harmful |
| --- | --- | --- | --- | --- |
| Average | 6.8 → 1.4 | 6.8 → 1.9 | 6.8 → 3.4 | 6.8 → 8.4 |
| Vulnerable | 15.8 → 5.2 | 15.8 → 7.5 | 15.8 → 13.4 | 15.8 → 15.8 |
| Severe | 21.4 → 14.5 | 21.4 → 18.8 | 21.4 → 21.8 | 21.4 → 22.0 |

"Good therapy" there is an idealised student (validation and Socratic
questioning every turn); real sessions land below it.

The waiting room continues a case where it is (**Continuar**) and can restart
it (**Recomeçar caso**).

## Fixed evaluation

`avaliacao/` runs the same 18 psychologist lines (`roteiro.js`) with the same 10
patients (`pacientes.json`) through the session engine, has a judge label each
answer (present or past, explains by the past, concrete current fact,
psychology jargon, answered something else) and measures how alike the patients
are (shared words, shared meaning, repeated phrases). Runs on your machine,
since it calls Gemini:

```text
set GEMINI_API_KEY=your-key                       (Windows cmd)
npm run avaliar -- --versao base --codigo avaliacao/linha-de-base
npm run avaliar -- --versao nova
npm run avaliar -- --comparar base,nova
```

It can also run on Claude, which helps when the free Gemini quota runs out
(the free tier allows only a few dozen requests a day). Use the same provider
for every version you compare:

```text
set ANTHROPIC_API_KEY=your-key
npm run avaliar -- --provedor claude --versao base-claude --codigo avaliacao/linha-de-base
npm run avaliar -- --provedor claude --versao nova-claude
npm run avaliar -- --comparar base-claude,nova-claude
```

The model is pinned for the whole run (no fallback model), so a comparison never
mixes two models. When the daily quota or the credits run out, the run stops
with a message and resumes where it stopped next time.

`--rejulgar` re-labels an existing run with the current judge (new labels:
fled a direct question, linked past and present) without redoing the
conversations.

The comparison writes a side-by-side report and a blind reading pack (each
transcript under a random code, the key in a separate file). About 400 calls per
version; with the default limit of 12 calls per minute it takes around 35
minutes, and an interrupted run resumes where it stopped. `--mock` runs it with
a fake Gemini, to check the setup.

## Hidden symptom network

Each patient carries a hidden network of 15 symptoms (`symptomNetwork.js`),
based on the network theory of psychopathology (Borsboom, 2017) and the
dynamics of Cramer et al. (2016). Symptoms push each other through weighted
causal links; vulnerability comes from the Big Five facets, the functionality
domains and the family history, and Neuroticism strengthens the links.

- Before each patient reply, a classifier (`prompts/interventionPrompt.js`)
  labels the psychologist's message (validation, Socratic questioning,
  premature advice, invalidation...) and scores the rapport change. It runs in
  parallel with the guardrail, and fails open as a neutral turn.
- The classified intervention becomes an input on the network. Therapeutic
  inputs are scaled by rapport and dampened when several symptoms are jointly
  active (resistance, as in Lee et al., 2025); harmful inputs are not. Part of
  each input durably shifts the symptom's threshold, so harm and good work both
  leave a mark.
- The patient prompt receives the currently active symptoms in lay words. The
  supervision report shows the start-to-end trajectory as an objective answer key.
- Tests: `node --test tests/*.test.mjs`.

## Run locally

Requires Node 20 or newer. No install is needed to run the app itself:

```text
npm run dev
```

Open `http://localhost:8000`. The dev server disables caching, so a reload
always picks up the latest files.

Tests:

```text
npm test            # unit tests (symptom network, classifier, insight bands)
npm run check       # syntax check of every JavaScript file
npm install         # once, for the end-to-end tests
npx playwright install chromium
npm run test:e2e    # waiting room, generator tab, Atender flow, persistence
```

The end-to-end tests mock Gemini, so they need no API key and spend no quota.

## Project files

- `index.html` - application markup (waiting room and generator tabs)
- `patients.js` - waiting room view
- `sessionEngine.js` - one turn of a session, case preparation and moving to the next session, with no screen (used by the chat and the evaluation)
- `caseEngine.js` - what happens between sessions (alliance, homework, life events, time, PHQ-9/GAD-7)
- `chatFollowUp.js` - session number, scales and next-session flow in the chat page
- `patientProfile.js` - builds the session patient from a character
- `prompts/lifePrompt.js`, `prompts/casePrompt.js` - present life; session summary and interval narrative
- `data/lifeEvents.js` - life events catalogue
- `patientDesign.js` - speech profile, turn directive, biography theme and core-belief family
- `avaliacao/` - fixed evaluation
- `claude.js` - Claude (Anthropic API) behind the same interface as `gemini.js`
- `scripts/dev-server.mjs` - local development server
- `tests/e2e/` - end-to-end tests with a mocked Gemini
- `style.css` - interface styling (shared by both pages); every colour comes from the tokens at the top
- `app.js` - population generation and visualization logic
- `chat.html` / `chat.js` - the isolated patient chat tab
- `gemini.js` - shared Gemini client (API key storage, model fallback)
- `settings.js` - shared app settings (session duration)
- `prompts/storyPrompt.js` - story-generation prompt, taxonomy and response schema
- `prompts/chatPrompt.js` - patient persona/system prompt for the chat
- `prompts/guardrailPrompt.js` - guardrail judge prompt, categories and schema
- `prompts/interventionPrompt.js` - intervention classifier and rapport judge
- `symptomNetwork.js` - hidden symptom network (pure logic)
- `tests/symptomNetwork.test.mjs` - property tests for the network
- `data/personality.json` - Big Five dimensions and facet metadata
- `data/functionality.json` - functionality variable metadata
- `data/names.json` - male and female name components that expand to 1,000 unique full names per gender
- `data/occupation.json` - age-range occupation pools
- `data/hobby.json` - 250 hobby options
- `data/sexualOrientation.json` - sexual orientation options
- `data/physicalHealth.json` - physical health options
- `data/hereditaryPsychopathologyTendencies.json` - hereditary tendency options, including none
- `data/communicationStyle.json` - communication style options
- `data/communicationRegion.json` - regional speech colouring (mostly neutral)
- `data/reasonForFirstVisit.json` - reasons for a first visit to the psychologist
- `data/categoricalProbabilities.json` - default percentage probabilities for categorical traits

Categorical trait controls use direct percentages. Each trait is normalized to exactly 100%; changing one option proportionally adjusts the remaining options. Hobbies default to an even distribution, while occupations default to an even distribution within the selected age range.