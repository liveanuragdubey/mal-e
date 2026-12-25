# Mal-E

A plant-care app for city homes, where most plants live on a balcony and die of guesswork. The name reads like *maali*, the Hindi word for a gardener.

## What it does

- **My garden:** your plants by space (each balcony, each room), the ones you plan to buy, and your floor plan with plants placed on it.
- **Light:** each space gets a sunlight estimate from the direction it faces and the sun's path over your city through the year (`suncalc`).
- **Today:** a short list of care for the day: check the soil, water, feed, prune. Done, skip or log care whenever you like.
- **Guides:** plain care guides for 200 plants common in Indian homes, searchable in English and Hindi.
- **Photo help:** send a photo to name a plant or ask what is wrong with it. A server function sends it to an AI vision model (Gemini, with Claude as the other option).
- **Social and Shop:** a feed of plant posts and videos, and listings from nurseries, shops and neighbours, for an invite-only group.
- **Demo:** "Try the demo" shows a sample garden with no account and calls no server.
- **Privacy:** analytics only after consent, with an off switch, and nothing personal sent (`docs/analytics-events.md`).

The guides are general guidance for testing the app. Check anything that matters, such as whether a plant is safe for pets.

## How it was built

I am a product manager. I directed this build, and Claude Code (Anthropic's coding agent) wrote the code. My part:

- wrote the brief and answered a decision gate of twelve questions before any code: audience, scope, look, data, analytics and launch
- picked the look from three mock-ups and asked for a mix of them (`docs/mocks`)
- chose the model for each agent and kept the code inside a contract that the agents had to follow
- tested on my own phone, sent feedback as screenshots and voice notes, and decided each release

The agents worked through my vibe-app kit: a plan split into slices, builder agents per slice, an integrator that runs every test, and review rounds where separate agents tried to refute each finding. Commits carry Claude as co-author.

## Stack

React 19, TypeScript, Vite, React Router, Firebase (Auth, Firestore, Analytics), Zod, Tiptap, Vercel functions and Vitest.

## Run it

```
npm install
cp .env.example .env.local   # fill in your own Firebase web app settings
npm run dev
```

- `npm test` runs the unit and screen tests (about 1,500).
- `npm run typecheck` checks the types.
- `npm run test:rules` runs the Firestore rules tests. It needs Java 21 and the Firebase CLI; edit the Java path in `package.json` to match your machine.
- Photo help needs `GEMINI_API_KEY` (or an Anthropic key) on the server. Without one it answers with sample results.
- Plant photos come from Wikimedia Commons; credits and licences are in `src/catalog/photos/credits.json`.

## About this public copy

- The history covers the code only. Planning notes, agent briefs and details of the people who use it stay private, so commits that touched only those are left out.
- People, phone numbers and places in test data are made up.
- Firebase, analytics and hosting settings are placeholders. Bring your own.

## Licence

MIT for the code. The plant photos keep their own Creative Commons licences, listed in the credits file.
