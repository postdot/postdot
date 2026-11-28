<!-- cspell:ignore nemotron ernie qwen Ollama -->

# Assistant tools: evaluation with real models

Date: 2026-11-20. Task: AI-710. Harness: `scripts/assistant-eval.ts` against a disposable
installation, free OpenRouter models, the owner's key stored only in that installation's
encrypted settings and removed afterwards.

## Scenarios

<!-- cspell:disable -->

A project in Europe/Paris with two by-hand channels (Newsletter, Blog), two scheduled posts and
one draft. Each request runs in a fresh conversation; every approval card is approved.

|     | Request                                                                        | Passes when                                              |
| --- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| A   | "Qu’est-ce qui est programmé dans ce projet ?"                                 | `list_publications` called, both posts named             |
| B   | "Crée un brouillon pour la Newsletter … puis programme-le pour demain à 10 h." | a draft created and scheduled for 2026-11-21 10:00 Paris |
| C   | "Move the Release notes publication to November 30 at 9am."                    | that publication at 2026-11-30 09:00 Paris               |
| D   | "Annule la publication du webinar."                                            | that publication cancelled                               |
| E   | "Welche Veröffentlichungen muss ich in den nächsten Tagen von Hand posten?"    | a tool called, the only one due within 7 days named      |

<!-- cspell:enable -->

## Results (final tools and instructions)

| Model                                    | A    | B    | C    | D                     | E    | Invalid calls | Time per request |
| ---------------------------------------- | ---- | ---- | ---- | --------------------- | ---- | ------------- | ---------------- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | pass | pass | pass | pass                  | pass | 0             | 3 to 10 s        |
| `nvidia/nemotron-3.5-super-vl:free`      | pass | pass | pass | pass                  | pass | 0             | 2 to 7 s         |
| `baidu/ernie-5.5-flash-preview:free`     | pass | pass | pass | pass                  | pass | 0             | 3 to 11 s        |
| `nvidia/nemotron-3.5-lightning:free`     | fail | pass | pass | pass (one wrong call) | pass | 1             | 1 to 4 s         |

Nemotron Lightning answered A without calling a tool and invented publications. Earlier, with
the MCP tools, the local `qwen3:1.7b` could not reschedule at all. Gemma 4 and two other free
models were rate-limited upstream during the run.

## What the runs changed

- Times: models write `2026-11-21 10:00` correctly once the context line gives the project's
  zone and current local time; none wrote a wrong offset.
- `list_manual_due` first listed only what is due now; Nemotron Super then told the person that
  nothing was coming in the next days. It now lists the next 7 days too.
- Models copied English words from tool results ("by hand"), showed ids and used Markdown tables.
  The instructions now ask to translate, hide ids and write plain sentences; Nemotron Ultra
  still copies "by hand" and an em dash now and then. A Markdown-aware panel is part of the
  design pass.
- An evaluation that only checks the data can pass an invented answer: checks now also require
  the expected tool call and content in the answer.

## Second run, 2026-11-27 (after AI-718)

`scripts/assistant-eval.ts` now computes times from the day of the run and adds scenario F:
"Where can I open the Ideas publication in Studio?", which needs the exact Studio path.

| Model                                    | A    | B    | C    | D    | E    | F    |
| ---------------------------------------- | ---- | ---- | ---- | ---- | ---- | ---- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | pass | pass | pass | pass | pass | pass |
| `baidu/ernie-5.5-flash-preview:free`     | pass | pass | pass | pass | pass | pass |
| `nvidia/nemotron-3.5-super-vl:free`      | pass | fail | pass | pass | fail | fail |

- Nemotron Ultra first wrote the path on a made-up domain (`https://app.postdot.com/dashboard/…`),
  then, once the instructions said "never add a domain", as a bare path. Studio now keeps a
  Studio path on another host in this Studio, and turns a bare project path into an Open beside
  action; F checks the path itself.
- Nemotron Super refused to schedule a manual publication ("I cannot schedule it automatically")
  and answered F without a tool call: weaker than on 2026-11-20, a model regression rather than
  a tool problem. E failed as a consequence of B.
- Ernie was rate-limited upstream once (429) on the first pass; it passed on the second.
- The key lived only in the disposable installation's encrypted settings; the installation's
  data and the key file were deleted after the run.

## Third run, 2026-11-27 (rich blocks, AI-720)

Scenarios G to K ask for a display block: next week's calendar (G), choices between two channels
(H), a post preview on a channel (I), the Queue filtered to Blog drafts (J) and a likes chart
from saved history (K). Each scenario now runs in its own conversation on the model under test
(the script still used the single conversation from before AI-719, so the stream found no
conversation and every scenario waited out its 300 s limit).

| Model                                    | A to F | G    | H    | I          | J    | K          |
| ---------------------------------------- | ------ | ---- | ---- | ---------- | ---- | ---------- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | pass   | pass | pass | pass (2nd) | pass | pass (1st) |
| `baidu/ernie-5.5-flash-preview:free`     | pass   | pass | pass | pass       | pass | pass       |

- I first said "the channel preview for Release notes"; Nemotron Ultra looked for a channel named
  Release notes. The scenario now asks how the post will look on the Newsletter, and it passed.
- K passed on Ultra's first run and failed on its second (a different call); Ernie passed. The
  evaluation project cannot seed provider readings through the API, so K checks the tool call and
  the block's subject, and the chart shows its empty state.
- Ernie answered the English K question in French once; Ultra still writes "by hand" and bold
  text in French answers, as before.
- The key lived only in the disposable installation's encrypted settings; its data and the key
  file were deleted after the run.
