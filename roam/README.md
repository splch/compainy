# Compainy

In a private project, open **Settings → New here → Model provider**. Sign in to Claude, Codex, or Google AI Ultra with OAuth. Add **Compainy**, then select it in the composer.

Compainy prefers Claude for general work, Gemini for research, and Codex for reviews. Your thinking level caps each request. If the configured classifier is unavailable, Compainy uses local rules.

**Each connected plan may receive the chat and tool results.** If available, the OpenRouter classifier receives prompt excerpts and recent tool names. Both classification and reviews may cost extra.

After a successful `edit` or `write` at medium effort or above, a different provider checks the work. If the chat won't fit, the reviewer may receive only the request, answer, and edited paths. Reviewers are asked not to edit but still have tool access. If review fails, Compainy keeps the answer and skips fixes.
