# Kiro CLI runs

The prompts given to the Kiro CLI and what it printed, unedited. Each run was started headless from the repository root:

```sh
kiro-cli chat --no-interactive --v3 --trust-workspace --trust-all-tools --model <model> < <prompt> > <log>
```

| Run     | Date       | Task in the spec                                  | Model              | Prompt                               | Log                            | Outcome                                                                                                                                                   |
| ------- | ---------- | ------------------------------------------------- | ------------------ | ------------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `t1`    | 2026-11-22 | 1: monorepo setup                                 | `qwen3-coder-next` | [t1.prompt.txt](t1.prompt.txt)       | [t1.log.txt](t1.log.txt)       | Committed after review fixes (`aa68dfb`)                                                                                                                  |
| `t2`    | 2026-11-22 | 2: engine types, fixture builder, generators      | not recorded       | [t2.prompt.txt](t2.prompt.txt)       | [t2.log.txt](t2.log.txt)       | Defects found in review; fixed by the next run                                                                                                            |
| `t2fix` | 2026-11-22 | 2: fixes from the review                          | not recorded       | [t2fix.prompt.txt](t2fix.prompt.txt) | [t2fix.log.txt](t2fix.log.txt) | Committed (`ce43eb4`)                                                                                                                                     |
| `t3`    | 2026-11-22 | 3: import graph and ghost detection               | `minimax-m2.5`     | [t3.prompt.txt](t3.prompt.txt)       | [t3.log.txt](t3.log.txt)       | Stopped at the monthly usage limit. Draft is commit `c5e3e60` on branch `kiro/task-3-wip`; the commit after it on that branch is the rewrite outside Kiro |
| `t12`   | 2026-12-02 | 12.1, 12.2: exorcism patch builder and Property 4 | `minimax-m2.5`     | [t12.prompt.txt](t12.prompt.txt)     | [t12.log.txt](t12.log.txt)     | Stopped at the monthly usage limit. Draft is commit `93f0ae5`, the tip of branch `kiro/task-12-wip`; rewritten outside Kiro on main                       |

The last lines of `t3.log.txt` and `t12.log.txt` show the usage-limit error that ended each run. What happened to each draft afterwards is in [../kiro-usage.md](../kiro-usage.md).
