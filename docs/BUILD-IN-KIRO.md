# Building Graveyard in Kiro

The Kiroween rules require the app to be built with Kiro, and judges read `/.kiro` and the write-up. Do the build in the **Kiro IDE**.

## One-time setup

1. Open `~/Developer/graveyard` in the Kiro IDE.
2. **Steering:** open the Kiro panel → Steering. You should see product, tech, structure (always), safe-deletion (file match) and accuracy (manual, use `#accuracy` in chat).
3. **Specs:** open the `graveyard-core` spec. Read requirements → design → tasks. Ask Kiro to refine anything you disagree with _before_ building; that refinement is itself good write-up material.
4. **Hooks:** open Agent Hooks and confirm the three hooks load: `engine-test-guard`, `safe-deletion-review`, `spec-sync`. If any shows a format error, recreate it from the panel using the same name, trigger and prompt (the panel writes the exact format your Kiro version expects).
5. **Add one hook from the panel:** a **manual / user-triggered** hook named `new-finding-rule` with this prompt:
   > Add a new finding rule. Ask me for: its name, what it detects, the evidence fields, and the sprite. Then: add the EARS requirement to requirements.md, the type to findings/types.ts, the detector with unit + property tests, the sprite in apps/web, and a row in the README table.
   > This is the "Kiro extends the product" feature to show in the demo.
6. **MCP:** in Settings, approve the `GITHUB_TOKEN` env var for MCP (a fine-grained token with read access to public repos is enough until exorcism). Context7 needs no key.

## Building

- Run tasks from `tasks.md` in order with **Start task**. Tasks marked `*` are the property-based tests: do them, they are the strongest Kiro-usage evidence.
- Stop at the checkpoints (tasks 7 and 14) and make sure everything is green.
- After each working task: commit and push.
- Use the Kiro CLI for at least one task (for example the accuracy benchmark) so the write-up can compare IDE vs CLI.

## Write-up material to collect as you go

- Screenshots of the spec, a hook firing, and a property test catching a bug (with the seed).
- `docs/kiro-usage.md` lines (the spec-sync hook prompts for these).
