import type { Modulo } from "../contracts.ts";

export default {
  name: "health",
  order: 5,
  setup({ app, db }) {
    app.get("/api/health", (c) => c.json({ ok: true, db: db.prepare("SELECT 1 AS n").get()?.n === 1 }));
  },
} satisfies Modulo;
