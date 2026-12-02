import { notFound } from "next/navigation";
import { pageCtx, lookups } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getArticle } from "@/lib/services/wiki";
import { PageHead, Denied } from "@/components/page";
import { WikiEditor } from "@/components/wiki-editor";

export const metadata = { title: "Edit article" };

export default async function Edit({ params }: { params: Promise<{ slug: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "wiki.edit")) return <Denied what="wiki editing" />;
  const { slug } = await params;
  const [a, l] = await run(async (db) => [await getArticle(db, slug), await lookups(db)] as const).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  return (
    <>
      <PageHead title={`Edit: ${a.title}`} crumbs={[{ label: "Knowledge", href: "/knowledge" }, { label: a.title, href: `/wiki/${a.slug}` }]}
        description={a.status === "published" ? "Saving changes to the content returns this article to draft until it is approved again." : undefined} />
      <WikiEditor categories={l.categories} initial={a} />
    </>
  );
}
