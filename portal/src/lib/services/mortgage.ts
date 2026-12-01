import "server-only";
import { z } from "zod";
import { one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zOptId } from "../http";
import { setting } from "./settings";

const convertInput = z.object({ version: z.number().int().positive(), processor_id: zOptId, lender_id: zOptId, channel: z.enum(["wholesale", "correspondent"]).default("wholesale") });

/**
 * Controlled lead → loan conversion. The loan references the lead (unique lead_id) instead of
 * copying its data, so a lead can never produce two loans and shared fields have one source.
 */
export async function convertLead(db: Db, user: SessionUser, leadId: string, raw: unknown) {
  if (!can(user, "mortgage.create")) throw forbidden();
  const i = convertInput.parse(raw);
  const lead = await one<{ id: string; lead_code: string; status: string; version: number; assigned_mlo_id: string | null; arive_ref: string | null }>(
    db, "select id, lead_code, status, version, assigned_mlo_id, arive_ref from leads where id = $1 and archived_at is null for update", [leadId]);
  if (!lead) throw notFound("Lead");
  if (lead.status === "converted") throw conflict("This lead has already been converted to a loan.");
  if (lead.version !== i.version) throw stale();
  if (lead.status !== "qualified") throw conflict("Only qualified leads can be converted to a loan.");
  if (!lead.assigned_mlo_id) throw invalid("Assign an MLO to the lead before converting it.");
  const milestones = await setting<string[]>(db, "mortgage.loan_milestones", []);
  if (!milestones.length) throw conflict("Loan milestones are not configured.");
  const loan = await one<{ id: string; loan_code: string }>(db,
    `insert into loans (lead_id, assigned_mlo_id, processor_id, lender_id, channel, milestone) values ($1,$2,$3,$4,$5,$6) returning id, loan_code`,
    [lead.id, lead.assigned_mlo_id, i.processor_id, i.lender_id, i.channel, milestones[0]]);
  if (!loan) throw forbidden();
  await db.query("update leads set status = 'converted', version = version + 1, updated_at = now() where id = $1", [lead.id]);
  await audit(db, user, "lead.convert", "leads", lead.id, `Converted lead ${lead.lead_code} to loan ${loan.loan_code}`);
  await audit(db, user, "create", "loans", loan.id, `Created loan ${loan.loan_code} from lead ${lead.lead_code}`);
  return loan;
}
