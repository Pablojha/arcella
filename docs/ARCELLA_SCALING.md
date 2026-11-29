# Arcella: scaling strategy

Arcella runs as one Express process on Render's free plan, with MongoDB Atlas M0, and stays on free services by the owner's decision. This lists what to change, in order, when real load calls for it. Measure first: the HQ engineering page shows memory, database ping and the event backlog.

| When | Symptom | Change | Cost |
|---|---|---|---|
| Now | Render's free plan sleeps after 15 idle minutes | The `keep-api-awake` workflow pings it during Indian daytime | Free |
| Atlas M0 storage nears 512 MB | Writes fail | Media is already on Cloudinary. Next, shorten TTLs (`DailyActive` is 400 days, `DomainEvent` 30 days) and archive old notifications | Free |
| One community nears 100,000 members | Its document grows large | Move `Community.members` to a membership collection, as `Follow` already is | Free (code) |
| A feed query passes ~200 ms | Slow Home | Check the plan with `explain()`; every feed filter has an index (`college`, `author`, `firm`, `community`, `tags`, `saves`) | Free |
| Many members are online at once | One process runs out of memory or CPU | Run a second instance and add the Socket.IO Redis adapter: rooms (`user:`, `device:`) are per process today | Paid |
| Escalation and retries slow requests | The 10-minute sweep runs in the web process | Move `escalateOverdue` and `retryEvents` to a background worker | Paid |
| Announcements reach tens of thousands | Sending one is slow | Insert notifications in batches from the worker instead of in the request | Paid |
| Data matters more than cost | No backups on M0 | A paid Atlas tier with continuous backups; until then, the manual `mongodump` in the release checklist | Paid |

What's already designed for growth:

- Cursor-free page lists with an index behind each.
- Lean reads.
- Media on a CDN with responsive sizes.
- The HQ bundle loads only for staff.
- Events keyed for idempotency, so a second worker can't double-handle them.
- Rate limits per account and per IP.
