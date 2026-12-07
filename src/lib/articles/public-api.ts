import { createServerFn } from "@tanstack/react-start";
import type { ArticleRecord } from "./types";

/** Public read. The database stays on the server, including during a click. */
export const listArticlesFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<ArticleRecord[]> => {
    const { listArticles } = await import("./server");
    return listArticles();
  },
);

export const getArticleFn = createServerFn({ method: "POST" })
  .validator((slug: unknown) => String(slug ?? "").slice(0, 120))
  .handler(async ({ data }): Promise<ArticleRecord | null> => {
    const { getArticle } = await import("./server");
    return getArticle(data);
  });
