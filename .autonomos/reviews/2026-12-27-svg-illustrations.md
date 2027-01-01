# Illustrations drawn as SVG by free models

27 December 2026, OpenRouter, models that cost nothing, `scripts/illustration-trial.ts`. Six
subjects: a plant, an empty parcel, a fox with a newspaper, an espresso machine, a bicycle, a
meeting seen from above. One drawing for each, so this ranks models roughly and proves nothing fine.

| Model                                         | Drawings | Time each    | Judgment                                                |
| --------------------------------------------- | -------- | ------------ | ------------------------------------------------------- |
| `particle-ai/particle-1:free`                 | 6 of 6   | 70 to 210 s  | Good: all six recognizable at once, most usable as such |
| `prime-intellect/intellect-4:free`            | 6 of 6   | 120 to 220 s | Uneven: a good bicycle, parts that float or are cut     |
| `nvidia/nemotron-3.5-super-vl:free`           | 6 of 6   | 120 to 230 s | Weak, although it is the one advised for the Assistant  |
| `recursive/flint-v1.1:free`                   | 0 of 4   | 5 minutes    | Thinks until it is cut off, and answers nothing         |
| GLM 5.3, Gemma 4 31B, Nemotron 3 Ultra (free) | 0 of 6   |              | Refused each time (429, 429, 404)                       |

## What the trial shows

- **Taking apart works on what models write.** All drawings were read, cleaned and taken apart, into
  15 to 50 layers, none of which had to stay a drawing. Before and after look the same.
- The instructions matter: they forbid gradients, masks and texts, and ask for a named group for each
  thing. Without them a drawing would keep parts that cannot be recolored.
- **One correction round helps, most of the time.** Shown its own picture once, Particle 1 finished a
  cup that was only a black ellipse, and gave a machine its foot. The bicycle won a handlebar and lost
  a tube of its frame. It takes about twice as long. Nemotron answered 503 to that second request.
- **Free is not dependable.** Particle 1 is often refused as busy, for minutes.

## Through the Assistant

Nemotron made a design in 34 seconds, from the shapes of the editor instead of an SVG, and it is
poor. Asked for an SVG drawing, it made one, with leaves that touch no stem. It did not use `split`:
it added each leaf as a drawing of its own.

Particle 1 builds the scene, looks at it with `see_design` and starts to correct it, which is the
right way. The free service refused it (429) before the end in all eight runs whose log was kept. It
too prefers circles and rectangles to an SVG, and its foxes are clearly weaker than those of the
script: what makes the difference is the longer instructions.

Both models put fields one level too deep: Nemotron the color of the page, Particle 1 `split` and
`svg`. They were ignored or refused with "the layer is not readable". Corrected: the Assistant's tool
puts them in place, and the refusal says what is missing. No model has used `split` through the
Assistant to the end since.

## If the owner says yes

1. Let the Assistant see the picture and correct it once (`see_design` exists).
2. Advise a model for drawing apart from the one for talking: they are not the same.
3. Give the longer instructions of the script only when an illustration is asked for.
