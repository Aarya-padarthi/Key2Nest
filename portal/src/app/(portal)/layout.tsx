import { requirePageUser } from "@/lib/auth/session";
import { buildNav } from "@/lib/nav";
import { tx, one } from "@/lib/db";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

/** Every portal page renders inside this layout, which refuses to render without a valid session. */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const role = await tx(user.id, (db) => one<{ name: string }>(db, "select name from roles where key = $1", [user.role]));
  const { nav, quick } = buildNav(user);
  return (
    <>
      <meta name="k2n-csrf" content={user.csrf} />
      <Shell user={{ name: user.name, email: user.email, roleName: role?.name ?? user.role }} nav={nav} quick={quick}>{children}</Shell>
    </>
  );
}
