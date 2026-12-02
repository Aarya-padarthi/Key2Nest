import { pageCtx, lookups, opts } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listTemplates } from "@/lib/services/admin";
import { PageHead, Denied, Pending } from "@/components/page";
import { Badge, DataTable, FormButton, type FieldDef } from "@/components/ui";

export const metadata = { title: "Workflow Configuration" };

export default async function Workflows() {
  const { user, run } = await pageCtx();
  if (!can(user, "onboarding.manage")) return <Denied what="workflow configuration" />;
  const [templates, l] = await run(async (db) => [await listTemplates(db), await lookups(db)] as const);
  const tplFields: FieldDef[] = [
    { name: "name", label: "Workflow name", required: true, wide: true }, { name: "kind", label: "Kind", type: "select", options: opts(["onboarding", "offboarding"]), required: true, createOnly: true },
    { name: "config_status", label: "Rule status", type: "select", options: opts(["pending_configuration", "confirmed"]), required: true },
    { name: "applies_to_types", label: "Applies to employee types", type: "multi", options: l.allTypes, help: "Only tick a type once this workflow is confirmed for it." }, { name: "is_active", label: "Active", type: "checkbox" },
  ];
  return (
    <>
      <PageHead title="Workflow Configuration" crumbs={[{ label: "Admin", href: "/admin" }]}
        description="Define the stages, owners, dependencies and due dates that are generated when an employee is added or offboarded. Changes apply to workflows started from now on; running workflows keep the stages they started with."
        actions={<><a className="btn" href="/compliance?tab=requirements">Training requirements</a><FormButton label="New workflow" variant="primary" spec={{ title: "New workflow", url: "/api/admin/workflows", fields: tplFields, success: "Workflow created. Add its stages next." }} initial={{ kind: "onboarding", is_active: true, config_status: "pending_configuration", applies_to_types: [] }} /></>} />
      <div className="stack">
        <Pending>The MLO onboarding workflow follows the onboarding SOP, which is a draft (v0.1) awaiting management approval. Its open items — document owner, approver, number of initial loans, funding steps and target days — are deliberately left unset. Enter the named owners here; mark the workflow “confirmed” once the SOP is approved.</Pending>
        {templates.map((t) => {
          const stageFields: FieldDef[] = [
            { name: "stage_key", label: "Stage key", required: true, help: "Stable identifier, e.g. nmls_sponsorship", createOnly: true }, { name: "name", label: "Stage name", required: true },
            { name: "owner_label", label: "Named owner", help: "The person, team or role responsible, as written in the SOP." },
            { name: "owner_role", label: "Who may update it in the portal", type: "select", options: l.roles, required: true, help: "A security profile. Independent of the named owner." }, { name: "sort", label: "Order", type: "number" },
            { name: "in_cleared", label: "Counts towards “Cleared”", type: "checkbox" },
            { name: "due_offset_days", label: "Due (days after start)", type: "number", help: "Leave empty for no due date" },
            { name: "depends_on", label: "Runs after (dependencies)", type: "multi", options: t.stages.map((s) => ({ value: s.stage_key, label: s.name })), help: "Stages with no unmet dependencies run in parallel." },
            { name: "description", label: "Description", type: "textarea" }, { name: "completion_criteria", label: "Completion criteria", type: "textarea" },
            { name: "required_documents", label: "Required documents", type: "tags", wide: true, help: "Comma separated" }, { name: "is_active", label: "Active", type: "checkbox" },
          ];
          return (
            <section key={t.id} className="stack" style={{ gap: 10 }}>
              <div className="spread">
                <div><h2>{t.name}</h2><span className="small muted" style={{ textTransform: "capitalize" }}>{t.kind} · applies to: {t.applies_to_types.map((k) => l.allTypes.find((x) => x.value === k)?.label ?? k).join(", ") || "no employee type"}</span></div>
                <div className="row"><Badge value={t.config_status} />{!t.is_active && <span className="badge">Inactive</span>}
                  <FormButton small label="Edit workflow" spec={{ title: "Edit workflow", url: `/api/admin/workflows/${t.id}`, method: "PATCH", extra: { version: t.version, kind: t.kind }, fields: tplFields, success: "Workflow updated." }} initial={t} />
                  <FormButton small label="Add stage" variant="primary" spec={{ title: `Add stage to ${t.name}`, url: `/api/admin/workflows/${t.id}/stages`, fields: stageFields, success: "Stage added." }} initial={{ is_active: true, sort: (t.stages.at(-1)?.sort ?? 0) + 10, owner_role: "hr_admin", depends_on: [], required_documents: [] }} /></div>
              </div>
              <DataTable rows={t.stages.map((s) => ({ ...s, owner: s.owner_label ?? l.roles.find((r) => r.value === s.owner_role)?.label }))}
                columns={[{ key: "sort", label: "#" }, { key: "name", label: "Stage" }, { key: "owner", label: "Named owner" }, { key: "depends_on", label: "Runs after", type: "list", hideSm: true }, { key: "due_offset_days", label: "Due (days)", hideSm: true }, { key: "required_documents", label: "Required documents", type: "list", hideSm: true }, { key: "is_active", label: "Active", type: "bool" }]}
                edit={{ spec: { title: "Edit stage", fields: stageFields.map((f) => (f.name === "depends_on" ? { ...f } : f)), extra: {} }, url: `/api/admin/workflows/${t.id}/stages/{id}` }} empty="This workflow has no stages yet." />
            </section>
          );
        })}
        {templates.length === 0 && <div className="card empty"><b>No workflows configured</b>Create a workflow to generate onboarding stages and tasks automatically.</div>}
      </div>
    </>
  );
}
