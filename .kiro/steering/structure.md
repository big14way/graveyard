---
inclusion: always
---

# Repository structure

```
packages/
  engine/        # analysis: import graph, git history, findings. No UI, no Next.js.
    src/
      graph/     # module resolution + dead export / unused file detection
      history/   # git log parsing, ownership, hotspots
      branches/  # abandoned branch detection
      findings/  # Finding types, scoring, confidence
      exorcise/  # building dead-code removal patches
    test/
  cli/           # `graveyard analyze <path|owner/repo>` -> graveyard.json
  action/        # GitHub Action: comments on PRs that add ghosts or touch cursed files
apps/
  web/           # Next.js app: graveyard scene, evidence panel, boring mode, exorcise flow
docs/            # accuracy benchmark, write-ups, demo script
.kiro/           # specs, steering, hooks, MCP settings (must stay committed)
```

- Shared types live in `packages/engine/src/findings/types.ts`. The web app and Action import them; they never redefine them.
- The `.kiro/` directory is part of the submission. Never add it or its subfolders to `.gitignore`.
