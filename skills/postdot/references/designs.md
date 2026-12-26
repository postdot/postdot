# Make and change designs

A design is an editable picture: a page and its layers. People make them in the image editor
of Studio and on the phone; from Postdot 0.13 you can too. A post cannot attach a design. Export
it, then attach the media asset the export returns.

| To do this                                    | MCP                        | CLI               | HTTP, under `/api/projects/{projectId}/image-designs`   |
| --------------------------------------------- | -------------------------- | ----------------- | ------------------------------------------------------- |
| List designs and templates                    | `list_image_designs`       | `designs list`    | GET `/`                                                 |
| Read a page and its layers                    | `get_image_design`         | `designs get`     | GET `/{designId}`                                       |
| Begin one, empty or from a template           | `compose_image_design`     | `designs compose` | POST `/compose` with `name`, `changes`, optional `from` |
| Change layers or the page                     | `change_image_design`      | `designs change`  | POST `/{designId}/changes` with `revision`, `changes`   |
| Look at it                                    | `see_image_design`         | `designs see`     | GET `/{designId}/picture?edge=512`                      |
| Bring back the version before the last change | `undo_image_design_change` | `designs undo`    | POST `/{designId}/undo` with `revision`                 |
| Add it to the media library as a picture      | `export_image_design`      | `designs export`  | POST `/{designId}/export`                               |

The CLI also writes a drawing (`designs see --format svg`) and carries a design to another project or
installation with its pictures (`designs download`, then `designs open`).

Reading needs `project:read`; everything that writes needs `media:manage`.

## Changes

`changes` is a list, applied in order, all or none:

```json
[
    { "do": "page", "width": 1080, "height": 1350, "color": "#f4efe6" },
    {
        "do": "add",
        "layer": {
            "kind": "shape",
            "shape": "ellipse",
            "fill": "#e07a3f",
            "width": 300,
            "height": 300
        },
        "place": { "x": "center", "y": "top", "margin": 120 }
    },
    {
        "do": "add",
        "layer": {
            "kind": "text",
            "text": "Reading evening",
            "fontSize": 110,
            "weight": 700,
            "width": 900,
            "align": "center"
        },
        "place": { "x": "center", "y": "middle" }
    }
]
```

`do` is `page`, `add`, `set`, `place`, `remove`, `order`, `group`, `ungroup` or `split`. A layer is a
`text`, `image` (with the `assetId` of a ready image of the project), `shape`, `vector` (with its
`svg`), `path` (with its `points`, in page pixels), `blur` or `drawing` (with its `strokes`, in page
pixels). To make a drawing yourself, prefer a `vector`, or a `path` for a single line or area that
someone may want to change by hand: a `drawing` is what someone drew. The last layer is on top. A new page is 1080 × 1080 and white.

- Prefer `place` to guessed numbers: only the server knows how wide a text is. The answer says
  where every layer stands. Use those numbers to see what overlaps.
- Give a `name` to the layers and groups you make (`{ "do": "group", "ids": […], "name": "Header" }`):
  it is what the person reads in their list of layers. A group can hold other groups.
- To illustrate, write an SVG and add it as a `vector` with `"split": true`: it becomes shapes, paths
  and groups the person can change one by one. Use a `viewBox`, flat `#rrggbb` fills and a `g` with an
  `id` for each thing. A gradient, a mask or a hole stays a small drawing of its own. `split` with
  `ids` does it later.
- A text finds its own height. Give it a `width` to make it wrap.
- A `path` goes from point to point: `{ "x": 100, "y": 200, "in": null, "out": { "x": 0, "y": -80 } }`.
  `in` and `out` are the handles of a cubic Bézier curve, given from the point; without them the
  line is straight. `closed` joins the last point to the first. It takes a `fill`, a `stroke`, a
  `strokeWidth`, a `cap` (`round`, `butt`, `square`) and a `join` (`round`, `miter`).
- A wrong value is refused with what is accepted, and nothing is changed.

## Work well

- When the project has a template that fits, begin from it and change only its words and
  pictures. Its layers keep their ids. The template itself must stay as it is.
- Look at the result with a small picture when you can read images. Ask for a larger `edge` only
  to check fine text.
- Someone may have the design open. Send the revision you last read; on `image_design_changed`,
  read it again and apply your change to what is there now. Change what was asked and leave the
  rest as they made it.
- A `blur` layer does not protect private data. Cover it with a filled shape.
- `image_design_renderer_unavailable` means that this installation does not draw on the server,
  or is busy. Designs can still be changed; ask the person to look at and export them in Studio.
