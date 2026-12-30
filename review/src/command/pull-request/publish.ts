import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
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
  type News,
  type Result,
} from "../../publish/memory/shown.ts";
import { readRecord } from "../../record/read.ts";
import { happened } from "../../record/record.ts";
import { NAME } from "../../reviewer/fields.ts";
import type { Release } from "../../reviewer/release.ts";
import {
  gitOf,
  messageOf,
  patienceOf,
  type Answer,
  type Surroundings,
} from "../answer.ts";
import { indent, showEarlier, type Paragraph } from "../finding-text.ts";
import { count, noReview, publicReportOf } from "../report.ts";
import { releaseFor, stateFolder } from "../review/conduct.ts";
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
    const host = readHostAccess(environment, link, "write");
    if (!host.ok) return notWritten(host.problem);
    const { place, key } = host.access;
    const made =
      source.kind === "record"
        ? await fromRecord(source.file, { definitions, place }, surroundings)
        : fromReason(source);
    if (!made.ok) return notWritten(made.problem);
    const { result, settings, warning, beganAt } = made;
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
    const memory = known ?? NOTHING_SHOWN;
    if (beganAt !== undefined && beganAt < memory.beganAt)
      return notWritten(
        "it already holds the result of a review that began later.",
      );
    const { news, shown } = compareWithShown(memory.shown, result);
    const record = writeRecordLine(
      { beganAt: beganAt ?? memory.beganAt, shown },
      sign,
    );
    if (record === undefined)
      return notWritten("there are too many findings to remember.");

    const notices = [
      ...(known === undefined ? [NOT_KNOWN] : []),
      ...(warning === undefined ? [] : [warning]),
    ];
    const message: Message = {
      reviewer: made.reviewer,
      commit: result.commit,
      settings,
      changedCheck: ownCheck.changed,
      record,
      linked: [...news.fresh, ...news.earlier],
      report: [
        ...notices.map((notice) => [notice]),
        ...(ownCheck.words === undefined ? [] : [[ownCheck.words]]),
        ...made.report(news),
      ].map((texts) => texts.map((untrusted) => ({ untrusted }))),
    };
    const written = await writeMessage(messages, message, patience);
    if (!written.ok) return notWritten(whyNot(written));
    return {
      code: warning === undefined ? 0 : 1,
      out: `Message: ${written.value}\n`,
      err: notices.map((notice) => `${notice}\n`).join(""),
    };
  } catch (error) {
    return notWritten(cancel.aborted ? "it was stopped." : messageOf(error));
  }
}

/** Nobody can tell who it was, and a new key makes every old signature worthless. */
const NOT_KNOWN =
  "What this message showed before is not known: its record was changed or removed, or the key that writes is a new one. So a finding may come as new again.";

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
      /** Nothing when no reviewer came so far. */
      readonly reviewer: string | undefined;
      readonly result: Result;
      readonly settings: Message["settings"];
      /** In milliseconds. Not known when there is no record of the review. */
      readonly beganAt: number | undefined;
      /** For whoever runs vizzori: something is wrong with it. */
      readonly warning: string | undefined;
      readonly report: (news: News) => readonly Paragraph[];
    }
  | { readonly ok: false; readonly problem: string };

function fromReason({
  commit,
  settings,
  reason,
}: Extract<MessageSource, { readonly kind: "reason" }>): Made {
  return {
    ok: true,
    reviewer: undefined,
    result: { commit, happened: false, found: [], most: 0 },
    settings,
    beganAt: undefined,
    warning: undefined,
    report: ({ earlier }) => [[noReview(reason)], ...showEarlier(earlier)],
  };
}

async function fromRecord(
  name: string,
  {
    definitions,
    place,
  }: Pick<HostAccess, "place"> & Pick<Release, "definitions">,
  surroundings: Surroundings,
): Promise<Made> {
  const file = resolve(surroundings.folder, name);
  const stored = readRecord(await readFile(file, "utf8"));
  if (stored === undefined)
    return { ok: false, problem: `${file} is no record that can be read.` };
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
    reviewer: id,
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
    warning:
      withheld === 0
        ? undefined
        : `${count(withheld, "finding")} did not pass the last check. ${withheld === 1 ? "It is" : "They are"} only in the record.`,
    report: (news) => publicReportOf(record, news),
  };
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
