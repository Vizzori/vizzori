import { join } from "node:path";
import {
  divides,
  emptyFolder,
  HURRIED,
  start,
  type Ended,
  type Files,
  type Started,
} from "../command/command.ts";
import { TOKEN } from "../model/names.ts";
import { startStub, type Stub, type StubStep } from "../model/stub.ts";
import type { TestRepository } from "../think/repository.ts";
import type { HostName } from "./dialects.ts";
import {
  READ_TOKEN,
  startHost,
  VIZZORI,
  WRITE_TOKEN,
  type FakeHost,
} from "./fake-host.ts";

export interface PullRequestDesk {
  readonly host: FakeHost;
  readonly run: Stub;
  readonly repository: TestRepository;
  /** Where the command keeps its records and the code it fetched. */
  readonly state: string;
  /** Somewhere outside every repository. */
  readonly folder: string;
  readonly environment: Readonly<Record<string, string>>;
  start(...more: string[]): Started;
  review(...more: string[]): Promise<Ended>;
  /** What vizzori wrote, in the order it was written, with its comments about something new. */
  messages(): readonly string[];
  /** The one message there is. */
  message(): string;
  /** Another commit in the pull request. Returns its name. */
  push(files: Files): string;
}

/** All that the review of a pull request needs: a host with one, and a model that answers by the steps. */
export async function pullRequestDesk(
  name: HostName,
  steps: readonly StubStep[],
  repository: TestRepository = divides(),
): Promise<PullRequestDesk> {
  const [host, run] = await Promise.all([
    startHost(name, repository),
    startStub(steps),
  ]);
  const state = emptyFolder();
  const folder = emptyFolder();
  const environment = {
    ...HURRIED,
    VIZZORI_MODEL_URL: run.url,
    VIZZORI_MODEL_TOKEN: TOKEN,
    VIZZORI_HOST_URL: host.url,
    VIZZORI_HOST_READ_TOKEN: READ_TOKEN,
    VIZZORI_HOST_WRITE_TOKEN: WRITE_TOKEN,
    XDG_STATE_HOME: state,
  };
  const begin = (...more: string[]): Started =>
    start(["review", "--pull-request", host.link, ...more], {
      folder,
      environment,
    });
  const messages = (): readonly string[] =>
    host.state.comments
      .filter(({ author }) => author === VIZZORI)
      .map(({ body }) => body);
  return {
    host,
    run,
    repository,
    state: join(state, "vizzori"),
    folder,
    environment,
    start: begin,
    review: (...more) => begin(...more).ended,
    messages,
    message() {
      const [message, ...others] = messages().filter((body) =>
        body.split(/\r?\n/).includes("<!-- vizzori: review -->"),
      );
      if (message === undefined || others.length > 0)
        throw new Error(`${others.length} messages too many, or none at all`);
      return message;
    },
    push(files) {
      repository.git("switch", "--quiet", "my-branch");
      repository.write(files);
      repository.commit();
      repository.git("switch", "--quiet", "main");
      return host.push();
    },
  };
}
