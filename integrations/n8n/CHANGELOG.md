# @postdot/n8n-nodes-postdot

## 0.1.1

### Patch Changes

- 9aa6c8a: Say "installation" instead of "instance" in the CLI package description and in the n8n
  credential's Base URL help text. Commands, options and credential fields are unchanged.

## 0.1.0

### Minor Changes

- 79c3e35: Add Postdot Trigger. Start workflows from signed project events using a webhook that
  the node creates on activation and removes on deactivation. Requires Postdot alpha.10 or later.

### Patch Changes

- 8e8783d: Describe the packages under Postdot's 0.x stability rules instead of as alpha software, and
  link the stability page from the CLI README.
- 7b7f1dd: Align public packages and validate npm trusted publishing via OIDC.
- d2e0e0b: Update the Postdot node icon to the new flat two-tone Postdot mark.
- ec94852: Rewrite the package guide around installation, API credentials and creating a first Postdot draft. Explain supported operations and the importable example, and remove repository maintenance instructions from the user guide.
- 76311ec: Improve package introductions, setup links and README navigation. Keep CLI connection
  and first-draft instructions ahead of optional shell completion setup.
- 3ec4a70: Offer the `post.deleted`, `post.restored` and `publication.removed` events in **Postdot Trigger**.
  They need a Postdot 0.1.0-alpha.15 server.

## 0.1.0-alpha.6

### Patch Changes

- d2e0e0b: Update the Postdot node icon to the new flat two-tone Postdot mark.
- 3ec4a70: Offer the `post.deleted`, `post.restored` and `publication.removed` events in **Postdot Trigger**.
  They need a Postdot 0.1.0-alpha.15 server.

## 0.1.0-alpha.5

### Minor Changes

- 79c3e35: Add Postdot Trigger. Start workflows from signed project events using a webhook that
  the node creates on activation and removes on deactivation. Requires Postdot alpha.10 or later.

## 0.1.0-alpha.4

### Patch Changes

- 76311ec: Improve package introductions, setup links and README navigation. Keep CLI connection
  and first-draft instructions ahead of optional shell completion setup.

## 0.1.0-alpha.3

### Patch Changes

- 7b7f1dd: Align public packages and validate npm trusted publishing via OIDC.

## 0.1.0-alpha.2

### Patch Changes

- ec94852: Rewrite the package guide around installation, API credentials and creating a first Postdot draft. Explain supported operations and the importable example, and remove repository maintenance instructions from the user guide.
