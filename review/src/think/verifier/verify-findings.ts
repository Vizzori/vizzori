import type { Finding } from "../../finding/finding.ts";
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
 * Takes every finding to the second agent, in the order it gets them. One after the other, because
 * once the money is gone, or the model asks for a pause, nothing more may be sent.
 */
export async function verifyFindings(
  connection: ModelConnection,
  input: VerifierInput,
  findings: readonly Finding[],
  meter: RunMeter,
): Promise<readonly VerifiedFinding[]> {
  const verify = async (
    finding: Finding,
    waiting: number,
  ): Promise<Verification> => {
    try {
      const end = await verifyFinding(
        connection,
        { ...input, waiting },
        finding,
        meter,
      );
      if (end.kind !== "answered") return notVerified(end);
      const { why, verdict } = end.value;
      return { kind: verdict, why: { untrusted: why }, answeredBy: end.model };
    } catch (error) {
      return notVerified(whatBroke(error, meter));
    }
  };

  const verified: VerifiedFinding[] = [];
  let over: WhyNot | undefined;
  for (const [at, finding] of findings.entries()) {
    const verification =
      over === undefined
        ? await verify(finding, findings.length - at)
        : notVerified(over);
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

/** Some reasons belong to one finding, and some would come again with the next one. */
function endsAll(why: WhyNot): boolean {
  return (
    // One that only read has used up its own share, and not that of the others.
    (why.kind === "stopped" && why.onlyRead !== true) ||
    (why.kind === "failed" &&
      (why.reason === "asked too often" ||
        why.reason === "budget spent" ||
        why.reason === "pass closed"))
  );
}
