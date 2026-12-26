<!-- cspell:ignore nemotron scaledown toolcall liquid gemma -->

# The Assistant on real Studio tasks, with free models

Date: 2026-12-26. Task: ASSIST-EVAL. Harness: `scripts/assistant-eval.ts`, rewritten: 25 requests in
French, English, Arabic and Japanese, each in its own conversation, against a disposable
installation. It follows [the first evaluation](2026-11-20-assistant-model-evaluation.md). Every
answer was kept and the failed ones were read.

## Which free model to use

| Model (`:free`)                                                                                                               | Result with the final tools                | Time per request               | Advice                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------ | ------------------------------------------- |
| `nvidia/nemotron-3.5-super-vl`                                                                                                | 39 of 41 (two runs, answers cut off aside) | 9 s (median)                   | **Use this one.** It also reads pictures    |
| `nvidia/nemotron-3.5-lightning`                                                                                               | 14 of 25                                   | 9 s                            | Avoid: it invents posts and claims changes  |
| `recursive/flint-v1.1`                                                                                                        | 3 of 3, then stopped                       | 30 to 94 s                     | Right but too slow to work with             |
| `scaledown/toolcall`                                                                                                          | refused every request before `open_tools`  | not measured                   | To try again                                |
| `prime-intellect/intellect-4`, `particle-ai/particle-1`, `z-ai/glm-5.3`, `google/gemma-4-31b-it`, `google/gemma-4-26b-a4b-it` | none                                       | refused both times (429, busy) | Cannot be relied on today                   |
| `nvidia/nemotron-3-ultra-550b-a55b`                                                                                           | none                                       | 404 from its host              | The former recommendation no longer answers |

Nemotron Super passed 41 of 66 with the former tools. The scenarios were corrected between the two
runs (an ambiguous sentence, a post called Ideas), so part of that gap comes from the test; the
causes below do not.

An account has 1,000 free requests a day, and one question takes two to four. This run used them all,
which cut 9 of the last 50 requests; the two real failures are both `cancel-one`.

## What was wrong, and is corrected

| Seen                                                                                       | Correction                                                                      |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| No tool could change a draft. The model made a second one, or said the draft was corrected | `edit_draft`, with the new text on its card                                     |
| Asked for one text per channel, it put both in one text and said each channel had its own  | `versions` in `create_draft`                                                    |
| 73 tools with every request: a provider refused them all, and they weigh 41,000 characters | 36 everyday tools and `open_tools` by subject: 23,000 characters                |
| Lists print "Blog, by hand", and it looked for a channel of that name                      | The delivery has its own column                                                 |
| Comments, tags and cancellations asked for a post id that no list gives                    | A publication id or a title is accepted; whole-post actions ask which was meant |
| "I do not see that draft", without having looked                                           | The instructions say to look first                                              |
| It asked in words before opening the card, so the person had to agree twice                | The instructions and `show_choices` say that the card asks                      |
| 1 January written with the old year, then given up                                         | The refusal gives the current time and the date with the right year             |
| "Thursday" became the Thursday after                                                       | The context line names today's weekday                                          |
| "Publish now" had no way to be said                                                        | `schedule_publications` accepts `now`                                           |
| Empty optional fields refused the whole call                                               | They are dropped before the check                                               |
| Daily quota reached: "try again in a moment"                                               | Studio and the app say to try tomorrow or use another provider                  |

## Not settled

- The last corrections to `cancel-one` were made after the quota ran out: tests cover them, no
  model has tried them.
- `tab_read` (short references) against `browser_read` (selectors), asked by the lot on the lent tab:
  not measured, for the same reason.
- The model still calls `list_channels` before a draft although it need not: about 2.5 s.
- It still writes an em dash now and then, and once showed ids in an Arabic answer.
- A shared conversation still sends its whole list, more than 64 tools.

To run it again, with a fresh quota: about 75 requests per model.
