import type { FieldDef } from "@/components/ui";

/** Company announcements: a title, a message and an optional "important" flag. */
export const announcementFields = (): FieldDef[] => [
  { name: "title", label: "Title", required: true, wide: true },
  { name: "body", label: "Message", type: "textarea", required: true },
  { name: "is_important", label: "Mark as important", type: "checkbox" },
];
