# AGENT: packages/post-look

- How each network draws, counts and cuts a post. The previews of Studio (`apps/web/src/providers`)
  and of the phone app read the same looks, so both show the same post.
- Data and pure functions only: no React, no DOM, no message. A surface draws a look its own way.
- Counting stays in the provider packages (`@postdot/<provider>/text`); limits come from the
  channel's profile. Never restate either here.
- Hermes runs it on phones: only the light `/text` entry of a provider package may be imported.
