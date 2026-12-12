# Every Firestore query the slices make

The emulator runs any valid query without an index, so the rules suite cannot show a missing index; the live
project refuses those queries. `node tests-rules/indexes.check.mjs` reads this table and firestore.indexes.json
and fails on any row that needs an index the file does not declare.

How to read a row:
- scope: `collection` for one collection (a path such as `users/{uid}/events` is the collection group `events`
  with scope COLLECTION), `group` for a collection-group query (`Store.listGroup`).
- filters: `field op` pairs separated by `;`. Values are left out.
- order: `field asc|desc`, or `-`.
- index: the composite index the row uses, as `field ASC|DESC, ...`, or `-` when single-field indexes serve it.
  The check computes whether a composite is needed (an order or range field next to any other field) and fails
  when one is needed and the cell says `-`, or when the cell names an index the file does not have.
  A group row on one field needs a COLLECTION_GROUP field override in `fieldOverrides`.
- Rules: queries on posts, comments and listings must filter `hidden == false` (or the caller's own `by` or
  `seller`); queries on anything owned must filter the owner field on the caller's uid.

| slice | scope | collection | filters | order | limit | index |
|---|---|---|---|---|---|---|
| s23 feed | collection | posts | hidden == | createdAt desc | 10, after | hidden ASC, createdAt DESC |
| s21 delete, export | collection | posts | by == | - | - | - |
| s24 my posts | collection | posts | by == | createdAt desc | - | by ASC, createdAt DESC |
| s23 comments sheet | collection | comments | hidden == | createdAt asc | - | hidden ASC, createdAt ASC |
| s23 comment count | collection | comments | hidden == | - | - | - |
| s21 delete (comments under own post) | collection | comments | - | - | - | - |
| s23 like count | collection | likes | - | - | - | - |
| s21 delete, export | group | likes | by == | - | - | - |
| s21 delete, export | group | comments | by == | - | - | - |
| s25 shop | collection | listings | hidden ==; status == | createdAt desc | - | hidden ASC, status ASC, createdAt DESC |
| s25 shop, city | collection | listings | hidden ==; status ==; cityId == | createdAt desc | - | hidden ASC, status ASC, cityId ASC, createdAt DESC |
| s25 shop, category | collection | listings | hidden ==; status ==; category == | createdAt desc | - | hidden ASC, status ASC, category ASC, createdAt DESC |
| s25 shop, city and category | collection | listings | hidden ==; status ==; cityId ==; category == | createdAt desc | - | hidden ASC, status ASC, cityId ASC, category ASC, createdAt DESC |
| s26 my listings | collection | listings | seller == | createdAt desc | - | seller ASC, createdAt DESC |
| s21 delete | collection | listings | seller == | - | - | - |
| s26 enquiries (seller) | collection | enquiries | seller == | at desc | - | seller ASC, at DESC |
| s25, s21 enquiries (buyer) | collection | enquiries | buyer == | at desc | - | buyer ASC, at DESC |
| s27 referrals (referrer) | collection | enquiries | ref.by == | at desc | - | ref.by ASC, at DESC |
| s27 referrals | collection | taps | author == | at desc | - | author ASC, at DESC |
| s21 delete | collection | taps | by == | - | - | - |
| s20 requests | collection | plantRequests | status == | createdAt desc | - | status ASC, createdAt DESC |
| s20 requests, all | collection | plantRequests | - | createdAt desc | - | - |
| s10 my requests | collection | plantRequests | by == | createdAt desc | - | by ASC, createdAt DESC |
| s10, s21 my requests | collection | plantRequests | by == | - | - | - |
| s20 reports | collection | reports | status == | createdAt desc | - | status ASC, createdAt DESC |
| s21 delete | collection | reports | by == | - | - | - |
| s09 plant log | collection | events | plantId == | at desc | 60 | plantId ASC, at DESC |
| s15 plant health | collection | health | plantId == | at desc | - | plantId ASC, at DESC |
| s15 plant health (today) | collection | health | plantId == | - | - | - |
| s15 last results | collection | health | - | at desc | 5 | - |
| s12 plants of a space | collection | plants | spaceId == | - | - | - |
| s16 plan | collection | plants | status == | - | - | - |
| s12 light photos of a space | collection | observations | spaceId == | - | - | - |
| s32 photo slots (count) | collection | photos | owner == | - | - | - |
| s32 photo slots (count) | collection | photos | owner ==; id in | - | - | owner ASC, id ASC |
| s21 delete | collection | photos | owner == | - | - | - |
| s20 counts | collection | stats | - | - | - | - |
| s20 counts | collection | members | - | - | - | - |
| s20 cleanup, s21 delete | collection | days | - | - | - | - |
| s39 cleanup (count after a day id) | collection | days | - | - | - | - |
| s39 cleanup (members with their uid) | collection | members | - | - | - | - |
| s39 clear closed reports | collection | reports | status == | - | - | - |
| s44 cleanup (markers of deleted accounts) | collection | left | - | - | - | - |
| s53 referral cleanup | collection | enquiries | at <= | - | - | - |
| s53 referral cleanup | collection | taps | at <= | - | - | - |
| s61 export, delete (own feedback) | collection | feedback | senderUid == | - | - | - |
| s61 feedback inbox (admin) | collection | feedback | - | sentAt desc | limit + 1 | - |

Notes:
- `owner == ; id in` needs no composite (Firestore merges equality filters), but s32's brief asks for it to be
  declared, so it is.
- The comments sheet and the comment count must filter `hidden == false`: the rules refuse a comments query
  that could return a hidden comment by someone else (the post's author may list them all, for Delete).
- s39's cleanup counts `meters/{uid}/days` with `startAfter` on the document id (the Store's `after` without
  `orderBy`); Firestore orders by `__name__` on its own, so no index is needed.
- s44's cleanup lists the whole `left` collection (admin only, one small document per deleted account) and
  deletes `meters/{uid}/days/{day}` for each past marker: plain gets and deletes, no index.
- s53's cleanup (admin only) lists enquiries and taps with one range filter, `at <=` 366 days back. The rules
  let the admin read only documents older than 365 days, so the query must keep that filter. The single-field
  index on `at` serves it; no composite.
- s59/s61 feedback: the function itself makes no query; it reads `members/{uid}`, `admins/{uid}`,
  `feedbackRate/{uid}` and `feedback/{id}` by path and writes in one commit. The rules let a sender list only
  with `senderUid ==` their own uid, and only the admin list the whole collection. A message's chunks,
  `feedback/{id}/files/{file}-{chunk}`, are read and deleted by path from its `files` list, never listed by
  the app. The single-field index on `sentAt` serves the inbox; no composite.
