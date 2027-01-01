# SPEC-027: Designs and templates in the image editor

- Status: accepted by the owner on 2026-12-24, with every client able to make and export designs.
  Lots 1 to 6 are built; 7 is open. An administrator turns drawing on the server on or off in the
  media settings.
- Provenance: the owner wants "an editable file format of our own, distinct from pictures, with
  save on one side and export on the other", and templates that can be used again.
- Related: [SPEC-025](SPEC-025-release-0-13.md), `packages/image-model`

## Where we start

A picture made in the editor already keeps its layers: `media_assets.editor_state` holds the
document beside the flattened file. Three things are missing.

- Every save makes a new picture (`name-edited.png`). Work in progress fills the library.
- Nothing says that a picture can still be edited, and nothing can be started from again.
- A document points at the pictures it uses. When one is deleted, the layers are lost and only the
  flattened picture opens.

## Decision

A **design** is a document with a name, kept in its own table. ("Project" already names the place
where a team works in Postdot.) It is not a media asset: a post can
never attach it, and saving it again replaces it.

| Action         | Result                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------- |
| Save           | The design is updated in place, under a revision so that two people do not overwrite each other |
| Export         | A PNG or JPEG joins the library, or the post the editor was opened from                         |
| Download       | A `.postdot` file: the document and the pictures it uses, readable by another installation      |
| Use a template | A copy of the design opens. The template stays as it was                                        |

- A template is a design with a mark. Making one and undoing it is a single action.
- Opened from a post, the main button stays "Export": the person came for a picture. Saving the
  design is the second choice in the same menu.
- Pictures that keep an `editor_state` today still open with their layers. Nothing is migrated.
- A picture used by a design cannot be purged while the design exists. The library says which
  design uses it.
- The `.postdot` file is a ZIP archive with `document.json` and `images/`. Opening one is
  opening a file from a stranger: sizes, counts and types are limited before anything is decoded,
  and the document goes through `parseDocument`.

## Where it lives

Every client (owner, 2026-12-24, reversing the earlier limit to web and phone): Studio, the phone,
the assistant, the API, the CLI and MCP. What made the difference is a renderer on the server, so
that a design can be seen and exported where no screen is open.

- The document stays the only truth. A client without a screen changes the document; it never
  drives somebody's editor.
- The renderer is part of the Postdot image, not a second service. It loads when first used and an
  administrator can turn it off. Designs can still be edited without it, only not seen or exported
  from the server.
- An assistant that sees asks for a small picture. One that does not gets the place and size of each
  object.
- The archive of a workspace project carries designs; its import does not recreate them yet.

### The renderer, tried on 2026-12-24

`@napi-rs/canvas` (Skia) ran the painting code of the web editor as it is, with a few lines to stand
for the browser. One design with a filtered and grained photo, Latin and Arabic text, a shadow, a
softened shape, a pixelated area, an arrow and an SVG was drawn by the editor in Chromium and
without a browser: 0.4 % of the pixels differ by more than 12 %.

- 1200 × 900 in about 0.1 s, PNG included. The library takes 35 MB on disk.
- To settle while building: one source for the painting code shared with the web, the fonts to
  ship, both processor architectures of the image, limits on size and simultaneous work.
- A library loaded in the server keeps its memory. Drawing in a process that ends gives it back.

## Drawings and formats

- An SVG becomes a `vector` layer. `cleanSvg` keeps what draws and drops what acts: scripts,
  events, embedded pictures and pages, every address outside the drawing. The document is cleaned
  again each time it is read, on the server too.
- What the pen draws is a `path` layer: up to 1,000 points with their handles, in units of its own,
  so that sizing it changes only its box. Studio, the server and the phone trace it from the same
  function. An SVG that is added stays a `vector`: it is not taken apart into paths.
- HTML is not a format of the editor: a page needs a browser to be drawn.
- Pictures the library does not store, such as AVIF or BMP, are written again as WebP.

### Taking a drawing apart (trial, 2026-12-26)

Waits for the owner: a trial, not merged. A model that writes an SVG makes an illustration nobody can
change. `splitVector` turns a `vector` layer into the shapes, paths and texts it is made of, in named
groups, and it looks the same: tests compare the pixels before and after.

- `cleanSvg` still decides what enters: no script, no address outside the drawing. Taking apart only
  reads what it wrote, and each piece goes through it again.
- What no layer can show (a gradient, a hole, a mask, a dashed line) stays a `vector` of its own, as
  large as what it shows. It can be moved and sized, not recolored.
- A design holds 64 layers. Beyond, the smallest neighbors are joined into one drawing.
- A see-through drawing, or one with an effect, does not come apart: its look depends on being one.
- `split` in the changes of a design serves the API, the CLI, MCP and the assistant. Studio and the
  phone have one button, shown only when the drawing comes apart.
- `scripts/illustration-trial.ts` asks free models for illustrations and draws both states.

## Rights

Whoever reads the project opens its designs. An editor of the project keeps, renames and deletes
them. An API key needs `project:read` to open and `media:manage` to save.

## Order

1. Table, routes and rights; save, open, rename and delete on the web; the library shows designs
   apart from pictures.
2. Templates on the web (1 and 2 done on 2026-12-24).
3. The same on the phone (done on 2026-12-24).
4. The renderer on the server, then the API, the CLI, MCP and the assistant: change, see, export
   (done on 2026-12-24). One earlier version is kept, so that any change can be undone.
5. Export to SVG (done on 2026-12-24): drawn by the server, texts as outlines. A shadow or an effect
   stays a picture inside it.
6. Download and open a `.postdot` file (done on 2026-12-24): an archive with `design.json` and the
   pictures. Whoever opens it adds the pictures to their library under new ids.
7. The assistant beside the open editor (done on 2026-12-24): a message saves the design first and
   names it to the model. What the assistant saves is merged, layer by layer and field by field, with
   what the person changed meanwhile (`mergeDocuments`); on the same field the person wins.

## Done when

A design started on the web is continued on the phone, exported twice at two sizes, used as a
template, and carried to another installation in its file, with its pictures.
