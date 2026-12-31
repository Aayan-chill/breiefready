# BriefReady

Turns a client's vague message into a brief that both sides have agreed to. Built by Bob the Builder for MeetAndHack.

1. **Sort.** Paste the message. Each point becomes Confirmed, Unclear or Missing, beside the client's own words.
2. **Ask.** The client opens a link, with no login, and answers short questions.
3. **Agree.** Both sides agree to the same version. It is locked with the date and time.
4. **Follow.** The order moves through Agreed, In progress, Delivered and Accepted. Only the client can accept.

## How it is built

| Part | Choice |
| --- | --- |
| Pages | React and TypeScript, built with Vite (`src/`) |
| Server code | Cloudflare Pages Functions (`functions/`, `server/`) |
| Database | Cloudflare D1 (`migrations/`) |
| AI | GLM-4.7-Flash on Cloudflare Workers AI, with Gemma 4 26B as backup (`server/ai.ts`) |

The AI only suggests. `shared/rules.ts` then decides, in plain code:

- **Quote rule:** a Confirmed or Unclear point needs words that are really in the client's message or answer.
- **Vague-word rule:** wording such as "maybe", "ASAP" or "modern" blocks Confirmed, even if the AI cut the quote short.
- **Missing-topic rule:** deliverables, content, deadline, budget, rounds of changes and what counts as finished are always listed.

If both models fail, `shared/basic-sort.ts` sorts the message by copying the client's own sentences, and the page says so. The database itself refuses changes to the original message and to locked versions.

## Run it

```
npm install
npm run db:local     # create the local database
npm run dev          # http://localhost:8788 (the AI needs a Cloudflare login)
npm test             # rule tests
node tests/flow.mjs http://localhost:8788    # the full journey, both sides
node tests/eval.mjs https://your-site        # 20 test messages with expected answers
```

There are no keys in this repository. The database and AI are connected in `wrangler.toml`.
