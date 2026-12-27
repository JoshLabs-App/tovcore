# Theology Rubric v2.3 (set 2026-10-08)

Source: v1.0 (2026-10-06, D-17: our draft + ChatGPT's third-round revision, conversation in REVIEW-正反方.md) + v2.0 moving to a 10-point checklist (D-98). The review prompt is written to this document; changing the standard requires bumping the version number and re-rating everything.

## What changed in v2.3
- Singing Scripture word for word does not by itself make a good song: a song that sings only one thing from Scripture, without pointing to God, is still scored down.
- Clarity gains C5: if nowhere in the whole song is "you" named, and it can only be inferred from words like "worship" or "praise", deduct 3 points (previously only C1 at −0.3 applied). Each item's reason speaks only to that item. (D-230)
- The total score is now "correctness 8 points + richness 2 points". (D-228)

## What changed in v2.2
- "Explicitly named" includes quoted Scripture: if the lyrics directly quote or clearly draw on Scripture that describes God (e.g. the Song of Songs or Psalms verbatim, "as far as the east is from the west," "love with all your heart, soul, mind and strength," "enter your courts"), or sing of something only God can do (forgiving all sins, love that comes from heaven), that section counts as having made clear that "you" is God, and secular_ok = false; the title and author still do not count as evidence. (D-181, O-112)

## What changed in v2.1
- C4 (more than half of the sections work unchanged in a secular song) gets an exception: if the song elsewhere makes explicit that "you" is God / Jesus, those sections only get C1, not C4 / F4 (D-139).

## What changed in v2.0
- 1–5 stars became a **10-point score with one decimal** (stars on the page = score ÷ 2).
- The reviewer does not pick a score. It finds the lines that hit the checkpoints below and quotes them, and **the score is computed from the checkpoints**, so re-rating the same song gives a stable result.
- **Theological richness now counts** (in v1 it was only a tag): a song with no problems but simple content lands around 7.5–8.5; songs that make clear who God is and what he has done, with Scripture behind them and some depth, reach 9 or more, and 9.5+ is rare.
- A **section-by-section check** comes first: is the "you" explicitly named, and would this section work unchanged in a love song or an inspirational song?

## Structure
- The page shows the **overall Theology score** (out of 10, e.g. "9.0" plus stars); opening it reveals the three sub-items and richness, each with a reason and Scripture references.
- Three sub-items = **Is it true → Toward whom → Is it clearly expressed**, each starting at 10 and losing points per checkpoint (minimum 1.0):
  1. **Biblical Accuracy** (B)
  2. **Theological Focus** (God-centeredness, F)
  3. **Theological Clarity** (C)
- Plus **Theological Richness** (R), 0–2 points: each bonus item hit is worth 0.3, and 7 items (2.1) already count as the full 2, scaled proportionally (richness = points hit ÷ 2.1 × 2, at most 2).
- **Overall score** = correctness (average of the three sub-items × 0.8, up to 8) + richness (up to 2), each rounded to one decimal, then added. A song with no problems but simple content still scores around 8 — simplicity alone never drops it below 7. Floor: if Biblical Accuracy is ≤ 4.0, the overall score is capped at 4.0. The overall score never goes above 9.6 — no perfect 10.
- "Gospel content," "the cross," "resurrection," "the Holy Spirit," "healing," "declarative language," "material blessing," and the like are still **content tags**; by themselves they neither add nor subtract points.

**Roughly what the numbers mean**: 9.5–9.6 = no problems and exceptionally rich (rare; 9.6 is the highest possible score); 8.5–9.5 = no problems and rich in content; 7.5–8.5 = no problems, simpler content; 6–7.5 = simplifications, a human-leaning focus, or vague expression; below 5 = the focus clearly drifts or it reads like a secular song; below 4 = a significant biblical problem.

## How a song is rated
1. Answer the four Theological Focus questions first (see section 2).
2. **Check each section** (verse / chorus / bridge): who is the "you / You / he," and do the lyrics name him (God, Lord, Jesus, Holy Spirit, the LORD, the cross, salvation, etc.)? Would this section, unchanged, make sense in a love song, a family song, or an inspirational song? Do not assume "you" is God: the title, a Christian author, or being on a hymn site is not evidence. Declarative, first-person, or emotional language alone does not make a section "secular." If the lyrics directly quote or clearly draw on Scripture that describes God (e.g. the Song of Songs or Psalms verbatim, "as far as the east is from the west," "love with all your heart, soul, mind and strength," "enter your courts"), or sing of something only God can do (forgiving all sins, love that comes from heaven), that section counts as making clear that "you" is God, and secular_ok = false; the title and author still do not count as evidence.
3. Find each line that hits a checkpoint and give the code + the line (≤ 15 characters) + a one-sentence reason. Each line counts once (the heaviest checkpoint); a repeated chorus counts once.
4. The score is computed from the tables below.

## 1. Biblical Accuracy (B)
| Code | What it catches | Each | Cap |
|---|---|---|---|
| B1 | Simplified and imprecise, but not wrong | −0.3 | −1.2 |
| B2 | Individual wording that may be taken as an inaccurate statement | −0.5 | −1.5 |
| B3 | Clearly vague; easily taken as an inaccurate statement | −1.5 | −3.0 |
| B4 | Singing what Scripture does not promise as a universal promise; clearly wrong statements about God, humanity, or salvation; human merit as the basis of salvation; distorting Scripture | −4.0 | −8.0 |
| B5 | Conflict with the Apostles' Creed / Nicene Creed (denying the Trinity, Christ's two natures, the resurrection, etc.) | item set to 1.0 | — |

## 2. Theological Focus (God-centeredness, F)
**Do not count how many times "I" appears**; look at whom the whole song ultimately directs attention, hope, and worship toward. Psalm-style laments, confession, and petition can fully earn top marks.
Answer four questions in order:
1. Who is the final object of this song?
2. Is "I" speaking to God / responding / experiencing things in God, or is the song centered on the self?
3. Where do hope, grounds, and the source of salvation ultimately lie?
4. If the words for "God" are removed, is the remaining core only self-motivation, emotional healing, a success declaration, or romantic-style sentiment?

| Code | What it catches | Each | Cap |
|---|---|---|---|
| F1 | A whole section mainly about human experience and feelings that does not return to God within it | −0.5 | −1.5 |
| F2 | Lines that place hope, grounds, or strength in the self (my faith, effort, feelings) | −1.0 | −3.0 |
| F3 | A section that works unchanged in a secular song, with nothing elsewhere in the song making clear that "you" is God; or what remains after removing "God" is only self-motivation / emotional healing / success declaration / romantic sentiment | −1.5 | −3.0 |
| F4 | The whole song centers on my needs, feelings, growth, and victory; God is mostly the one who helps me reach my goals | −4.0 | −4.0 |

## 3. Theological Clarity (C)
This rates **how clear the theological orientation is**, not language difficulty and not how well it is written. A simple song ("The LORD is my shepherd, I shall not want") can fully earn top marks. In the Bible, people's love, longing, and nearness to God are natural, so "it sounds like a love song" counts only when a whole section works unchanged as one.
| Code | What it catches | Each | Cap |
|---|---|---|---|
| C1 | "You / He" is not named; that it is God can only be guessed from context | −0.3 | −1.2 |
| C2 | Images or abstract words lack context; the theological meaning is open to different readings (not misleading) | −0.5 | −1.5 |
| C3 | A key line is vague; you cannot tell what it says about God | −1.0 | −3.0 |
| C4 | More than half of the sections work unchanged in a secular (love or inspirational) song, and nowhere else does the song make explicit that "you" is God / Jesus (if it does, those sections only get C1) | −4.0 | −4.0 |
| C5 | Nowhere in the whole song is "you" identified (no name or title for God, Lord, Jesus, Father or Spirit, no Scripture describing God, nothing only God can do); it can only be inferred from words like "worship" or "praise". When C5 applies, don't also record C1 for the same thing; a song already given C4 is not docked again for C5 | −3.0 | −3.0 |

## 4. Theological Richness (R, bonus, 0–2; 7 items hit = full marks, scaled)
**What theological richness means**: does the lyric say clearly who God is (specific attributes), what he has done (specific acts), trace the gospel, rest on Scripture, and hold the tensions and depth of faith? Whether a song is *right* is the job of the three items above; this one only asks *how much real content* it carries. Simple songs lose nothing — they just gain less here.

Each item needs the lyric line that supports it; if the lyrics do not clearly say it, no bonus — when unsure, no bonus. Each item counts at most once.
| Code | What it catches | Adds |
|---|---|---|
| R1 | The lyrics name two or more **specific** attributes of God (holiness, faithfulness, justice, steadfast love, almighty power, eternity…), not just "great" or "good" | +0.3 |
| R2 | As above, four or more specific attributes (requires R1) | +0.3 |
| R3 | One of God's **specific acts**: creation, covenant, the Exodus, the Incarnation, the cross, resurrection, ascension, return, judgment, etc. | +0.3 |
| R4 | Two or more **different** specific acts (requires R3) | +0.3 |
| R5 | A gospel thread: human sin or helplessness → God's grace / Christ's redemption → our response | +0.3 |
| R6 | The lyrics clearly paraphrase or quote a specific passage (chapter and verse can be given) | +0.3 |
| R7 | Two or more different passages (requires R6) | +0.3 |
| R8 | Tension or depth of faith: trusting God in suffering, lament turning to praise, already-and-not-yet, weakness set against God's power | +0.3 |
| R9 | The lyrics name Christ or the Holy Spirit, who he is or what he has done | +0.3 |
| R10 | Two or more persons of the Trinity are each named in the lyrics | +0.3 |

**Theological depth** (Accessible / Moderate / Deep) is still shown as a tag for quick reading; what counts toward the score are the ten items above.

## Principles Against Deducting Points (to be written into the AI prompt; most important)
**Singing Scripture word for word does not by itself make a good song**: songs are for worshipping God. The Bible speaks of many things; a song that sings one passage (say, "vanity of vanities") without turning toward God is still scored down for focus and clarity, as is one that lifts a verse out of context so its theology is unclear. (D-230)

None of the following may be recorded as a deduction checkpoint: being simple, repetitive, emotional, using the first person, not mentioning the cross, not mentioning the resurrection, not quoting much Scripture, using poetic metaphor, not covering all persons of the Trinity, not covering a complete doctrine of salvation, denominational distinctives (predestination, charismatic gifts, healing, declarations), or a use of Scripture that has several readings within orthodoxy (note it in the reason; no deduction).
**Only** when the lyrics clearly express something wrong, distorted, or seriously vague, or the theological focus clearly deviates, are points deducted. (A simple song misses richness bonuses; it is not penalized.)

## Common AI Mistakes (guard against each in the prompt)
1. Treating "not mentioned" as "denied."
2. Treating poetic rhetoric as literal theological statements.
3. Judging a song human-centered because the first person appears often.
4. Treating denominational preference as a biblical error.
5. Judging "I believe God will give me…" too harshly — distinguish biblical promises from packaging a personal wish as universal truth.
6. Filling in theology the author did not write — rate only what the lyrics explicitly express.
7. Treating "no problems" as "theologically rich" — richness bonuses require quoted lines.
8. Assuming "you" is God without checking the lyrics — check section by section.
9. Judging another item inside one item's reason — Biblical Accuracy only says whether anything is wrong; how much content there is belongs to Richness.

## How the Standard Is Revised (and How Objections Are Used)
- Under each song's review, anyone can tap "I disagree" and publicly give reasons and Scripture; others can "Support" or "Don't support" it, and well-supported objections are listed first.
- TovCore does not rule on objections one by one, nor change an individual song's rating. When the standard is revised, well-supported objections are taken into account; the standard gets a new version number and every song is re-rated under it.
- Older objections show which version of the standard they were about. Factual errors such as a wrong title, author or lyrics source are not theological judgments and are corrected directly.
