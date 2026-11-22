---
inclusion: always
---

# Product: Graveyard

Graveyard turns a GitHub repository into an explorable, haunted pixel-art graveyard. Every spooky element is a **real, verifiable code-health finding**, and every finding can be acted on.

## Who it is for
Engineering teams and maintainers who inherit or run JavaScript/TypeScript codebases and want to find dead code, knowledge silos and risky files before they cause trouble.

## The mapping (never change a meaning without updating the spec)
| Element | Finding | Source of truth |
|---|---|---|
| Ghost | Dead export or unused file | Static import graph (TypeScript compiler API) |
| Haunted house | Bus factor of 1: one author owns >= 80% of a file's lines and has not committed in >= 180 days | `git log --numstat` authorship |
| Cursed file | Hotspot: high change frequency AND appears in bug-fix commits | `git log` message + file history |
| Grave | Abandoned branch: unmerged, no commit in >= 90 days | GitHub branches API |

## Product principles
1. **Accuracy over coverage.** A false ghost destroys trust. If confidence is low, show "uncertain" or drop the finding. Never present an AI guess as a fact.
2. **Evidence on every click.** Each finding shows file, line, last-touched date and why it was flagged.
3. **Safe exorcism.** Removing dead code goes through a pull request whose build and tests must pass before it is marked ready.
4. **Boring mode.** Every finding is also available as a plain sortable table. Same data, no theme.
5. **The theme serves the function.** Spooky visuals must make findings faster to see, never hide them.

## Non-goals (for the hackathon)
- Languages other than JS/TS.
- Repositories over 5,000 source files.
- 3D rendering.
