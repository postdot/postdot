# Assistant provider checks

- Replayed OpenCode, Mistral and Meta replies locally. The connection check now explains billing,
  access and model errors. Studio and the app distinguish a daily limit from a temporary refusal,
  and keep the text when an answer reaches its output limit.
- OpenCode can lower the input and output limits or stop accepting pictures. A model listed without
  chat or tools cannot be added by typing its name.
- Checked the settings routes, the provider protocols, the conversation display and the upgrade
  with a saved connection on SQLite and PostgreSQL. No live provider account was used.
