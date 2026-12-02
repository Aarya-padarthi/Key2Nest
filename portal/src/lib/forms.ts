import type { FieldDef, Option } from "@/components/ui";
import { opts } from "./labels";

/** Form definitions shared by pages. Field names match the server-side validation schemas. */
export function employeeFields(l: { departments: Option[]; types: Option[] }): FieldDef[] {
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
    { name: "record_group", label: "Employee Type", type: "select", required: true, options: l.types, help: "Separate from the designation and from the security profile. It does not grant portal permissions." },
    { name: "responsibilities", label: "Assigned responsibilities", type: "textarea" },
  ];
}
