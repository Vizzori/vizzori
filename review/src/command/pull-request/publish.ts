import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { keptCode } from "../../code/kept.ts";
import { CEILINGS } from "../../collect/settings/merge.ts";
import { readWriteAccess, type HostAccess } from "../../host/address.ts";
import type { PullRequestPlace } from "../../host/code-host.ts";
import { patiently, type HostProblem } from "../../host/request.ts";
import { checkAgain } from "../../publish/check.ts";
import type { CodePlace } from "../../publish/fetched.ts";
import { findMessage } from "../../publish/message.ts";
import { renamedSince } from "../../publish/memory/moved.ts";
import { readOwnCheck } from "../../publish/own-check/mark.ts";
import { showInvisible } from "../../finding/untrusted.ts";
import { readRecord } from "../../record/read.ts";
import { happened } from "../../record/record.ts";
import { atLeast, parseJson, WHOLE_NUMBER } from "../../shape/shape.ts";
import { NAME } from "../../reviewer/fields.ts";
import type { Release } from "../../reviewer/release.ts";
import {
  gitOf,
  messageOf,
  patienceOf,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { releaseFor, stateFolder } from "../review/conduct.ts";
import type { Outcome } from "./message/join.ts";
import { notWritten, putMessage } from "./message/put.ts";
import { WORDS } from "./message/words.ts";
import type { MessageSource } from "./message-source.ts";
import { whyNot } from "./why-not.ts";

/**
 * `vizzori review publish`: writes the one message. This process has the key that writes, no other
 * key, and no address of a model. What it writes comes from a process that read the text of a
 * stranger, so it is checked and cleaned here, whatever was done with it before.
 */
export async function publish(
  link: string,
  source: MessageSource,
  surroundings: Surroundings,
): Promise<Answer> {
  const { environment, cancel } = surroundings;
  const patience = patienceOf(surroundings);
  try {
    const release = await releaseFor(surroundings);
    if (!release.ok) return release.answer;
    const { definitions } = release.release;
    const host = readWriteAccess(environment, link);
    if (!host.ok) return notWritten(host.problem);
    const { place } = host.access;
    const made =
      source.kind === "record"
        ? await fromRecord(source.file, { definitions, place }, surroundings)
        : fromElsewhere(source);
    if (!made.ok) return notWritten(made.problem);
    const { commit } = made.result;
    const code = codeOf(place, surroundings);
    const ownCheck = await readOwnCheck(commit, code, cancel);
    return await putMessage(
      {
        ...made,
        renamedSince: (earlier) => renamedSince(earlier, commit, code, cancel),
        ownCheck,
        mistake: source.mistake,
        reviewers: source.reviewers,
        off: source.off,
      },
      host.access,
      patience,
      WORDS[source.language ?? "en"],
    );
  } catch (error) {
    return notWritten(cancel.aborted ? "it was stopped." : messageOf(error));
  }
}

/** `vizzori review publish --check`: a review nobody could be told of would cost as much as any other. */
export async function checkAccess(
  link: string,
  surroundings: Surroundings,
): Promise<Answer> {
  const host = readWriteAccess(surroundings.environment, link);
  if (!host.ok) return { code: 1, err: `${host.problem}\n` };
  const { messages } = host.access;
  const patience = patienceOf(surroundings);
  const found = await findMessage(messages, patience);
  if (!found.ok) return { code: 1, err: `${whyNot(found)}\n` };
  const rights = await patiently(
    () => messages.rights(patience.signal),
    patience,
  );
  if (!rights.ok && IS_AWAY.includes(rights.reason))
    return { code: 1, err: `${whyNot(rights)}\n` };
  // Not every host tells it of every key. Then only the message itself can show it.
  const { missing, tooMuch } = rights.ok
    ? rights.value
    : { missing: undefined, tooMuch: undefined };
  if (missing !== undefined) return { code: 1, err: `${missing}\n` };
  if (tooMuch === undefined) return { code: 0, err: `${RIGHTS_NOT_KNOWN}\n` };
  return {
    code: 0,
    err:
      tooMuch.length === 0
        ? ""
        : `The token may do more than a message needs: ${showInvisible(tooMuch.join(", "))}. README.md says what is enough.\n`,
  };
}

/** Then the message could not be written either. Anything else is an answer: the host does not say it. */
const IS_AWAY: readonly HostProblem["reason"][] = [
  "no answer",
  "asked too often",
  "stopped",
];

const RIGHTS_NOT_KNOWN =
  "The comments can be read. Whether the token may write one, the code host does not say.";

type Made =
  | (Omit<Outcome, "renamedSince"> & { readonly ok: true })
  | { readonly ok: false; readonly problem: string };

/** A review that did not happen, whatever the reason. */
function fromElsewhere(
  source: Exclude<MessageSource, { readonly kind: "record" }>,
): Made {
  const { commit, beganAt } = source;
  return {
    ok: true,
    result: {
      reviewer: undefined,
      commit,
      // A time in the future would keep every later review out.
      beganAt:
        beganAt === undefined ? undefined : Math.min(beganAt, Date.now()),
      happened: false,
      found: [],
      most: 0,
    },
    settings: source.settings,
    withheld: 0,
    about: source,
  };
}

const HAS_FORMAT = atLeast({ format: WHOLE_NUMBER });

async function fromRecord(
  name: string,
  {
    definitions,
    place,
  }: Pick<HostAccess, "place"> & Pick<Release, "definitions">,
  surroundings: Surroundings,
): Promise<Made> {
  const file = resolve(surroundings.folder, name);
  const text = await readFile(file, "utf8");
  const stored = readRecord(text);
  if (stored === undefined) {
    const other = parseJson(text);
    const what = HAS_FORMAT.holds(other)
      ? `has the format ${other.format}, and this version of vizzori cannot read it.`
      : "is no record that can be read.";
    return { ok: false, problem: `${file} ${what}` };
  }
  // The record says which definition, and only the release says what that one may report.
  const { id, uses = id } = stored.settings;
  const definition = definitions.get(uses);
  if (definition === undefined || !NAME.holds(id))
    return { ok: false, problem: `${file} names a reviewer nobody knows.` };
  const { kinds } = definition;
  // The record may say what it likes, so what it could do harm with has a limit here.
  const most = Math.min(stored.settings.maxFindings, CEILINGS.maxFindings);
  const record = {
    ...stored,
    settings: { ...stored.settings, maxFindings: most },
  };
  const checked = await checkAgain(
    record,
    {
      ...codeOf(place, surroundings),
      kinds,
      closed: definition.closedPaths,
      linkToLines: place.linkToLines,
    },
    surroundings.cancel,
  );
  if (!checked.ok) return checked;
  const { found, withheld } = checked;
  const { head, sources, startedAt, outcome } = record;
  return {
    ok: true,
    result: {
      reviewer: id,
      commit: head,
      // A time in the future would keep every later review out.
      beganAt: Math.min(Date.parse(startedAt), Date.now()),
      happened: happened(outcome.kind),
      // Only such a report shows any. What nobody sees must not count as shown.
      found: outcome.kind === "done" ? found : [],
      most,
    },
    settings: sources.file ?? "the release",
    withheld,
    about: { kind: "record", record, run: runNamed(file) },
  };
}

/** Only a name we gave: one that a person chose can say anything. */
function runNamed(file: string): string | undefined {
  const [, name] =
    /^(\d{4}-\d\d-\d\dT[\d-]+Z-[0-9a-f]{8})\.json$/.exec(basename(file)) ?? [];
  return name;
}

const codeOf = (
  place: PullRequestPlace,
  surroundings: Surroundings,
): CodePlace => ({
  code: keptCode(stateFolder(surroundings), place),
  program: gitOf(surroundings),
});
