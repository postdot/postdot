# SPEC-027: Designs and templates in the image editor

- Status: proposed. The owner asked for the feature on 2026-12-24; the `.postdot` name and the
  order of the lots were put to them and are not answered yet.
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

Web and phone. The server stores and checks designs, because both clients share them. The CLI and
MCP do not offer them: the owner keeps the editor out of these. The archive of a workspace project
carries them; its import does not recreate them yet.

## Rights

Whoever reads the project opens its designs. An editor of the project keeps, renames and deletes
them. An API key needs `project:read` to open and `media:manage` to save.

## Order

1. Table, routes and rights (done); save, open, rename and delete on the web; the library shows designs
   apart from pictures.
2. Templates.
3. The same on the phone.
4. Download and open a `.postdot` file.

## Done when

A design started on the web is continued on the phone, exported twice at two sizes, used as a
template, and carried to another installation in its file, with its pictures.
