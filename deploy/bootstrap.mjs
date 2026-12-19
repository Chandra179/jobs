import { feeds } from "../web/worker/feeds.ts"
import { refreshFeed } from "../web/worker/refresh.ts"

// Start empty installations without waiting for the next scheduled feed.
// Use the normal leases, retry policy, search indexing and classification.
export async function seedIfEmpty(db, refresh = refreshFeed) {
  const any = db.prepare("SELECT 1 AS present FROM jobs LIMIT 1")
  if (await any.first()) return
  const active = db.prepare("SELECT 1 AS present FROM jobs WHERE active = 1 LIMIT 1")
  for (const source of ["jobicy", "arbeitnow", "himalayas"]) {
    const feed = feeds.find(item => item.source === source)
    try {
      await refresh(db, feed)
    } catch (error) {
      console.error("Initial feed unavailable", source, error.name)
    }
    if (await active.first()) break
  }
}
