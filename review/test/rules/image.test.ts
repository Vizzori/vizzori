import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const read = (name: string): string =>
  readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");

test("the image has every file that belongs to the program", () => {
  const { files }: { readonly files: readonly string[] } = JSON.parse(
    read("package.json"),
  );
  const copied = [
    ...read("Dockerfile").matchAll(/^COPY --from=build \/app\/(\S+) /gm),
  ].map(([, name]) => name);

  expect(files.length).toBeGreaterThan(0);
  expect(copied).toEqual(expect.arrayContaining([...files]));
});
