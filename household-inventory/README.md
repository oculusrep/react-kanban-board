# Household Inventory

Where everything in the house is, kept by talking to Claude or ChatGPT: *"I'm putting the rain jackets in the Camping box in the basement utility room."* *"Where are the passports?"*

Built on the same pattern as Wardrobe (one Cloudflare Worker, D1, R2, a hand-rolled stateless MCP server, one-tap photo upload links) but **completely separate**: its own Worker (`household-inventory`), database (`household`), photo bucket (`household-photos`), KV namespace (`household-oauth`) and secrets. Nothing here reads or writes Wardrobe.

```
Claude / ChatGPT ─► https://household-inventory.<you>.workers.dev/mcp     (MCP, OAuth: each person signs in as themselves)
phone browser    ─► https://household-inventory.<you>.workers.dev/        (browse the house, manage people)
                                     │
                           Worker ── D1  (users, locations, containers, items, photos, history)
                                  ├─ R2  (photos/…)
                                  └─ KV  (OAuth clients + hashed tokens)
```

## How it differs from Wardrobe: real logins

Wardrobe is one person with a secret token in the URL. Here two (later more) people share one house, so each person has **their own login** and connects Claude/ChatGPT with **OAuth**:

- The connector URL has no secret in it: `https://household-inventory.<you>.workers.dev/mcp`.
- When you add it, Claude/ChatGPT opens a sign-in page on your Worker. You enter **your** email and password and tap **Allow**.
- Every add, move, delete and photo is logged with **who** did it, **when**, and **from where** (Claude, ChatGPT, upload link).
- Turning someone's login off on the home page disconnects their connectors immediately.
- Roles: `adult` today. `child` exists in the schema so kids can get logins later (and, if you want, be limited to read-only later). Both roles can currently read and write.

OAuth is handled by Cloudflare's [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) (OAuth 2.1 + PKCE, Dynamic Client Registration for Claude, Client ID Metadata Documents for ChatGPT, RFC 9728 discovery). Tokens are stored hashed. Passwords are PBKDF2-SHA256 (100k iterations); five wrong passwords lock that login for 15 minutes.

## Data model

| | |
|---|---|
| **Location** | room + optional spot: "Left bedroom › closet attic", "Basement utility room" |
| **Container** | name + type (box, bin, tote, shelf, drawer, cabinet, bag…) at a location. A box's name is its label-maker label ("Camping", "International Travel"). No QR codes. |
| **Item** | name, notes, optional quantity; **either** in a container **or** loose at a location (enforced by a CHECK constraint) |
| **Photo** | optional, for an item, a container (the box, where it sits) or a location |
| **History** | every add / move / delete / photo: who, when, from where, from-place, to-place. Deletes are soft, so history of a thrown-out item survives. Moving a box shows up in the history of every item in it. |

Seed data (migration `0002_seed.sql`): **International Travel** box in **Left bedroom › closet attic** with neck pillows; **Camping** box in **Basement utility room** with rain jackets.

## MCP tools

| Tool | |
|---|---|
| `add_items` | Items into a container and/or loose at a location. Creates the container/location if new (a new container needs a location; if it's missing the tool says to ask). Same item already in the same place isn't duplicated. |
| `move_item` | One item to another container or location. Ambiguous names (two "batteries") return the candidates with where each is; `from` disambiguates ("the batteries in the garage"). |
| `move_container` | A whole box and everything in it. |
| `find_item` | Fuzzy search: plurals, typos, partial words, dropped spaces ("pasport", "rainjackets"). Returns container + location. |
| `list_container_contents` | What's in a box. |
| `list_location` | Containers (with contents) and loose items at a location; a bare room lists every spot in it; no argument = the whole house. |
| `item_history` | Who added/moved/deleted an item and when (Eastern time). No item = latest changes house-wide. |
| `delete_item` | Soft delete, logged. Marked destructive, so clients confirm. |
| `add_photo` | One-tap upload link (60 min, no sign-in, can only add photos to that one thing; the uploads are credited to whoever asked for the link). |
| `get_photos` | Returns stored photos as images. |

Names are matched forgivingly, so the model passes what you said ("the camping box", "utility room") without looking up ids. Every write returns a one-sentence `summary` written to be read back aloud.

**Voice.** The server instructions tell the model to act on adds and moves without asking for confirmation and answer in one short sentence, and to ask only when a name is ambiguous or a new box has no location. Works the same in Claude's and ChatGPT's voice modes as long as the connector is enabled in that chat.

---

## Deploy (about 15 minutes, once)

This project is self-contained: it's meant to live in **its own GitHub repo** (e.g. `oculusrep/household`) so the deploy workflow in `.github/workflows/` runs. Copy this folder to the root of that repo.

### 1. Cloudflare

You already have a `workers.dev` subdomain and R2 enabled from Wardrobe. You need an API token that can also manage **KV**:

**My Profile → API Tokens → Create Token** → "Edit Cloudflare Workers" template, and add Account-level permissions **D1 → Edit**, **Workers R2 Storage → Edit**, **Workers KV Storage → Edit**. (Or edit Wardrobe's token to add *Workers KV Storage: Edit*; a separate token is cleaner.)

### 2. Make a setup code

20+ random characters (let your password manager generate one). It's used once, to create the first login, and only works while the household has no logins.

### 3. GitHub secrets (repo → Settings → Secrets and variables → Actions)

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | token from step 1 |
| `CLOUDFLARE_ACCOUNT_ID` | same account ID as Wardrobe |
| `HOUSEHOLD_SETUP_TOKEN` | setup code from step 2 |

### 4. Run it

**Actions → Deploy household inventory → Run workflow.** It creates the D1 database, KV namespace and R2 bucket if missing, applies migrations (including the seed data), deploys, and sets the secret. The run summary shows the URLs. It also runs on every push to `main`.

### 5. Create the logins

1. Open `https://household-inventory.<subdomain>.workers.dev/setup`, enter the setup code, your name, email and a password. You're the household admin.
2. On the home page under **People**, add your wife: name, email, a temporary password, role `adult`. She signs in at `/` and changes it under **Change my password**.
3. Later, kids: same form, role `child`.

## Connect Claude and ChatGPT (each person, on their own account)

**Claude** (claude.ai, then it's on mobile too): **Settings → Connectors → Add custom connector** → Name `Household`, URL `https://household-inventory.<subdomain>.workers.dev/mcp` → **Add** → **Connect** → sign in with *your* email/password → **Allow**. Leave the OAuth Client ID/Secret fields empty.

**ChatGPT**: **Settings → Apps & Connectors → Advanced settings → Developer mode** on → **Create** → Name `Household`, MCP Server URL as above, Authentication **OAuth** → **Create** → sign in → **Allow**. Write actions require Developer mode (plan-dependent).

You stay connected while you use it; after 90 days unused you sign in again.

## Things to say

- "I'm putting the rain jackets in the Camping box in the basement utility room."
- "Add the passports and the travel adapters to a new Documents bin in the left bedroom dresser."
- "Where are the neck pillows?" / "Where's the passport?"
- "I moved the Camping box to the garage."
- "What's in the International Travel box?" / "What's in the basement utility room?"
- "Who moved the headlamps, and when?"
- "We threw out the old snow shovel."
- "Here's a photo of the Camping box on the shelf." (it gives you an upload link)

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars        # HOUSEHOLD_SETUP_TOKEN
npm run db:migrate:local
npm run dev                           # http://localhost:8787
npm test                              # end-to-end: OAuth sign-in for two people + every tool
npm run typecheck
```

`npm test` runs against a fresh local database or one it set up before (`rm -rf .wrangler/state && npm run db:migrate:local` to reset).

## Notes

- **Cost**: same free tiers as Wardrobe (Workers, D1, KV free; R2 is the one that can bill, photos are shrunk on the phone to ≤1600 px JPEG).
- **One house** only by design. Adding another property later means a `household_id` on locations (and a migration), not a rewrite.
- **Not built** (ask if wanted): renaming items/boxes, editing notes after the fact, boxes inside boxes, read-only kid accounts, restoring a deleted item.
