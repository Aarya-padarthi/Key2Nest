import type { FieldDef, Option } from "@/components/ui";

export const announcementFields = (departments: Option[]): FieldDef[] => [
  { name: "title", label: "Title", required: true, wide: true },
  { name: "body", label: "Message", type: "textarea", required: true },
  { name: "audience", label: "Audience", type: "select", required: true, options: [{ value: "company", label: "Company-wide" }, { value: "department", label: "One department" }] },
  { name: "audience_department", label: "Department", type: "select", options: departments, help: "Required for department announcements" },
  { name: "publish_at", label: "Scheduled publication", type: "datetime", help: "Leave empty to publish when approved" },
  { name: "is_important", label: "Mark as important", type: "checkbox" },
  { name: "requires_ack", label: "Require read acknowledgment", type: "checkbox" },
];
