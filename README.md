# NYANSATEK Transport

Seat booking on a seat map, tickets, refunds, trips, printed passenger manifests, routes and vehicles.
Served at https://webstar-7.github.io/transport/ and sold through https://nyansatek.systems/product-transport.html (GH₵200/month, GH₵2,000/year).

- **Live edition** (default): owners sign in with their email, staff with a username the owner creates in Settings › Users.
  Roles: Station manager (routes, fares, vehicles) and Ticket clerk. A seat can hold only one valid ticket: the database index biz_ticket_seat_idx refuses a second one, even from a clerk who sold it offline.
  Data lives in the shared business-apps backend in the nyansatek-misc Supabase project (`public.biz_*`), with a copy on the device for offline use.
- **Demo** (`#demo`): the sample business, stored only in the browser. The Template Apps tile in Resources opens this.

`cloud.js` is the sign-in, sync and offline layer shared by all the business apps (the copy in the accounts repo is the original).
