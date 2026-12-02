import { pageCtx, lookups } from "@/lib/page";
import { can } from "@/lib/permissions";
import { PageHead, Denied } from "@/components/page";
import { WikiEditor } from "@/components/wiki-editor";

export const metadata = { title: "New article" };

export default async function NewArticle() {
  const { user, run } = await pageCtx();
  if (!can(user, "wiki.create")) return <Denied what="wiki authoring" />;
  const l = await run((db) => lookups(db));
  return (
    <>
      <PageHead title="New article" crumbs={[{ label: "Knowledge", href: "/knowledge" }, { label: "Articles", href: "/wiki" }]} description="New articles start as drafts and are published only after approval." />
      <WikiEditor categories={l.categories} />
    </>
  );
}
