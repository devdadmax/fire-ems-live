export interface D1Usage {
  queries: number;
  rowsRead: number;
  rowsWritten: number;
}

/**
 * Wraps a D1 binding and adds up the rows each query reads and writes, as reported in D1's result
 * metadata. `first()` is answered through `all()` so its usage is counted too.
 */
export function countingDb(db: D1Database): { db: D1Database; usage: D1Usage; reset(): void } {
  const usage: D1Usage = { queries: 0, rowsRead: 0, rowsWritten: 0 };
  const targets = new WeakMap<object, D1PreparedStatement>();

  const add = (meta: D1Meta | undefined) => {
    usage.queries++;
    usage.rowsRead += meta?.rows_read ?? 0;
    usage.rowsWritten += meta?.rows_written ?? 0;
  };

  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, prop) {
        if (prop === 'bind') {
          return (...values: unknown[]) => wrap(target.bind(...values));
        }
        if (prop === 'all' || prop === 'run') {
          return async () => {
            const result = await target.all();
            add(result.meta);
            return result;
          };
        }
        if (prop === 'first') {
          return async (column?: string) => {
            const result = await target.all<Record<string, unknown>>();
            add(result.meta);
            const row = result.results[0];
            if (!row) return null;
            return column === undefined ? row : (row[column] ?? null);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    targets.set(proxy, statement);
    return proxy;
  };

  const wrapped = new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepare') return (query: string) => wrap(target.prepare(query));
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(statements.map((s) => targets.get(s) ?? s));
          for (const result of results) add(result.meta);
          return results;
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return {
    db: wrapped,
    usage,
    reset() {
      usage.queries = 0;
      usage.rowsRead = 0;
      usage.rowsWritten = 0;
    },
  };
}
