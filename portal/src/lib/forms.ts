import type { FieldDef, Option } from "@/components/ui";
import { opts } from "./labels";
import { RECORD_GROUP_LABELS } from "./permissions";

/** Form definitions shared by pages. Field names match the server-side validation schemas. */
export function employeeFields(l: { departments: Option[]; groups: string[] }): FieldDef[] {
  return [
    { name: "first_name", label: "First name", required: true },
    { name: "last_name", label: "Last name", required: true },
    { name: "preferred_name", label: "Preferred name" },
    { name: "work_email", label: "Work email", type: "email", required: true, help: "Company address. Used later for portal sign-in." },
    { name: "work_phone", label: "Work phone" },
    { name: "designation", label: "Designation", required: true },
    { name: "department", label: "Department", type: "select", options: l.departments, required: true },
    { name: "joining_date", label: "Joining date", type: "date" },
    { name: "employment_status", label: "Employment status", type: "select", options: opts(["pending_start", "active", "on_leave"]), required: true },
    { name: "nmls_id", label: "NMLS ID", help: "Digits only. Leave blank if not applicable." },
    { name: "record_group", label: "Record belongs to", type: "select", required: true, options: l.groups.map((g) => ({ value: g, label: RECORD_GROUP_LABELS[g] })), help: "Controls who may see and administer this record. Separate from the designation and from the security profile." },
    { name: "responsibilities", label: "Assigned responsibilities", type: "textarea" },
  ];
}
