# Client ↔ broker assignments: review (2026-12-10)

Source: `client` where `is_active_client`, and `client_broker` (active rows). **113 active clients; 10 have a broker assigned, 103 have none.**

Why it matters: `client_broker` drives who sees a client's site submits (`my_broker_client_ids()`, `restricted_visible_site_submit_ids()`), and for broker_lite (Greg) it is the *only* client access (`broker_lite_client_ids()`). Adding Greg to a client opens that client's site submits to him and lets him create site submits for it.

Evidence columns: deal teams on that client's non-lost deals created in the last 24 months, and who created its site submits in the last 12 months. "Suggested" = every broker named in that evidence (team labels split on "&").

## 1. Assigned today

| Client | Assigned | Deal teams (24 mo) | Site submits by (12 mo) | Note |
|---|---|---|---|---|
| 7-Eleven | Greg, Mike |  | Greg 67, Mike 62 |  |
| Barrio Burrito Bar | Arty, Mike | Mike & Arty 2 | Noree 3 |  |
| BWW - Dhwanish + Shamil | Arty, Mike | Mike & Arty 1 |  |  |
| BWW GO - Manish Patel | Arty, Mike | Mike & Arty 2 |  |  |
| Huey Magoo's - Matt Parmer | Arty, Mike | Mike & Arty 1, Mike 1 | Mike 2 |  |
| Huey Magoo's - Tom Scarborough | Arty, Mike |  |  |  |
| IV Nutrition - Patrick | Mike |  |  |  |
| Jeff's Bagel Run - Tarak & Krishna | Arty, Mike | Mike & Arty 3 | Arty 7 |  |
| Starbucks | Arty, Mike | Mike & Arty 67 |  |  |
| Test Client | Mike |  |  | test record — deactivate? |

## 2. No broker, activity suggests one (48)

| Client | Suggested | Deal teams (24 mo) | Site submits by (12 mo) |
|---|---|---|---|
| Back 9 Golf | **Mike, Greg** | Mike & Greg 2 |  |
| Barberitos - Azat | **Mike, Arty** | Mike & Arty 1 |  |
| Baum Realty | **Mike** | Mike 1 |  |
| Bodenvy | **Mike, Greg** | Mike & Greg 1 |  |
| BrixWorx Development | **Mike, Arty** | Mike & Arty 3 |  |
| BWW GO - Jigar | **Mike, Arty** | Mike & Arty 2 | Mike 1 |
| CabinetIQ | **Mike, Greg** | Mike & Greg 1 |  |
| Central Bark | **Mike, Greg** | Mike & Greg 1 |  |
| Cheeky Monkeys - Nicki Patel | **Mike, Arty** | Mike & Arty 2 | Arty 15 |
| Dumont Creamery & Cafe | **Mike, Greg** | Mike & Greg 1 |  |
| Ellianos Coffee Company | **Mike, Arty** | Mike & Arty 1 |  |
| Fast Signs | **Mike, Greg** | Mike & Greg 2 |  |
| Flutes and Dram | **Arty** |  | Arty 1 |
| Foxtail - CS Ventures | **Mike, Arty** | Mike & Arty 1 | Arty 8 |
| Foxtail - Harshil | **Mike, Arty** | no team 1, Mike & Arty 1 |  |
| Foxtail - Jax Group | **Arty** |  | Arty 1 |
| Foxtail - Kenneth Taylor | **Mike, Arty** | Mike & Arty 1 | Arty 17, Mike 1 |
| Foxtail Coffee | **Arty** |  | Arty 2 |
| FreshSlice Pizza | **Mike, Greg** | Mike & Greg 1 |  |
| FS8 - Cunningham | **Mike, Arty** | Mike & Arty 1 |  |
| FS8 - Nisreen | **Mike, Arty** | Mike & Arty 1 | Arty 1 |
| Fyzical - Joshua Backing | **Mike, Arty** | Mike & Arty 1 |  |
| Garners Natural Life | **Mike** |  | Mike 2 |
| Giggletown | **Mike, Arty** | Mike & Arty 2 |  |
| Hammer and Nails | **Mike, Greg** | Mike & Greg 3, no team 1 |  |
| Hawaiian Bros | **Mike, Arty** | Mike & Arty 9 | Arty 12 |
| Huey Magoo's - DADs Tenders | **Mike, Arty** | no team 1 | Arty 3, Mike 1 |
| Huey Magoo's - Knapp - SC | **Mike, Arty** | no team 2, Mike & Arty 1 | Arty 2 |
| Huey Magoo's - Mangesh | **Mike** | Mike 1 |  |
| Huey Magoo's - Nilay | **Mike, Arty** |  | Mike 8, Arty 3 |
| Jetset - Raj & Navina | **Mike, Arty** | Mike & Arty 2 | Arty 6 |
| Jimmy Johns - Amos | **Mike, Arty** | Mike & Arty 2 | Arty 4 |
| Jimmy Johns - Jabar Smith | **Mike, Arty** | Mike & Arty 1 | Arty 1, Mike 1 |
| Jimmy Johns - Randy Elias | **Mike, Arty** | Mike & Arty 2 | Arty 3 |
| Kiwi's Mulligan | **Arty** |  | Arty 9 |
| Lion Chaser Fitness | **Arty** | Arty 1 | Arty 10 |
| LVIV Croissants | **Mike, Greg** | Mike & Greg 1 |  |
| MacKenzie Retail, LLC | **Mike** | Mike 1 |  |
| NAI Red | **Mike** | Mike 1 |  |
| O'Leary Partners | **Mike, Arty** | Mike & Arty 1 |  |
| PJ's Coffee of New Orleans, LLC | **Mike, Greg** | Greg 1, Mike & Greg 1 |  |
| Poke House - Dean Wang | **Mike, Arty** | Mike & Arty 1 | Arty 10 |
| Potbelly - KTP | **Mike, Arty** | Mike & Arty 1 | Arty 19 |
| SportClips | **Mike, Greg** | Mike & Greg 2 |  |
| T-Mobile US, Inc. | **Mike, Greg** | no team 4, Mike & Greg 1 |  |
| The Yard Gym - Jay Patel | **Arty** | Arty 1 | Arty 8 |
| Vivid Group | **Arty** | no team 1 | Arty 6 |
| Wayback Burgers | **Mike, Greg** | Mike & Greg 1 |  |

## 3. No broker, no recent activity (55): assign, or mark inactive?

Botanical Sciences, Buffalo Wild Wings, Inc., BWW - Kuzminsky, BWW - Samir Patel, BWW - Zubair, BWW GO - Andy Patel - Columbia, SC, BWW GO - Mihir Patel - N GA, Cheeky Monkeys, Cornerstone Food Service Group, Crosland Development, Crumbl - KTP Investments, LLC, CSC Properties LLC, Dough Show, EMERGE NOW, LLC, FS8, FS8 - Veronica, Fyzical Therapy & Balance Centers, Gold's Gym, Golftec Enterprises LLC, Greenlane, Hounds Town USA, Huey Magoo's Chicken Tenders, IV Nutrition, Jeff's Bagel Run, Jimmy John's Franchise Inc, Jimmy Johns - Abdou, Jimmy Johns - Hans, Karma Developers, LLC, Landlord, Marah Lidey - Cafe Concept, Nationwise Commercial Realty Advisors, LLC, Nick N Moes, Orange Leaf, ORION Investment Real Estate, Pizza Factory, PJ's Coffee of New Orleans, LLC, Poke House, Popeyes - James Pollan, Prime IV - Cherokee - Ricky Patel, Quadra Commercial, Qualicare, Rangoni Firenze Shoes, Resolut RE, Rocky Mountain Chocolate Factory, Scenthound, Smalls - Rocky, Smalls Sliders - Corporate, Soccer 5, The Yard Gym, The Yard Gym - Texe, Tint World, Tint World - Shahid Ali, Walk-Ons - Port Royal Holdings, Willie's Chicken Shack, Your Pie

## Other things noticed

- "PJ's Coffee of New Orleans, LLC" appears twice as an active client (one with Greg / Mike & Greg deals, one with nothing): likely a duplicate.
- "Test Client" is marked active and assigned to Mike.
- Deals with no team ("no team") exist on several clients (BWW - Zubair, T-Mobile, Smalls Sliders, …). Under the deal-team rules those are visible only to admin/VA and to brokers with a commission split on them.
- Barrio Burrito Bar: site submits created by Noree (VA). VAs are not brokers, so not suggested.
