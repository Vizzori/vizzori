import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { keptCode } from "../../code/kept.ts";
import { readHostAccess, type HostAccess } from "../../host/address.ts";
import { checkAgain } from "../../publish/check.ts";
import {
  findMessage,
  writeMessage,
  type Message,
} from "../../publish/message.ts";
import { readRecord } from "../../record/read.ts";
import type { ReviewerDefinition } from "../../reviewer/definition.ts";
import { gitOf, messageOf, type Answer, type Surroundings } from "../answer.ts";
import { count, indent, noReview, publicReportOf } from "../report.ts";
import { readRelease, stateFolder } from "../review/conduct.ts";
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
        : fromReason(source, definition);
    if (!made.ok) return notWritten(made.problem);
    const { message, warning } = made;
    const written = await writeMessage(place.messages(key), message, cancel);
    if (!written.ok) return notWritten(whyNot(written));
    const out = `Message: ${written.value}\n`;
    return warning === undefined
      ? { code: 0, out }
      : { code: 1, out, err: `${warning}\n` };
  } catch (error) {
    return notWritten(cancel.aborted ? "it was stopped." : messageOf(error));
  }
}

/** `vizzori review publish --check`: a review nobody could be told of would cost as much as any other. */
export async function checkAccess(
  link: string,
  { environment, cancel }: Surroundings,
): Promise<Answer> {
  const host = readHostAccess(environment, link, "write");
  if (!host.ok) return { code: 1, err: `${host.problem}\n` };
  const { place, key } = host.access;
  const found = await findMessage(place.messages(key), cancel);
  return found.ok ? { code: 0 } : { code: 1, err: `${whyNot(found)}\n` };
}

type Made =
  | {
      readonly ok: true;
      readonly message: Message;
      /** For whoever runs vizzori: something is wrong with it. */
      readonly warning: string | undefined;
    }
  | { readonly ok: false; readonly problem: string };

function fromReason(
  source: Extract<MessageSource, { readonly kind: "reason" }>,
  { id }: ReviewerDefinition,
): Made {
  const { commit, settings, reason } = source;
  const report = [{ untrusted: noReview(reason) }];
  const message = { reviewer: id, commit, settings, report };
  return { ok: true, message, warning: undefined };
}

async function fromRecord(
  name: string,
  {
    definition: { id, kinds },
    place,
  }: Pick<HostAccess, "place"> & { readonly definition: ReviewerDefinition },
  surroundings: Surroundings,
): Promise<Made> {
  const file = resolve(surroundings.folder, name);
  const stored = readRecord(await readFile(file, "utf8"));
  if (stored === undefined)
    return { ok: false, problem: `${file} is no record that can be read.` };
  const checked = await checkAgain(
    stored,
    {
      code: keptCode(stateFolder(surroundings), place),
      program: gitOf(surroundings),
      kinds,
    },
    surroundings.cancel,
  );
  if (!checked.ok) return checked;
  const { record, withheld } = checked;
  const warning =
    withheld === 0
      ? undefined
      : `${count(withheld, "finding")} did not pass the last check. ${withheld === 1 ? "It is" : "They are"} only in the record.`;
  const { head, sources } = record;
  const paragraphs = [
    ...(warning === undefined ? [] : [warning]),
    ...publicReportOf(record),
  ];
  return {
    ok: true,
    warning,
    message: {
      reviewer: id,
      commit: head,
      settings: sources.file ?? "the release",
      report: paragraphs.map((untrusted) => ({ untrusted })),
    },
  };
}

const notWritten = (problem: string): Answer => ({
  code: 1,
  err: `The message was not written: ${indent(problem).trimStart()}\n`,
});
