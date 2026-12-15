# Site submit visibility: from client-based to team-based (plan, 2026-12-10)

Status: **plan, nothing applied.** Branch `claude/site-submit-teams`.

## The rule
`site_submit.deal_team_id` (new). A non-admin, non-VA user sees a site submit when ANY of:
1. its team is one of theirs (`my_deal_team_ids()`: a team label containing their first name, so "Mike & Greg" counts for Greg);
2. its linked deal is visible to them (`visible_deal_ids()`: their team's deals, plus deals with no team where they hold a commission split);
3. they created it.

AND, as today, if it is linked to a deal, that deal must be visible to them. This keeps one team from seeing another team's deal through a shared site submit. If you'd rather "created by me" always wins, that's a one-line change.

Client assignment grants no access anywhere. `client.default_team_id` (new) only prefills the team on new site submits. That field can be edited, but only to teams the user is on (admin and VA: any team).

## Where the client rule is used today, and what replaces it
| Where | Today | After |
|---|---|---|
| `site_submit` SELECT / UPDATE / DELETE policies | `my_broker_client_ids()` | team rule above |
| `site_submit_broker_lite_insert` policy | client in `broker_lite_client_ids()` | `deal_team_id` is one of his teams |
| `restricted_visible_site_submit_ids()`, `site_submit_visible_to()` | client branch | team branch |
| `set_portal_file_visibility()`, `dropbox_mapping_select_scoped` | pass `my_broker_client_ids()` | pass team scope |
| `site_submit_team_cc()` (the CC-Arty rule) | Arty CC'd if he's a broker on the client | Arty CC'd if the site submit's team (or its deal's team) includes him |
| `property_broker_lite_in_scope()`, `property_linked_outside()` (property edit/delete, Override) | "his clients" counts as his | team rule only |
| `create_site_submit_here()` | broker_lite: client must be his | takes `p_deal_team_id` (default: client default team, else own team); must be one of the caller's teams |
| `note_client_scope()` (broker_lite: client-linked notes) | his clients | clients on which he can see at least one site submit or deal |
| `user_has_seven_eleven_access()` / `useSevenElevenAccess` (7-Eleven map layer) | permission OR broker on 7-Eleven | permission only. Greg gets `can_view_7eleven_layer` on his user record in the same migration so he keeps the layer. |
| `useBrokerLiteAccess` (map layers: show site-submit tools) | has a client_broker row | is on any deal team |
| Edge fns `send-portal-comment-alert`, `send-portal-digest` (who gets the client-portal emails / CC) | client_broker users | users on the client's default team |
| MCP tools (`find_site_submit`, `get_site_submit`…) | run under the user's RLS | no code change; they follow RLS |
| UI: Client page "Brokers" section (`ClientBrokersSection`) | edit client_broker | replaced by a **Default team** dropdown |
| UI: site submit slideout, "Create Site Submit Here" pop-up | no team | **Team** dropdown, prefilled from the client's default team |

The `client_broker` table is kept read-only for now, so it is there for rollback. Dropping it can be a later migration.

New guard: changing a site submit's team to a team you're not on is refused (trigger), except for admin and VA.

## Backfill: site submits (3,504 rows)
**A. As specified:** linked deal's team, else the creator's own team.
| Team | Rows |
|---|---|
| Arty | 2,398 |
| Mike | 876 |
| Mike & Arty | 141 |
| Greg | 67 |
| **Can't decide** | **15**: created by Noree (VA, no team of her own): 11 Hawaiian Bros (Nov 2025), 3 Barrio Burrito Bar (Sep 2026), 1 Jeff's Bagel Run (Nov 2025) |

Consequence of A: shared accounts split by creator. **Arty loses 57 Starbucks site submits** that Mike created (team "Mike"), and **Greg loses 67 7-Eleven site submits** that Mike created. The same happens across Huey Magoo's, Jimmy Johns and others.

**B. Recommended:** linked deal's team, else **the client's default team if it includes the creator**, else the creator's own team, else the client's default team.
| Team | Rows |
|---|---|
| Mike & Arty | 1,763 |
| Arty | 1,123 |
| Mike | 477 |
| Mike & Greg | 134 |
| Can't decide | 0 |

Under B, Starbucks becomes all "Mike & Arty" (Arty keeps Mike's 57), 7-Eleven becomes all "Mike & Greg" (Greg keeps Mike's 67), and Noree's 15 take their client's default team (Mike & Arty).

Both options leave Mike (admin) and Noree (VA) seeing everything. Their counts don't change.

## Backfill: client default team (113 active clients)
Rule:
1. If the client's active brokers match a team exactly ("Mike & Arty", "Mike & Greg", "Mike"), use that team.
2. Otherwise, use the most common team on the client's non-lost deals from the last 24 months.
3. Otherwise, use the own team of whoever created most of its site submits in the last 12 months.
4. Otherwise, leave it blank.

| Client | Proposed default team | Basis | Brokers today | Deal teams (24 mo) | Site submits by (12 mo) |
|---|---|---|---|---|---|
| 7-Eleven | **Mike & Greg** | brokers | Mike & Greg |  | Greg 67, Mike 62 |
| Barrio Burrito Bar | **Mike & Arty** | brokers | Mike & Arty | Mike & Arty 2 |  |
| BWW - Dhwanish + Shamil | **Mike & Arty** | brokers | Mike & Arty | Mike & Arty 1 |  |
| BWW GO - Manish Patel | **Mike & Arty** | brokers | Mike & Arty | Mike & Arty 2 |  |
| Huey Magoo's - Matt Parmer | **Mike & Arty** | brokers | Mike & Arty | Mike 1, Mike & Arty 1 | Mike 2 |
| Huey Magoo's - Tom Scarborough | **Mike & Arty** | brokers | Mike & Arty |  |  |
| IV Nutrition - Patrick | **Mike** | brokers | Mike |  |  |
| Jeff's Bagel Run - Tarak & Krishna | **Mike & Arty** | brokers | Mike & Arty | Mike & Arty 3 | Arty 7 |
| Starbucks | **Mike & Arty** | brokers | Mike & Arty | Mike & Arty 67 |  |
| Test Client | **Mike** | brokers | Mike |  |  |
| Back 9 Golf | **Mike & Greg** | deal teams |  | Mike & Greg 2 |  |
| Barberitos - Azat | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| Baum Realty | **Mike** | deal teams |  | Mike 1 |  |
| Bodenvy | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| BrixWorx Development | **Mike & Arty** | deal teams |  | Mike & Arty 3 |  |
| BWW GO - Jigar | **Mike & Arty** | deal teams |  | Mike & Arty 2 | Mike 1 |
| CabinetIQ | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| Central Bark | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| Cheeky Monkeys - Nicki Patel | **Mike & Arty** | deal teams |  | Mike & Arty 2 | Arty 15 |
| Dumont Creamery & Cafe | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| Ellianos Coffee Company | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| Fast Signs | **Mike & Greg** | deal teams |  | Mike & Greg 2 |  |
| Foxtail - CS Ventures | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 8 |
| Foxtail - Harshil | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| Foxtail - Kenneth Taylor | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 17, Mike 1 |
| FreshSlice Pizza | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| FS8 - Cunningham | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| FS8 - Nisreen | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 1 |
| Fyzical - Joshua Backing | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| Giggletown | **Mike & Arty** | deal teams |  | Mike & Arty 2 |  |
| Hammer and Nails | **Mike & Greg** | deal teams |  | Mike & Greg 3 |  |
| Hawaiian Bros | **Mike & Arty** | deal teams |  | Mike & Arty 9 | Arty 12 |
| Huey Magoo's - Knapp - SC | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 2 |
| Huey Magoo's - Mangesh | **Mike** | deal teams |  | Mike 1 |  |
| Jetset - Raj & Navina | **Mike & Arty** | deal teams |  | Mike & Arty 2 | Arty 6 |
| Jimmy Johns - Amos | **Mike & Arty** | deal teams |  | Mike & Arty 2 | Arty 4 |
| Jimmy Johns - Jabar Smith | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 1, Mike 1 |
| Jimmy Johns - Randy Elias | **Mike & Arty** | deal teams |  | Mike & Arty 2 | Arty 3 |
| Lion Chaser Fitness | **Arty** | deal teams |  | Arty 1 | Arty 10 |
| LVIV Croissants | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| MacKenzie Retail, LLC | **Mike** | deal teams |  | Mike 1 |  |
| NAI Red | **Mike** | deal teams |  | Mike 1 |  |
| O'Leary Partners | **Mike & Arty** | deal teams |  | Mike & Arty 1 |  |
| PJ's Coffee of New Orleans, LLC | **Greg** | deal teams |  | Greg 1, Mike & Greg 1 |  |
| Poke House - Dean Wang | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 10 |
| Potbelly - KTP | **Mike & Arty** | deal teams |  | Mike & Arty 1 | Arty 19 |
| SportClips | **Mike & Greg** | deal teams |  | Mike & Greg 2 |  |
| T-Mobile US, Inc. | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| The Yard Gym - Jay Patel | **Arty** | deal teams |  | Arty 1 | Arty 8 |
| Wayback Burgers | **Mike & Greg** | deal teams |  | Mike & Greg 1 |  |
| Flutes and Dram | **Arty** | site submit creator |  |  | Arty 1 |
| Foxtail - Jax Group | **Arty** | site submit creator |  |  | Arty 1 |
| Foxtail Coffee | **Arty** | site submit creator |  |  | Arty 2 |
| Garners Natural Life | **Mike** | site submit creator |  |  | Mike 2 |
| Huey Magoo's - DADs Tenders | **Arty** | site submit creator |  |  | Arty 3, Mike 1 |
| Huey Magoo's - Nilay | **Mike** | site submit creator |  |  | Mike 8, Arty 3 |
| Kiwi's Mulligan | **Arty** | site submit creator |  |  | Arty 9 |
| Vivid Group | **Arty** | site submit creator |  |  | Arty 6 |

**Left blank (55): no brokers, no team deals, no recent site submits.** New site submits for these start with the creator's own team.

Botanical Sciences, Buffalo Wild Wings, Inc., BWW - Kuzminsky, BWW - Samir Patel, BWW - Zubair, BWW GO - Andy Patel - Columbia, SC, BWW GO - Mihir Patel - N GA, Cheeky Monkeys, Cornerstone Food Service Group, Crosland Development, Crumbl - KTP Investments, LLC, CSC Properties LLC, Dough Show, EMERGE NOW, LLC, FS8, FS8 - Veronica, Fyzical Therapy & Balance Centers, Gold's Gym, Golftec Enterprises LLC, Greenlane, Hounds Town USA, Huey Magoo's Chicken Tenders, IV Nutrition, Jeff's Bagel Run, Jimmy John's Franchise Inc, Jimmy Johns - Abdou, Jimmy Johns - Hans, Karma Developers, LLC, Landlord, Marah Lidey - Cafe Concept, Nationwise Commercial Realty Advisors, LLC, Nick N Moes, Orange Leaf, ORION Investment Real Estate, Pizza Factory, PJ's Coffee of New Orleans, LLC, Poke House, Popeyes - James Pollan, Prime IV - Cherokee - Ricky Patel, Quadra Commercial, Qualicare, Rangoni Firenze Shoes, Resolut RE, Rocky Mountain Chocolate Factory, Scenthound, Smalls - Rocky, Smalls Sliders - Corporate, Soccer 5, The Yard Gym, The Yard Gym - Texe, Tint World, Tint World - Shahid Ali, Walk-Ons - Port Royal Holdings, Willie's Chicken Shack, Your Pie

## To check in the list
- **PJ's Coffee of New Orleans, LLC** is in the client table twice. One copy proposes "Greg" (deals: Greg 1, Mike & Greg 1); the other is blank.
- **Test Client** is marked active and proposes "Mike".
- **Huey Magoo's - Nilay** proposes "Mike" (site submits: Mike 8, Arty 3) and **Huey Magoo's - DADs Tenders** proposes "Arty". Both have no team deals, so these come from site-submit creators only.

## Tests (rolled back) once built
- Arty can't see a BrixWorx site submit on team "Mike".
- Greg can't see a 7-Eleven site submit on "Mike" or "Mike & Arty", but still sees one he created.
- Mike's total visible count is the same before and after.
- Plus the existing property and Override suites, re-run.

## Build status (2026-12-15, branch `claude/site-submit-teams`, NOT applied)

Migration `20261215090000_site_submit_team_visibility.sql` + rollback `supabase/rollbacks/20261215090000_site_submit_team_visibility_down.sql`.

Round-trip results (rolled back):
- Client default teams: 59 (the approved 58 + "BWW GO - Mitesh Patel" → Mike & Arty, a new client whose brokers are Mike & Arty).
- Site submits by team (option B): Mike & Arty 1,770 · Arty 1,128 · Mike 477 · Mike & Greg 134 · undecided 0 (3,509 total).
- Visible counts before → after: Mike 3,509 → 3,509 · Arty 2,672 → 2,883 · Greg 134 → 134.
- Tests pass: Arty can't see BrixWorx on "Mike"; Greg can't see 7-Eleven on "Mike" or "Mike & Arty"; Greg sees what he created and 7-Eleven on "Mike & Greg"; picking a team you aren't on is refused.

App changes: team picker in the site submit slideout and the Create Site Submit Here pop-up; client "Default team" dropdown replaces "Brokers on this Account" (ClientBrokersSection removed); broker_lite site-submit tools check deal-team membership; portal comment alerts and digest CCs go to the site submit's team (else the client's default team) via `deal_team_member_user_ids()`.

Notes:
- Greg keeps the 7-Eleven map layer through `can_view_7eleven_layer` (it came from client_broker before). The rollback does not remove that flag.
- `client_broker` stays as a read-only table (writes revoked) for rollback and history.
- Order: apply the migration before merging; the slideout selects `deal_team_id`. Deploy `send-portal-comment-alert` and `send-portal-digest` after applying.
