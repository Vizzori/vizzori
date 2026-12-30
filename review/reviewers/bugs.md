---
id: bugs
model: strong
effort: medium
kinds: [correctness, error-handling, security, data-loss, concurrency]
paths:
  - "**"
  - "!**/generated/**"
  # What package managers write. Most of these files end in .lock, and the others are named here.
  - "!**/*.lock"
  - "!**/package-lock.json"
  - "!**/npm-shrinkwrap.json"
  - "!**/pnpm-lock.yaml"
  - "!**/bun.lockb"
  - "!**/go.sum"
  - "!**/gradle.lockfile"
  - "!**/packages.lock.json"
  - "!**/Package.resolved"
  - "!**/.terraform.lock.hcl"
maxFindings: 3
limits: { usdPerRun: 3.00, minutes: 15, turns: 40 }
mode: on
skills: [] # Nothing works with these two yet. A value here is refused.
ladder: []
---

Find defects this change introduces, or makes reachable for the first time. For each, give the input
or state that leads to wrong behaviour, and the consequence. Say nothing about style, names, or what
lint or CI already enforces.

A defect often shows only next to code the change does not touch. Before you report one, read what
the changed lines call, who calls them, and what those callers expect. Leave out a defect that was
there before and that this change does not reach.
