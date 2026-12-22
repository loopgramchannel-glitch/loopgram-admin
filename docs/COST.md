# LoopgramChannel: limits, costs and measured capacity (rebuild spec Step 14)

Prices and free allowances below are Cloudflare's published list prices as known when this
file was written (2026-12-22). They change: confirm them on the linked pages before relying
on a figure. Capacity numbers in this file are measurements, with the date and method stated.
Nothing here is a promise about audience size.

## 1. What a visitor costs

A visitor only downloads plain files:

| What | From | Who pays per request |
| --- | --- | --- |
| The app (pages, scripts, styles) | Cloudflare Pages | nobody: static requests are not metered |
| Feed, post and search files, posters, videos | media address (R2 + Cloudflare cache) | only a cache MISS reaches R2 and counts as one R2 Class B read |

No Worker, no database and no function runs for a visitor, so Workers and D1 usage does not
grow with the audience. The one number that scales cost with traffic is the **cache-hit ratio**
on the media address.

## 2. Limits and prices per service

### Cloudflare Pages (the app) — https://developers.cloudflare.com/pages/platform/limits/
| Item | Free plan |
| --- | --- |
| Static requests and bandwidth | not metered |
| Builds | 500 a month, 1 at a time |
| Files per site | 20,000 |
| Largest single file | 25 MiB |

Each publish that triggers a Pages rebuild uses one build: 500 a month is about 16 a day.
Every prebuilt watch page is a file, so the 20,000-file limit caps prebuilt pages; newer or
older videos still open through the page frame (`404.html`) and load their data in the browser.

### Cloudflare R2 (media and JSON) — https://developers.cloudflare.com/r2/pricing/
| Item | Free each month | After that |
| --- | --- | --- |
| Storage | 10 GB | $0.015 per GB-month |
| Class A operations (writes, lists: owner publishing) | 1 million | $4.50 per million |
| Class B operations (reads: cache misses) | 10 million | $0.36 per million |
| Data transfer out (egress) | free | free |

### Cloudflare D1 (owner's posts) — https://developers.cloudflare.com/d1/platform/pricing/
| Item | Free plan | Workers Paid ($5 a month) |
| --- | --- | --- |
| Rows read | 5 million a day | 25,000 million a month included |
| Rows written | 100,000 a day | 50 million a month included |
| Storage | 5 GB | 5 GB included, then $0.75 per GB-month |

Note: only the owner's admin actions read or write D1. A publish reads the posts table once
(at most 10,000 rows in the admin list) and writes a handful of rows, so the free plan covers
hundreds of publishes a day.

### Cloudflare Workers (owner admin API only) — https://developers.cloudflare.com/workers/platform/pricing/
| Item | Free plan | Workers Paid ($5 a month) |
| --- | --- | --- |
| Requests | 100,000 a day | 10 million a month included, then $0.30 per million |
| CPU time per request | 10 ms | 30 s (default limit) |

The Worker is rate-limited to 60 requests a minute per address and is used by one person.
The free plan's 10 ms CPU limit is the first limit a large "rebuild everything" would hit;
if a full rebuild ever fails with a CPU error, Workers Paid ($5 a month) is the fix.

### Cache purge (takedowns)
Purge-by-URL is included on every plan; the Worker sends at most 30 URLs per call.

## 3. Cost formula

```
monthly cost = storage_GB_over_10 x $0.015
             + max(0, cache_misses - 10,000,000) / 1,000,000 x $0.36
             + max(0, owner_writes - 1,000,000) / 1,000,000 x $4.50
             + $5 (only if Workers Paid is switched on)

cache_misses = media requests x (1 - cache-hit ratio)
```

Worked examples (arithmetic only, not a traffic forecast):

| Media requests a month | Cache-hit ratio | Cache misses | R2 read cost |
| --- | --- | --- | --- |
| 100 million | 99% | 1 million | $0 (inside the free 10 million) |
| 100 million | 90% | 10 million | $0 (exactly the free amount) |
| 1,000 million | 99% | 10 million | $0 |
| 1,000 million | 95% | 50 million | $14.40 |
| 1,000 million | 80% | 200 million | $68.40 |

Storage: each post stores its video file(s) and a poster. 1,000 posts averaging 10 MB each
is about 10 GB (free); 10,000 such posts is about 100 GB, or $1.35 a month.

## 4. Measured capacity

Method: `loadtest/media-cache.js` (k6), one test location, real files of the live feed on the
media address, each file warmed once, videos requested as their first 512 KB.
Date: 2026-12-22. Live feed at that time: 6 posts, 23 distinct files.

| Run | Users | Hold | Requests | Rate | Failed | Median | p95 | Data | Cache-hit ratio |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 10 | 20 s | 799 | 25 /s | 0% | 14 ms | 39 ms | 121 MB | 100.00% |
| 2 | 50 | 30 s | 5,523 | 135 /s | 0% | 15 ms | 32 ms | 845 MB | 99.98% |

Per kind in run 2: feed files, post files, posters and videos 100%; `feed/latest.json` 99.59%
(its 30-second cache expired once and was revalidated, as designed).

What this shows: at 135 requests a second from one location, every request succeeded, response
time did not rise with load, and 1 request in 5,523 reached storage.

What this does NOT show, and is therefore not claimed:
- No upper limit was reached; the highest load tried was 50 users.
- One location only. Each Cloudflare data centre warms its own cache, so worldwide traffic
  has a lower hit ratio than a single-location test, mostly for rarely watched videos.
- The live feed held 6 posts. A large catalogue has a long tail of files that are requested
  rarely and miss more often.
- Whole-video downloads were not measured (first 512 KB only).

Re-measure after every big change in catalogue size or traffic:

```sh
k6 run -e VUS=200 -e DURATION=2m -e SUMMARY_FILE=result.json loadtest/media-cache.js
```

Then put the reported ratio into the formula in section 3 with the real request count from
Cloudflare dashboard > the zone > Analytics > Cache.

## 5. Budget alerts

1. Cloudflare dashboard > Manage Account > Billing > Billable usage: switch on
   **usage-based billing notifications**.
2. Notifications > Add > **Usage Based Billing**: create one alert per product:
   - R2 Storage: alert at 8 GB (80% of the free 10 GB).
   - R2 Class B operations: alert at 8,000,000 a month.
   - R2 Class A operations: alert at 800,000 a month.
   - Workers requests: alert at 80,000 a day (should never fire: owner-only).
3. Send the alerts to the owner's email.
4. Once a week look at the zone's Analytics > Cache: the share "Served by Cloudflare" for
   `media.loopgramchannel.com` is the live cache-hit ratio. Below 95%, run the checklist in
   `docs/CLOUDFLARE_SETUP.md`.

Cloudflare has no hard spending cap; alerts are the safety net. The cheap failure mode is a
low hit ratio, and the expensive mistakes are attaching a Worker route to the main site or
media address (every visitor request would then be billed and could error) or switching off
the cache rule.
