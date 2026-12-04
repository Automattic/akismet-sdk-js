---
'@automattic/akismet': patch
---

- Trailing slashes are trimmed from `site` in linear time, so a long run of slashes inside a tenant's site URL cannot block the event loop.
- Errors redact the whole API key when it contains spaces, quotes, `&`, or other characters that form encoding escapes.
