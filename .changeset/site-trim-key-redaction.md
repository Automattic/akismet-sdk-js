---
'@automattic/akismet': patch
---

- Trailing slashes are trimmed from `site` in linear time, so a long run of slashes in a tenant's site URL cannot block the event loop.
- Error messages redact an API key that contains spaces or quotes in full, including its form-encoded spelling.
