export function createTtlMap({ max = 1000, ttlMs = 300_000 } = {}) {
  const map = new Map()
  const fresh = (rec, now) => !!rec && now - rec.t <= ttlMs

  return {
    get(key) {
      const now = Date.now()
      const rec = map.get(key)
      if (!fresh(rec, now)) {
        if (rec) map.delete(key)
        return undefined
      }
      return rec.v
    },
    has(key) {
      const now = Date.now()
      const rec = map.get(key)
      if (!fresh(rec, now)) {
        if (rec) map.delete(key)
        return false
      }
      return true
    },
    set(key, value) {
      map.delete(key)
      map.set(key, { v: value, t: Date.now() })
      if (map.size > max) map.delete(map.keys().next().value)
    },
    add(key) {
      if (this.has(key)) return false
      this.set(key, true)
      return true
    },
    delete(key) {
      return map.delete(key)
    },
    clear() {
      map.clear()
    },
    sweep() {
      const now = Date.now()
      for (const [key, rec] of map) if (!fresh(rec, now)) map.delete(key)
    },
    keys() {
      const now = Date.now()
      const result = []
      for (const [key, rec] of map) if (fresh(rec, now)) result.push(key)
      return result
    },
    get size() {
      return map.size
    },
  }
}

export function createRateLimiter({ max = 12, windowMs = 10_000 } = {}) {
  const hits = new Map()

  return {
    allow(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
      if (recent.length >= max) {
        hits.set(key, recent)
        return false
      }
      recent.push(now)
      hits.set(key, recent)
      if (hits.size > 10_000) hits.delete(hits.keys().next().value)
      return true
    },
    clear() {
      hits.clear()
    },
  }
}

export function messageKey(key = {}) {
  return `${key.remoteJid ?? ''}:${key.id ?? ''}`
}

export function createMessageStore(max = 250) {
  const map = new Map()

  return {
    get(key) {
      return map.get(key)
    },
    set(key, message) {
      if (!key) return
      map.delete(key)
      map.set(key, message)
      if (map.size > max) map.delete(map.keys().next().value)
    },
    clear() {
      map.clear()
    },
    get size() {
      return map.size
    },
  }
}

export const dedupe = createTtlMap()
export const msgStore = createMessageStore()
