/**
 * Storage. Postgres when DATABASE_URL is set, memory otherwise (tests).
 * Everything is a small JSON document filed under a kind and an account (TEST or GRADED),
 * so rehearsal records can never mix with the graded ones.
 */
export type Kind = "event" | "trade" | "decision" | "trust" | "tick" | "snapshot" | "ai" | "meta" | "rules" | "email" | "report";
type Doc = { id: string };

export interface Store {
  get<T>(kind: Kind, id: string): Promise<T | null>;
  put<T extends Doc>(kind: Kind, doc: T): Promise<void>;
  /** Saves only if the id is new. False means it already existed. */
  add<T extends Doc>(kind: Kind, doc: T): Promise<boolean>;
  list<T>(kind: Kind, limit?: number): Promise<T[]>;
  known(kind: Kind, ids: string[]): Promise<Set<string>>;
  lock(name: string, seconds: number): Promise<string | null>;
  unlock(name: string, token: string): Promise<void>;
}

export class MemoryStore implements Store {
  private data = new Map<string, Map<string, unknown>>();
  private locks = new Map<string, { token: string; until: number }>();
  private of(k: Kind) { let m = this.data.get(k); if (!m) this.data.set(k, (m = new Map())); return m; }
  async get<T>(k: Kind, id: string) { const v = this.of(k).get(id); return v ? (structuredClone(v) as T) : null; }
  async put<T extends Doc>(k: Kind, d: T) { this.of(k).set(d.id, structuredClone(d)); }
  async add<T extends Doc>(k: Kind, d: T) { if (this.of(k).has(d.id)) return false; this.of(k).set(d.id, structuredClone(d)); return true; }
  async list<T>(k: Kind, limit = 500) { return [...this.of(k).values()].reverse().slice(0, limit).map((v) => structuredClone(v) as T); }
  async known(k: Kind, ids: string[]) { return new Set(ids.filter((i) => this.of(k).has(i))); }
  async lock(name: string, seconds: number) {
    const cur = this.locks.get(name);
    if (cur && cur.until > Date.now()) return null;
    const token = crypto.randomUUID(); this.locks.set(name, { token, until: Date.now() + seconds * 1000 }); return token;
  }
  async unlock(name: string, token: string) { if (this.locks.get(name)?.token === token) this.locks.delete(name); }
}

type Pool = import("pg").Pool;
let pool: Pool | null = null;
let ready: Promise<void> | null = null;
async function db(): Promise<Pool> {
  if (!pool) {
    const { Pool } = await import("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL?.trim().replace(/^["']|["']$/g, ""), max: 4 });
    pool.on("error", (e) => console.error("database connection dropped:", e.message));
  }
  const p = pool;
  ready ??= (async () => {
    await p.query(`CREATE TABLE IF NOT EXISTS docs (kind text NOT NULL, mode text NOT NULL, id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), doc jsonb NOT NULL, PRIMARY KEY (kind, mode, id))`);
    await p.query(`CREATE INDEX IF NOT EXISTS docs_recent ON docs (kind, mode, created_at DESC)`);
    await p.query(`CREATE TABLE IF NOT EXISTS locks (name text PRIMARY KEY, token text NOT NULL, until timestamptz NOT NULL)`);
  })().catch((e) => { ready = null; throw e; });
  await ready;
  return p;
}

export class PgStore implements Store {
  constructor(private mode: string) {}
  async get<T>(k: Kind, id: string) { const r = await (await db()).query(`SELECT doc FROM docs WHERE kind=$1 AND mode=$2 AND id=$3`, [k, this.mode, id]); return (r.rows[0]?.doc as T) ?? null; }
  async put<T extends Doc>(k: Kind, d: T) { await (await db()).query(`INSERT INTO docs (kind,mode,id,doc) VALUES ($1,$2,$3,$4) ON CONFLICT (kind,mode,id) DO UPDATE SET doc=EXCLUDED.doc, updated_at=now()`, [k, this.mode, d.id, JSON.stringify(d)]); }
  async add<T extends Doc>(k: Kind, d: T) { const r = await (await db()).query(`INSERT INTO docs (kind,mode,id,doc) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [k, this.mode, d.id, JSON.stringify(d)]); return r.rowCount === 1; }
  async list<T>(k: Kind, limit = 500) { const r = await (await db()).query(`SELECT doc FROM docs WHERE kind=$1 AND mode=$2 ORDER BY created_at DESC LIMIT $3`, [k, this.mode, limit]); return r.rows.map((x) => x.doc as T); }
  async known(k: Kind, ids: string[]) { if (!ids.length) return new Set<string>(); const r = await (await db()).query(`SELECT id FROM docs WHERE kind=$1 AND mode=$2 AND id = ANY($3)`, [k, this.mode, ids]); return new Set(r.rows.map((x) => x.id as string)); }
  async lock(name: string, seconds: number) {
    const token = crypto.randomUUID();
    const r = await (await db()).query(`INSERT INTO locks (name,token,until) VALUES ($1,$2,now()+make_interval(secs=>$3)) ON CONFLICT (name) DO UPDATE SET token=EXCLUDED.token, until=EXCLUDED.until WHERE locks.until < now()`, [`${this.mode}:${name}`, token, seconds]);
    return r.rowCount === 1 ? token : null;
  }
  async unlock(name: string, token: string) { await (await db()).query(`DELETE FROM locks WHERE name=$1 AND token=$2`, [`${this.mode}:${name}`, token]); }
}

/** Portfolio value once an hour, oldest first, for the charts. */
export async function equityByHour(mode: string): Promise<{ at: string; equity: number }[]> {
  const r = await (await db()).query(`SELECT * FROM (SELECT DISTINCT ON (date_trunc('hour', created_at)) created_at, doc->>'at' AS at, (doc->>'equity')::float8 AS equity FROM docs WHERE kind='snapshot' AND mode=$1 ORDER BY date_trunc('hour', created_at) DESC, created_at DESC LIMIT 500) x ORDER BY created_at`, [mode]);
  return r.rows.map((x) => ({ at: x.at, equity: x.equity }));
}

/** Every recorded portfolio value, oldest first, for the live chart. */
export async function equityPoints(mode: string): Promise<[number, number][]> {
  const r = await (await db()).query(`SELECT doc->>'at' AS at, (doc->>'equity')::float8 AS equity FROM docs WHERE kind='snapshot' AND mode=$1 ORDER BY created_at DESC LIMIT 1500`, [mode]);
  return r.rows.map((x): [number, number] => [Date.parse(x.at), x.equity]).sort((a, b) => a[0] - b[0]);
}
/** How many articles came in, how many the AI read, and how many passed. */
export async function newsCounts(mode: string): Promise<{ seen: number; read: number; passed: number }> {
  const r = await (await db()).query(`SELECT count(*)::int AS seen, count(*) FILTER (WHERE jsonb_typeof((doc->'verdict')::jsonb)='object')::int AS read, count(*) FILTER (WHERE doc->>'status' IN ('candidate','used'))::int AS passed FROM docs WHERE kind='event' AND mode=$1`, [mode]);
  return r.rows[0];
}
/** Only the articles behind the given trades. */
export async function eventsById<T>(mode: string, ids: string[]): Promise<T[]> {
  if (!ids.length) return [];
  return (await (await db()).query(`SELECT doc FROM docs WHERE kind='event' AND mode=$1 AND id = ANY($2)`, [mode, ids])).rows.map((x) => x.doc as T);
}
