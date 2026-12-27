import { LEVELS, type Finding } from "../../finding/finding.ts";
import type { ModelConnection } from "../../model/ask.ts";
import type { RunMeter } from "../../model/meter.ts";
import type {
  Verification,
  VerifiedFinding,
  WhyNot,
} from "../../record/record.ts";
import { whatBroke } from "../conversation.ts";
import { verifyFinding, type VerifierInput } from "./verifier.ts";

/**
 * Takes every finding to the second agent. The most severe goes first, because the run may reach a
 * limit on the way. One after the other, because once the money is gone nothing more may be sent.
 */
export async function verifyFindings(
  connection: ModelConnection,
  input: VerifierInput,
  findings: readonly Finding[],
  meter: RunMeter,
): Promise<readonly VerifiedFinding[]> {
  const verify = async (finding: Finding): Promise<Verification> => {
    try {
      const end = await verifyFinding(connection, input, finding, meter);
      if (end.kind !== "answered") return notVerified(end);
      const { why, verdict } = end.value;
      return { kind: verdict, why: { untrusted: why }, answeredBy: end.model };
    } catch (error) {
      return notVerified(whatBroke(error, meter));
    }
  };

  const verified: VerifiedFinding[] = [];
  let over: WhyNot | undefined;
  for (const finding of findings.toSorted(bySeverity)) {
    const verification =
      over === undefined ? await verify(finding) : notVerified(over);
    if (verification.kind === "not verified" && endsAll(verification.because))
      over = verification.because;
    verified.push({ finding, verification });
  }
  return verified;
}

const notVerified = (because: WhyNot): Verification => ({
  kind: "not verified",
  because,
});

const bySeverity = (one: Finding, other: Finding): number =>
  LEVELS.indexOf(one.severity) - LEVELS.indexOf(other.severity);

/** Some reasons belong to one finding, and some would come again with the next one. */
function endsAll(why: WhyNot): boolean {
  return (
    why.kind === "stopped" ||
    why.reason === "budget spent" ||
    why.reason === "pass closed"
  );
}
