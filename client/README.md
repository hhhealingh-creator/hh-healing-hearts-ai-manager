# HH AI Manager

Full-stack social media manager for **HH Healing Hearts Inc.**
*Touching Hearts. Transforming Lives. Restoring Hope.*

## Setup

1. `npm run install:all`
2. Copy `.env.example` → `.env` and fill credentials
3. `npm run dev` — server on `:4000`, client on `:5173`

## Production

`npm run build && npm start` — server serves the built client from `client/dist` on port `4000`.

## Roles

`admin | editor | viewer`. New sign-ups default to `editor` (see `handle_new_user`).