# Profile Read

Paste the lines of a dating profile and see which ones say something and which are filler. Each line is dealt like a blackjack card: **+1** when it is specific, **−1** when thousands of profiles say it, **0** in between. The count calls the profile **HIT**, **STAND** or **BUST**.

Reading your own profile? Choose **Mine**, and it lists your weakest lines with suggestions. Rewrite them, read it again, and see whether the count went up.

[Open the app](https://trait-evaluator.vercel.app) or [try the demo](https://trait-evaluator.vercel.app/demo), which needs no typing.

## What it does

- Reads typed lines, or a cropped screenshot that you check before it is counted
- Suggests a stronger version of each line
- Deals a daily hand at `/play`: five made-up lines, the same for everyone that day. Call each one, see why, keep a streak and share the score
- Saves profiles in your browser, compares two, and exports a table as an image
- Makes short links that expire and that you can take back
- Syncs between devices with a recovery code, and installs on a phone

When the AI service cannot answer, simple rules read the lines instead and the result says so. Screenshots need the AI service.

## Run it

Needs Node 20 or newer.

```bash
npm install
npm start        # http://localhost:3000, no accounts or keys needed
npm test         # unit and API tests
npm run smoke    # checks the pages and API of the running server
```

## Settings

All are optional. Without them the app reads by rules and keeps everything in the browser. See `.env.example`.

| Name | Turns on |
| --- | --- |
| `XAI_API_KEY` or `AI_GATEWAY_API_KEY` | AI reading and screenshots. On Vercel, AI Gateway can also work without a key |
| `AI_MODEL` | A different model from the default |
| `GITHUB_TOKEN` and `DATA_REPO` | Short links, sync and usage counts |
| `CLERK_PUBLISHABLE_KEY` | A sign-in button |
| `ADMIN_SECRET` | The usage numbers at `/admin` |

## Privacy

- **`DATA_REPO` must be a private repository.** Synced profiles and shared links are saved there as files. Deleting one removes the file, but the repository's history still holds it.
- `GITHUB_TOKEN` should be a fine-grained token that can write only to that repository.
- A recovery code gives full access to someone's synced profiles. It is sent only in a request header and never appears in shared links.
- Lines and screenshots go to the AI service to be read. The server does not save them. Usage counts hold no profile text.
- The AI is told to judge writing and setting, never a person's looks, age, race, height, job, faith or health.

## Code

| Path | Holds |
| --- | --- |
| `public/` | The pages, and their scripts in `public/js/` |
| `public/js/hilo.js` | Counting, verdicts and feedback |
| `public/js/play.js`, `play-lines.js` | The daily hand and its lines |
| `public/js/local-score.js` | The rule-based reader |
| `api/` | Vercel functions; shared code in `api/_lib/` |
| `api/_lib/prompts.js` | The AI prompts and request checks |
| `scripts/dev.mjs` | The local server |

Vercel deploys `main`. After a deploy, `npm run smoke:live` checks the live site.
