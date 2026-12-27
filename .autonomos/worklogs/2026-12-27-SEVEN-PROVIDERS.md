# SEVEN-PROVIDERS: DeepSeek, Groq, Kimi, MiniMax, Vercel AI Gateway, xAI and Z.ai

- What and why: SPEC-019, section of the same name, with the terms read for each.
- Fixed on the way: the form said "Leave empty to use 32,000" for every service; it is true only of
  a server of one's own.
- Proof: `provider.test.ts` (address, key and user agent of each service and region, refusals as the
  services write them, lists), `settings.test.ts` and `assistant-connection-form.test.ts` (regions).
- Not tried: the real services with a key. Without one, each address answers with its own refusal.
