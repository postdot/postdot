# @postdot/n8n-nodes-postdot

## Unreleased

### Minor Changes

- Add the **Postdot Trigger** webhook node to subscribe to project and publication events (`post.created`, `post.updated`, `publication.scheduled`, `publication.cancelled`, `publication.review_requested`, `publication.review_decided`, `publication.due`, `publication.published`, `publication.failed`, `publication.needs_review`) with automatic subscription lifecycle management and `x-postdot-signature` HMAC SHA-256 verification.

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
