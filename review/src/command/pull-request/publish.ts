import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { keptCode } from "../../code/kept.ts";
import { CEILINGS } from "../../collect/settings/merge.ts";
import { readHostAccess, type HostAccess } from "../../host/address.ts";
import type { PullRequestPlace } from "../../host/code-host.ts";
import { checkAgain } from "../../publish/check.ts";
import type { CodePlace } from "../../publish/fetched.ts";
import {
  findMessage,
  writeMessage,
  type Message,
} from "../../publish/message.ts";
import { readOwnCheck } from "../../publish/own-check/mark.ts";
import {
  readRecordLine,
  signerFor,
  writeRecordLine,
} from "../../publish/memory/record-line.ts";
import {
  compareWithShown,
  NOTHING_SHOWN,
  type Result,
} from "../../publish/memory/shown.ts";
import { readRecord } from "../../record/read.ts";
import { happened } from "../../record/record.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import {
  gitOf,
  messageOf,
  patienceOf,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { indent } from "../finding-text.ts";
import { readRelease, stateFolder } from "../review/conduct.ts";
import { bodyOf, type About, type Telling } from "./message/body.ts";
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
  const words = WORDS.en;
  try {
    const release = await readRelease();
    if (!release.ok) return release.answer;
    const { definition } = release;
    const host = readHostAccess(environment, link, "write");
    if (!host.ok) return notWritten(host.problem);
    const { place, key } = host.access;
    const made =
      source.kind === "record"
        ? await fromRecord(source.file, { definition, place }, surroundings)
        : fromReason(source);
    if (!made.ok) return notWritten(made.problem);
    const { result, settings, withheld, beganAt } = made;
    const ownCheck = await readOwnCheck(
      result.commit,
      codeOf(place, surroundings),
      cancel,
    );

    const messages = place.messages(key);
    const before = await findMessage(messages, patience);
    if (!before.ok) return notWritten(whyNot(before));
    const sign = signerFor(key, place);
    const known =
      before.value === undefined
        ? NOTHING_SHOWN
        : readRecordLine(before.value.record, sign);
    const memory =
      known === undefined || known === "of another version"
        ? NOTHING_SHOWN
        : known;
    if (beganAt !== undefined && beganAt < memory.beganAt)
      return notWritten(
        "it already holds the result of a review that began later.",
      );
    const { news, shown } = compareWithShown(memory.shown, result);
    const { line: record, forgotten } = writeRecordLine(
      { beganAt: beganAt ?? memory.beganAt, shown },
      sign,
    );

    const notices = [
      ...(known === undefined ? [words.notRemembered] : []),
      ...(known === "of another version" ? [words.otherVersion] : []),
      ...(forgotten === 0 ? [] : [words.forgotten(forgotten)]),
      ...(withheld === 0 ? [] : [words.withheld(withheld)]),
    ];
    const parts = bodyOf(
      {
        reviewer: definition.id,
        commit: result.commit,
        settings,
        about: made.about,
        news,
        ownCheck,
        notices,
      },
      words,
    );
    const message: Message = { parts, record };
    const written = await writeMessage(messages, message, patience);
    if (!written.ok) return notWritten(whyNot(written));
    return {
      // It passed the same check once before, so something is wrong with us.
      code: withheld === 0 ? 0 : 1,
      out: `Message: ${written.value}\n`,
      err: notices.map((notice) => `${notice}\n`).join(""),
    };
  } catch (error) {
    return notWritten(cancel.aborted ? "it was stopped." : messageOf(error));
  }
}

/** `vizzori review publish --check`: a review nobody could be told of would cost as much as any other. */
export async function checkAccess(
  link: string,
  surroundings: Surroundings,
): Promise<Answer> {
  const host = readHostAccess(surroundings.environment, link, "write");
  if (!host.ok) return { code: 1, err: `${host.problem}\n` };
  const { place, key } = host.access;
  const found = await findMessage(
    place.messages(key),
    patienceOf(surroundings),
  );
  return found.ok ? { code: 0 } : { code: 1, err: `${whyNot(found)}\n` };
}

type Made =
  | {
      readonly ok: true;
      readonly result: Result;
      readonly settings: Telling["settings"];
      /** In milliseconds. Not known when there is no record of the review. */
      readonly beganAt: number | undefined;
      /** So many findings did not pass the last check. */
      readonly withheld: number;
      readonly about: About;
    }
  | { readonly ok: false; readonly problem: string };

function fromReason({
  commit,
  settings,
  reason,
  beganAt,
}: Extract<MessageSource, { readonly kind: "reason" }>): Made {
  return {
    ok: true,
    result: { commit, happened: false, found: [], most: 0 },
    settings,
    // A time in the future would keep every later review out.
    beganAt: beganAt === undefined ? undefined : Math.min(beganAt, Date.now()),
    withheld: 0,
    about: { kind: "reason", reason },
  };
}

async function fromRecord(
  name: string,
  {
    definition: { kinds },
    place,
  }: Pick<HostAccess, "place"> & { readonly definition: ReviewerDefinition },
  surroundings: Surroundings,
): Promise<Made> {
  const file = resolve(surroundings.folder, name);
  const stored = readRecord(await readFile(file, "utf8"));
  if (stored === undefined)
    return { ok: false, problem: `${file} is no record that can be read.` };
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
      commit: head,
      happened: happened(outcome.kind),
      // Only such a report shows any. What nobody sees must not count as shown.
      found: outcome.kind === "done" ? found : [],
      most,
    },
    settings: sources.file ?? "the release",
    // A time in the future would keep every later review out.
    beganAt: Math.min(Date.parse(startedAt), Date.now()),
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

const notWritten = (problem: string): Answer => ({
  code: 1,
  err: `The message was not written: ${indent(problem).trimStart()}\n`,
});
