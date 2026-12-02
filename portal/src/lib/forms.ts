import type { FieldDef, Option } from "@/components/ui";
import { JOB_CATEGORIES } from "./jobs";
import { opts } from "./labels";
import { RECORD_GROUP_LABELS } from "./permissions";

/** Form definitions shared by pages. Field names match the server-side validation schemas. */
export function employeeFields(l: { employees: Option[]; departments: Option[]; groups: string[] }): FieldDef[] {
  return [
    { name: "first_name", label: "First name", required: true },
    { name: "last_name", label: "Last name", required: true },
    { name: "preferred_name", label: "Preferred name" },
    { name: "work_email", label: "Work email", type: "email", required: true, help: "Company address. Used later for portal sign-in." },
    { name: "work_phone", label: "Work phone" },
    { name: "designation", label: "Designation", required: true },
    { name: "department", label: "Department", type: "select", options: l.departments, required: true },
    { name: "job_category", label: "Job category", type: "select", options: opts(JOB_CATEGORIES), required: true, help: "Determines which onboarding workflow and training apply." },
    { name: "manager_id", label: "Reporting manager", type: "select", options: l.employees },
    { name: "joining_date", label: "Joining date", type: "date" },
    { name: "employment_status", label: "Employment status", type: "select", options: opts(["pending_start", "active", "on_leave"]), required: true },
    { name: "nmls_id", label: "NMLS ID", help: "Digits only. Leave blank if not applicable." },
    { name: "record_group", label: "Record access group", type: "select", options: l.groups.map((g) => ({ value: g, label: RECORD_GROUP_LABELS[g] })), help: "Controls who may see and administer this record. Independent of the job title. Leave blank to derive it from the job category." },
    { name: "responsibilities", label: "Assigned responsibilities", type: "textarea" },
  ];
}
