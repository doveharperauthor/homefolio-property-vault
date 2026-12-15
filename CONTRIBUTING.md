# Contributing to DovePress

Thank you for helping DovePress. This file explains the deal in plain
words before you write any code.

## The deal

DovePress is free and open source under the AGPL-3.0 license (see
LICENSE). Anyone can use it, run it on their own computer, and read the
code. That does not change.

If you contribute code, you sign a short contributor agreement first
(see CLA.md). In plain words, the agreement says:

- You keep the copyright to your code.
- Your code stays available to everyone under AGPL-3.0 as part of
  DovePress.
- You also give the project owner the right to use your code under other
  terms, including in a paid version, without asking you again and
  without payment.

Why: DovePress is built and maintained by one person. A paid hosted
version may exist one day to cover costs. The agreement keeps that
possible without tracking down every contributor years later. If that
deal is not for you, that is fine — please do not contribute code.

You do not need to sign anything to report bugs, suggest ideas, or join
discussions. Only code and other material merged into the project needs
the agreement.

## How to sign

Follow the signing prompt on your first pull request. Signing once covers
all your future contributions.

## How to contribute

1. Open an issue first for anything larger than a small fix, so the work
   is agreed before you spend time on it.
2. Fork the repository and make your change on a branch.
3. Run the tests: `bun run test`. The full suite must pass.
4. Run the type check: `bun x tsc --noEmit`. It must report zero errors.
5. Open a pull request and describe what changed and why, in plain words.

## House rules

- Keep the app local-first. A book stays on the author's device. Features
  that send a manuscript to a server need discussion first.
- Never lose an author's work. Changes to saving, storage, import, or
  restore need tests for the failure cases, not only the success case.
- Plain words in the interface. Every line must make sense on first read.
- Documentation uses ASD-STE100 Simplified Technical English: short
  sentences, one idea per sentence, one term for one thing. Update the
  documentation in the same pull request as a behavior change.
