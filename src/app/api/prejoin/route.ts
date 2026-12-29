import { z } from "zod";
import { setPrejoinStatus } from "@/lib/server/prejoin";
import { handle, id, source } from "@/lib/server/http";

const status = z.enum(["not_submitted", "submitted", "checked"]);
// Status only: .strict() refuses any extra field (no document number, no file) instead of silently dropping it.
const Body = z
  .object({ actorId: id, employeeId: id, kind: z.enum(["id_proof", "pan", "address_proof", "education", "bank_details"]), status, expected: status, source })
  .strict();

export async function POST(req: Request) {
  return handle(req, Body, async (b) => setPrejoinStatus(b));
}
