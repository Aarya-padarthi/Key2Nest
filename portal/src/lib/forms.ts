import type { FieldDef, Option } from "@/components/ui";
import { opts } from "./labels";

/**
 * The employee form: only what current Key2Nest processes use. Department, job category,
 * reporting manager, preferred name and responsibilities remain stored but are not entered here.
 */
export function employeeFields(l: { types: Option[] }): FieldDef[] {
  return [
    { name: "first_name", label: "First name", required: true },
    { name: "last_name", label: "Last name", required: true },
    { name: "work_email", label: "Company email", type: "email", required: true, help: "Create the Google Workspace account first, then enter it here." },
    { name: "work_phone", label: "Phone number" },
    { name: "record_group", label: "Employee Type", type: "select", required: true, options: l.types, help: "Does not grant portal access or permissions." },
    { name: "designation", label: "Designation", required: true },
    { name: "nmls_id", label: "NMLS ID", help: "Digits only.", showIf: { field: "record_group", in: ["loan_officer"] } },
    { name: "joining_date", label: "Joining date", type: "date" },
    { name: "employment_status", label: "Employment status", type: "select", options: opts(["pending_start", "active", "on_leave"]), required: true },
  ];
}
