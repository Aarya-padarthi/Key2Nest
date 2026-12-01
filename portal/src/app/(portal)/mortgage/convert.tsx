"use client";

import { useState } from "react";
import { FormModal, type Option } from "@/components/ui";

/** Lead → loan conversion. The loan keeps a reference to the lead; nothing is retyped. */
export function ConvertLead({ leads, processors, lenders }: { leads: { id: string; version: number; label: string }[]; processors: Option[]; lenders: Option[] }) {
  const [lead, setLead] = useState("");
  const [open, setOpen] = useState(false);
  const chosen = leads.find((l) => l.id === lead);
  return (
    <section className="card">
      <h3>Convert a qualified lead to a loan</h3>
      {leads.length === 0 ? <p className="muted">No qualified leads are ready for conversion.</p> : (
        <div className="row">
          <select aria-label="Qualified lead" value={lead} onChange={(e) => setLead(e.target.value)} style={{ maxWidth: 360 }}>
            <option value="">Select a qualified lead…</option>
            {leads.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
          </select>
          <button type="button" className="btn primary" disabled={!chosen} onClick={() => setOpen(true)}>Convert to loan</button>
        </div>
      )}
      {open && chosen && (
        <FormModal onClose={(saved) => { setOpen(false); if (saved) setLead(""); }}
          spec={{ title: `Convert ${chosen.label}`, url: `/api/mortgage/leads/${chosen.id}/convert`, extra: { version: chosen.version }, submitLabel: "Create loan", success: "Loan created from lead. A new Loan ID was issued.",
            intro: "A distinct Loan ID is created and linked to this Lead ID. The assigned MLO carries over from the lead.",
            fields: [{ name: "processor_id", label: "Assigned processor", type: "select", options: processors }, { name: "lender_id", label: "Lender", type: "select", options: lenders },
              { name: "channel", label: "Channel", type: "select", required: true, options: [{ value: "wholesale", label: "Wholesale" }, { value: "correspondent", label: "Correspondent" }] }] }}
          initial={{ channel: "wholesale" }} />
      )}
    </section>
  );
}
