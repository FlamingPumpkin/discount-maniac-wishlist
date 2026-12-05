import { schema, t } from "@terminus-ai/sdk";

export default schema({
  collections: {
    items: {
      search: { fields: ["title", "notes", "price_summary"] },
      fields: {
        title: t.text(300),
        type: t.choice("todo", "tobuy", "wishlist"),
        icon: t.string(32).optional(),
        wiki_title: t.string(120).optional(),
        commons_query: t.string(150).optional(),
        img: t.string(1000).optional(),
        price_summary: t.string(150).optional(),
        deal_alert: t.bool(),
        deal_badge: t.string(120).optional(),
        pricing: t.object({
          official: t.string(200).optional(),
          current_best: t.string(300).optional(),
          target_deal: t.string(200).optional(),
          strategy: t.string(1500).optional(),
        }).optional(),
        notes: t.string(3000).optional(),
        links: t.list(t.object({ title: t.json({ type: "string" } as const), url: t.json({ type: "string" } as const) }), 50).optional(),
        completed: t.bool(),
        created_at: t.number().optional(),
      },
    },
  },
});
