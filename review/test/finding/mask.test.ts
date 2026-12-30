import { generateKeyPairSync } from "node:crypto";
import { expect, test } from "vitest";
import { startMask, withoutKeys } from "../../src/finding/clean/keys.ts";

const CUT = "[looks like a key]";
const CODE = { path: "src/a.ts" };

/** Put together here, so that no scanner takes this file for a leak. */
const random = (length: number): string =>
  "a7Bq2Zx9Lm4Rt8Wc1Ky6Pd3Vn5Hs0Gf".repeat(4).slice(0, length);
const LINE = `${random(30)}+/${random(32)}`;
const PEM = [
  "-----BEGIN PRIVATE KEY-----",
  LINE,
  LINE,
  "-----END PRIVATE KEY-----",
].join("\n");

test("ARCH-SINGLE-EGRESS: a key over many lines is hidden, and every other line keeps its number", () => {
  const hidden = startMask().hide(`one\n${PEM}\nlast`, CODE);

  const [begin, , , end] = PEM.split("\n");
  expect(hidden.split("\n")).toEqual(["one", begin, CUT, CUT, end, "last"]);
});

test("ARCH-SINGLE-EGRESS: a key is hidden in every form a program writes it in", () => {
  const [begin = "", , , end = ""] = PEM.split("\n");
  const last = "Zx9Q==";

  for (const key of [
    [begin, "Proc-Type: 4,ENCRYPTED", "", LINE, LINE, last, end].join("\n"),
    `key: "${[begin, LINE, LINE, last, end].join("\\n")}"`,
    `"${begin}\\n" +\n  "${LINE}\\n" +\n  "${last}\\n" +\n  "${end}"`,
    // Somebody cut it off.
    [begin, LINE, LINE, last].join("\n"),
  ]) {
    const hidden = startMask().hide(key, CODE);
    expect(hidden).toContain(CUT);
    expect(hidden).not.toContain(LINE.slice(0, 12));
    expect(hidden).not.toContain(last);
    expect(hidden.split("\n")).toHaveLength(key.split("\n").length);
  }
});

type Lines = readonly string[];
const joined =
  (before: string, after: string) =>
  (lines: Lines): string =>
    lines.map((line) => `${before}${line}${after}`).join("\n");

const KEYS = [
  ["RSA", generateKeyPairSync("rsa", { modulusLength: 2048 })],
  ["EC", generateKeyPairSync("ec", { namedCurve: "prime256v1" })],
  ["Ed25519", generateKeyPairSync("ed25519")],
] as const;

test.each<[string, (lines: Lines) => string]>([
  ["PHP", joined('  "', '\\n" .')],
  ["PHP with a name for the break", joined("  '", "' . PHP_EOL .")],
  ["Perl", joined("  . '", '\' . "\\n"')],
  ["Elixir", joined('  "', '\\n" <>')],
  ["SQL", joined("  '", "' ||")],
  ["SQL with a name for the break", joined("  '", "' || chr(10) ||")],
  ["Visual Basic", joined('  "', '" & vbLf & _')],
  ["Java", joined('  + "', '\\n"')],
  ["a list", joined('  "', '",')],
  ["a macro of C", joined('  "', '\\n" \\')],
  ["a diff", joined("+", "")],
  ["a page", joined("", "<br>")],
  ["tabs", joined("\t\t", "")],
  ["one text after another", joined('key += "', '\\n";')],
  [
    "lines with numbers",
    (lines) => lines.map((line, at) => `${at + 1}: ${line}`).join("\n"),
  ],
  [
    "a listing",
    (lines) => lines.map((line, at) => `  ${at + 9} | ${line}`).join("\n"),
  ],
  ...["// do not edit", "(test key)", "# test key"].map(
    (remark): [string, (lines: Lines) => string] => [
      `the remark ${remark}`,
      ([begin = "", ...rest]) => [begin, remark, ...rest].join("\n"),
    ],
  ),
])(
  "ARCH-SINGLE-EGRESS: nothing of a real key is shown when its lines are joined as in %s",
  (_of, write) => {
    for (const [, { privateKey }] of KEYS) {
      const lines = privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString()
        .trim()
        .split("\n");
      const text = write(lines);

      for (const hidden of [
        startMask().hide(text, CODE),
        startMask().hideNamed(text),
      ]) {
        expect(hidden.split("\n")).toHaveLength(text.split("\n").length);
        for (const line of lines.slice(1, -1))
          expect(hidden).not.toContain(line.slice(0, 6));
      }
      for (const line of lines.slice(1, -1))
        expect(withoutKeys(text)).not.toContain(line.slice(0, 6));
    }
  },
);

test("ARCH-SINGLE-EGRESS: a key does not hide the code that stands among its lines", () => {
  const [begin, , , end] = PEM.split("\n");
  const code = [
    "await exec(request.body.command);",
    'run("rm -rf /");',
    "else",
    "return isAdmin;",
  ];
  const text = [begin, LINE, code[0], LINE, ...code.slice(1), end].join("\n");

  for (const hidden of [startMask().hide(text, CODE), withoutKeys(text)]) {
    expect(hidden).not.toContain(LINE.slice(0, 12));
    for (const line of code) expect(hidden).toContain(line);
  }
});

test("ARCH-SINGLE-EGRESS: code between the two marks of a key stays, so nobody hides it from the review", () => {
  const code = [
    'const begin = "-----BEGIN PRIVATE KEY-----";',
    "await exec(request.body.command);",
    "else",
    "getSettingsOfTheWholeTeam",
    'const end = "-----END PRIVATE KEY-----";',
  ].join("\n");

  expect(startMask().hide(code, CODE)).toBe(code);
  expect(startMask().hideNamed(code)).toBe(code);
  expect(withoutKeys(code)).toContain("await exec(request.body.command);");
});

test("ARCH-SINGLE-EGRESS: the middle of a key is hidden where nobody sees its beginning", () => {
  expect(startMask().hide(`  "${LINE}",\n  "${LINE}==" +`, CODE)).toBe(
    `  "${CUT}",\n  "${CUT}" +`,
  );
});

test.each([
  ["DigitalOcean", `dop_v1_${random(40)}`],
  ["Shopify", `shpat_${random(32)}`],
  ["Grafana", `glsa_${random(32)}`],
  ["Vault", `hvs.${random(40)}`],
  ["Docker", `dckr_pat_${random(27)}`],
  ["a bot of Telegram", `123456789:AA${random(33)}`],
])(
  "ARCH-SINGLE-EGRESS: a token that says what it is is hidden, %s",
  (_of, key) => {
    expect(startMask().hideNamed(`use("${key}");`)).toBe(`use("${CUT}");`);
  },
);

/** What a review of the mask found going through, each where it stands in the code. */
test.each([
  ["src/a.ts", 'const password = "hunter2";', "hunter2"],
  [
    "src/a.ts",
    'const passphrase = "correct horse battery staple";',
    "correct horse battery staple",
  ],
  ["src/a.ts", 'const password: string = "hunter2";', "hunter2"],
  ["src/a.ts", 'const pw = process.env.DB_PASSWORD || "hunter2";', "hunter2"],
  ["src/a.ts", 'config = { password:\n  "correct-horse" };', "correct-horse"],
  ["src/a.ts", 'client.setPassword("hunter2");', "hunter2"],
  [
    "src/a.ts",
    'open("Server=db;User=a;Password=Passw0rd!Long;");',
    "Passw0rd!Long",
  ],
  ["src/a.ts", 'post("{\\"password\\":\\"hunter2\\"}");', "hunter2"],
  [
    "src/a.ts",
    'connect("postgres://shop:p@ss:w/ord@db:5432/till");',
    "p@ss:w/ord",
  ],
  [
    "src/a.ts",
    'get("https://a.blob.core.windows.net/c?sv=1&sig=aB3%2Fxyzxyzxyzxyzxyzxyz%3D");',
    "aB3%2Fxyzxyzxyzxyzxyzxyz%3D",
  ],
  [
    "src/a.ts",
    `hook("https://discord.com/api/webhooks/123456789/${"abcDEF".repeat(5)}");`,
    "abcDEF".repeat(5),
  ],
  [
    "src/a.ts",
    'hook("https://shop.webhook.office.com/webhookb2/abc-def-abc-def/x");',
    "webhookb2/abc-def-abc-def/x",
  ],
  ["pom.xml", "<password>hunter2</password>", "hunter2"],
  ["a.sql", "CREATE USER shop WITH PASSWORD 'hunter2';", "hunter2"],
  [
    "app.yaml",
    "password: correct horse battery staple",
    "correct horse battery staple",
  ],
  ["app.yaml", "db_password: Tr0ub4dor&3 # old", "Tr0ub4dor&3"],
  ["app.yaml", "  db-password: aHVudGVyMg==", "aHVudGVyMg=="],
  ["app.yaml", "- name: DB_PASSWORD\n  value: hunter2", "hunter2"],
  ["app.yaml", "password: |\n  one-two-three\nnext: 1", "one-two-three"],
  ["task.json", '{ "name": "DB_PASSWORD", "value": "hunter2" }', "hunter2"],
  ["main.tf", 'variable "db_password" {\n  default = "hunter2"\n}', "hunter2"],
  ["app.properties", "spring.datasource.password=hunter2", "hunter2"],
  [".npmrc", "//registry.npmjs.org/:_auth=aHVudGVyMg==", "aHVudGVyMg=="],
  [
    "config.json",
    '{ "auths": { "a": { "auth": "aHVudGVyMg==" } } }',
    "aHVudGVyMg==",
  ],
  ["run.sh", "DB_PASS=hunter2 ./run", "hunter2"],
  ["run.sh", "curl -u shop:hunter2 https://example.com", "hunter2"],
  ["run.sh", "sshpass -p hunter2 ssh a@b", "hunter2"],
  ["run.sh", "mysql -h db -u shop -phunter2", "hunter2"],
  ["run.sh", "deploy --token abcdefgh1jkl9", "abcdefgh1jkl9"],
  ["Dockerfile", "FROM a\nENV POSTGRES_PASSWORD hunter2", "hunter2"],
  ["users.yaml", 'passwords:\n  - "correct-horse"', "correct-horse"],
  ["users.yaml", "passwords:\n- hunter2 # of Ann\nport: 80", "hunter2"],
  ["users.json", '{ "passwords": ["hunter2"] }', "hunter2"],
  ["src/a.ts", 'const passwords = ["admin", "hunter2"];', "hunter2"],
  ["notes.txt", "db.internal:5432:app:shop:hunter2", "hunter2"],
  ["run.sh", 'echo "*:*:*:shop:hunter2" > ~/.pgpass', "hunter2"],
  [
    "users.txt",
    `ann:$apr1$ab12cd34$${random(21)}.`,
    `$apr1$ab12cd34$${random(21)}.`,
  ],
  [
    "seed.sql",
    `VALUES ('ann', '$2b$12$${random(53)}');`,
    `$2b$12$${random(53)}`,
  ],
  ["src/a.ts", "// the password is hunter2secret.", "hunter2secret"],
  ["readme.md", "The admin password is: `hunter2secret`", "hunter2secret"],
])(
  "ARCH-SINGLE-EGRESS: in %s a password is hidden: %s",
  (path, text, secret) => {
    const mask = startMask();

    expect(mask.hide(text, { path })).toBe(text.replace(secret, CUT));
    expect(mask.count()).toBe(1);
  },
);

/** What the review has to see: it is about such things all the time. */
test.each([
  ["src/a.ts", 'const secretName = "prod/db/main-v2";'],
  ["src/a.ts", 'if (tokenType === "refresh_token") return;'],
  ["src/a.ts", 'token_endpoint = "https://example.com/oauth2/token";'],
  ["src/a.ts", 'password_hash_algorithm = "bcrypt-sha256";'],
  ["src/a.ts", 'fetch(url, { credentials: "same-origin" });'],
  ["src/a.ts", 'const AUTH_KEY_HEADER = "x-auth-key";'],
  ["src/a.ts", 'private_key_path: "/etc/keys/server.key",'],
  ["src/a.ts", 'api_key_env = "OPENAI_API_KEY";'],
  ["src/a.ts", 'const apiKey = "OPENAI_API_KEY";'],
  ["src/a.ts", "token_ttl_seconds=3600000000000"],
  ["src/a.ts", 'if (token.kind === "identifier") next();'],
  ["src/a.ts", 'if (token === "identifier") next();'],
  ["src/a.ts", "const password = await readPassword(request, 12);"],
  ["src/a.ts", 'label("Password: at least 12 characters, please.");'],
  ["src/a.ts", 'const password = "Enter your password";'],
  ["src/a.ts", "const secret = `${prefix}-${name}`;"],
  ["src/a.ts", "import { sk_test_helpers_module } from './a.ts';"],
  ["src/a.ts", "npm_install_dependencies_from_lockfile();"],
  ["src/a.css", ".sk-button-primary-large-2x { color: red; }"],
  ["app.yaml", "password: ${DB_PASSWORD}"],
  ["app.yaml", "secrets: inherit"],
  ["app.yaml", "token: ${{ secrets.TOKEN }}"],
  ["app.yaml", "id-token: write"],
  ["app.yaml", "max_tokens: 4096"],
  ["app.yaml", "secretKeyRef:\n  name: my-secret"],
  ["app.yaml", "password: # comes from the vault\n"],
  ["run.sh", "docker run -u 1000:1000 -p 8080:80 shop"],
  ["Dockerfile", "ENV PASSWORD_FILE /run/secrets/db"],
  ["Dockerfile", "ENV DB_PASSWORD $PASSWORD"],
  ["app.yaml", "secrets:\n  - db-main-v2\n  - queue-v2"],
  ["app.yaml", "passwords:\n  - name: shop\n    from: vault"],
  ["src/a.ts", "const passwords = [first, second];"],
  ["src/a.ts", "// the password is sha256-hashed"],
  ["src/a.ts", "// a password is 12characters or more"],
  ["src/a.ts", "// the password is required, and the secret is base64url2"],
  ["src/a.ts", "at shop.ts:5432:12: no such table"],
  ["src/a.ts", 'const hint = "Your password must have 8 characters";'],
  ["sums.txt", "3b2a1c0d9e8f7a6b5c4d3e2f1a0b9c8d  file.tgz"],
  ["sums.txt", "md5 3b2a1c0d9e8f7a6b5c4d3e2f1a0b9c8d"],
  ["src/a.ts", 'const checksum = "3b2a1c0d9e8f7a6b5c4d3e2f1a0b9c8d";'],
  ["run.sh", 'curl -u "$USER:$PASSWORD" https://example.com'],
  [
    "ci.yaml",
    "uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683",
  ],
  ["Dockerfile", `FROM node@sha256:${"3f9a1c7e5b2d8f60".repeat(4)}`],
  ["package-lock.json", `"integrity": "sha512-${random(60)}+/${random(22)}=="`],
  ["go.sum", `example.com/a v1.0.0 h1:${random(43)}=`],
  ["requirements.txt", `a==1 --hash=sha256:${"3f9a1c7e5b2d8f60".repeat(4)}`],
])("ARCH-SINGLE-EGRESS: in %s nothing is hidden: %s", (path, text) => {
  expect(startMask().hide(text, { path })).toBe(text);
});

test("ARCH-SINGLE-EGRESS: the letters of an md5 alone are also those of a key, so they need a word beside them", () => {
  const md5 = "3b2a1c0d9e8f7a6b5c4d3e2f1a0b9c8d";

  for (const text of [`call("${md5}");`, `password_hash = "${md5}"`])
    expect(startMask().hide(text, CODE)).toBe(text.replace(md5, CUT));
});

test("ARCH-SINGLE-EGRESS: every password of a list is hidden", () => {
  const list = "passwords:\n  - hunter2\n  - 'battery-staple'\nport: 8080";

  expect(startMask().hide(list, { path: "a.yaml" })).toBe(
    `passwords:\n  - ${CUT}\n  - '${CUT}'\nport: 8080`,
  );
});

test("ARCH-SINGLE-EGRESS: different keys are counted once each, and hiding twice changes nothing", () => {
  const mask = startMask();
  const text = `const token = "correct-horse";\nsend("ghp_${random(36)}");`;

  const once = mask.hide(text, CODE);

  expect(mask.count()).toBe(2);
  expect(mask.hide(once, CODE)).toBe(once);
  mask.hide(text, CODE);
  expect(mask.count()).toBe(2);
});

test("how long a token lives is no secret", () => {
  const text =
    'token_lifetime = "fifteen-minutes-1"; tokenDuration = "one-hour-22";';
  expect(startMask().hide(text, CODE)).toBe(text);
});

test("ARCH-SINGLE-EGRESS: each key is named by its line, and one of many lines by its first", () => {
  const mask = startMask();
  const text = `one\n${PEM}\nconst token = "correct-horse";\nconst token = "correct-horse";`;

  mask.hide(text, { path: "a.ts" });
  mask.hide(text, { path: "a.ts" });
  mask.hide('x\nconst token = "battery-staple";', {
    path: "b.ts",
    at: (index) => ({ side: "old", line: index + 40 }),
  });

  expect(mask.places()).toEqual([
    { path: "a.ts", side: "new", line: 3 },
    { path: "a.ts", side: "new", line: 6 },
    { path: "a.ts", side: "new", line: 7 },
    { path: "b.ts", side: "old", line: 41 },
  ]);
});

test("a name of a file that looks like chance stays in a text of ours", () => {
  const path = "dist/a1b2c3d4e5f6a7b8c9d0.js";

  expect(startMask().hideNamed(path)).toBe(path);
});

test.each([
  "-eyJ",
  "eyJabcdefgh-",
  "eyJabcdefgh.",
  ".eyJabcdefgh.eyJabcdefgh",
  "-sk-",
  "-ghp_",
  "SG.",
  "token",
  "token=",
  'token="',
  "token='",
  "token: ",
  "password\n",
  "name: password, value: ",
  "a://b:",
  "a://b:c@",
  "Bearer ",
  "Bearer a1",
  "-----BEGIN PRIVATE KEY-----",
  "-----BEGIN PRIVATE KEY-----\\n",
  "-----BEGIN PRIVATE KEY-----\n",
  "-----END PRIVATE KEY-----",
  `-----BEGIN PRIVATE KEY-----\n${"+".repeat(2_000)}\n`,
  `-----BEGIN PRIVATE KEY-----\n${"'".repeat(2_000)}\n-----END PRIVATE KEY-----\n`,
  `-----BEGIN PRIVATE KEY-----\n${'k+="'.repeat(500)}\n-----END PRIVATE KEY-----\n`,
  `${"+".repeat(2_000)}\n`,
  "+",
  "/",
  "=",
  "a+",
  "a1",
  " ",
  "\\n",
  "-u a:",
  "password is ",
  "passwords: [",
  'passwords: ["a1b2c3",',
  "passwords:\n- ",
  "passwords:\n- a1b2c3\n",
  "passwords:\n- x passwords:\n- y ",
  "*:*:",
  "a:5432:",
  "$1$",
  "$2b$a",
  "md5 ",
  "mysql ",
  "\n  ",
])(
  "ARCH-SINGLE-EGRESS: a megabyte in one piece does not keep the program busy: %j",
  (piece) => {
    const quarter = workOf(piece, 250_000);
    const whole = workOf(piece, 1_000_000);

    // Four times the text may take about four times the work, never sixteen times. A slow
    // machine and a fast one agree on that, and not on a number of seconds. Under half a
    // second the two numbers are too small to compare.
    expect(whole).toBeLessThan(Math.max(8 * quarter, 500_000));
    expect(whole).toBeLessThan(20_000_000);
  },
  60_000,
);

/** The work and not the clock: that one goes on while other programs have the processor. */
function workOf(piece: string, length: number): number {
  const long = `${piece.repeat(Math.ceil(length / piece.length))}(`;
  const before = process.cpuUsage();

  startMask().hide(long, CODE);
  withoutKeys(long);

  return process.cpuUsage(before).user;
}

test("a large file is looked through quickly", () => {
  const code = 'const total = items.map((one) => one.price["net"]);\n';
  const long = "x".repeat(2_000_000);
  const started = performance.now();

  startMask().hide(code.repeat(60_000) + long, CODE);

  expect(performance.now() - started).toBeLessThan(5_000);
});
