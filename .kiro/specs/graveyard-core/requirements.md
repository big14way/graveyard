# Requirements Document

## Introduction

Graveyard analyses a JavaScript/TypeScript GitHub repository and renders its code-health findings as a haunted pixel-art graveyard. Ghosts are dead code, haunted houses are files with a bus factor of one, cursed files are bug-prone hotspots, and graves are abandoned branches. Every finding carries evidence, and dead code can be "exorcised" through a pull request that must pass the repository's own CI.

## Glossary

- **Engine**: the analysis package that produces findings from a repository checkout.
- **Finding**: one detected issue with a kind, location, evidence and confidence.
- **Ghost**: a dead export or unused file.
- **Haunted house**: a file whose dominant author owns at least 80% of its lines and has not committed to the repository in at least 180 days.
- **Cursed file**: a file ranking in the top 10% by change count over the last 12 months that also appears in at least 3 bug-fix commits.
- **Grave**: a branch not merged into the default branch with no commits in at least 90 days.
- **Bug-fix commit**: a commit whose subject matches `/\b(fix|fixes|fixed|bug|hotfix|revert|regression)\b/i`.
- **Confidence**: `certain` or `uncertain`, assigned by the rules in the safe-deletion steering file.
- **Exorcism**: removing a ghost via a draft pull request.

## Requirements

### Requirement 1: Load a repository

**User Story:** As a developer, I want to paste a GitHub URL and get my graveyard, so that I can see my repository's health without installing anything.

#### Acceptance Criteria

1. WHEN a user submits a public GitHub repository URL THE SYSTEM SHALL fetch the default branch and the last 12 months of history and start analysis.
2. WHEN the input is not a valid `github.com/<owner>/<repo>` URL or `owner/repo` string THE SYSTEM SHALL reject it with a message stating the expected format.
3. WHEN the repository has more than 5,000 JS/TS source files THE SYSTEM SHALL stop and tell the user the size limit.
4. WHEN the repository contains no JS/TS source files THE SYSTEM SHALL tell the user that only JavaScript and TypeScript are supported.
5. WHEN results exist in the cache for the same `owner/repo@sha` THE SYSTEM SHALL return them without re-analysing.
6. WHILE analysis is running THE SYSTEM SHALL show the current stage (cloning, building graph, reading history, scoring).

### Requirement 2: Detect ghosts (dead code)

**User Story:** As a maintainer, I want to find exports and files nothing uses, so that I can delete code safely.

#### Acceptance Criteria

1. THE SYSTEM SHALL build an import graph from all JS/TS source files using the repository's `tsconfig.json` path aliases where present.
2. WHEN an exported symbol is not imported by any other module and is not reachable from an entry point THE SYSTEM SHALL report it as a ghost.
3. WHEN a source file is not reachable from any entry point and is not imported by any module THE SYSTEM SHALL report it as an unused-file ghost.
4. THE SYSTEM SHALL treat as entry points every file listed in the safe-deletion steering rules (package entries, framework conventions, tests, configs, generated files).
5. IF any downgrade rule in the safe-deletion steering applies THEN THE SYSTEM SHALL mark the ghost `uncertain`.
6. THE SYSTEM SHALL include for each ghost the file path, line, symbol name, last-modified date and the reason it was flagged.

### Requirement 3: Detect haunted houses (bus factor)

**User Story:** As an engineering lead, I want to see files only one person understands, so that I can spread knowledge before that person is unavailable.

#### Acceptance Criteria

1. THE SYSTEM SHALL compute per-file authorship from added lines in `git log --numstat` over the full fetched history, merging author identities that share an email.
2. WHEN one author accounts for at least 80% of a file's added lines AND that author has no commit in the repository in the last 180 days THE SYSTEM SHALL report the file as a haunted house.
3. THE SYSTEM SHALL include the owner's share as a percentage and the date of their last commit.
4. THE SYSTEM SHALL ignore files with fewer than 20 added lines in total.

### Requirement 4: Detect cursed files (hotspots)

**User Story:** As a developer, I want to know which files keep breaking, so that I review changes to them more carefully.

#### Acceptance Criteria

1. THE SYSTEM SHALL count commits per file over the last 12 months, excluding merge commits.
2. THE SYSTEM SHALL classify commits as bug-fix commits using the glossary pattern.
3. WHEN a file is in the top 10% by change count AND appears in at least 3 bug-fix commits THE SYSTEM SHALL report it as cursed.
4. THE SYSTEM SHALL include the change count, bug-fix count and the three most recent bug-fix commit subjects.

### Requirement 5: Detect graves (abandoned branches)

**User Story:** As a maintainer, I want to see stale branches, so that I can merge or delete them.

#### Acceptance Criteria

1. THE SYSTEM SHALL list branches through the GitHub API.
2. WHEN a branch is not merged into the default branch AND its latest commit is at least 90 days old THE SYSTEM SHALL report it as a grave.
3. THE SYSTEM SHALL include the branch name, last commit date, last author and commits behind the default branch.
4. IF the GitHub API rate limit is reached THEN THE SYSTEM SHALL skip graves and tell the user, without failing the rest of the analysis.

### Requirement 6: The graveyard scene

**User Story:** As a user, I want to explore findings as a haunted graveyard, so that problems are fast and memorable to spot.

#### Acceptance Criteria

1. THE SYSTEM SHALL render one sprite per finding: ghost, haunted house, cursed file (cursed tombstone) or grave.
2. THE SYSTEM SHALL group sprites by top-level directory into graveyard plots labelled with the directory name, splitting a directory one level deeper WHEN it holds more than half of the findings.
3. WHEN a user clicks a sprite THE SYSTEM SHALL open an evidence panel showing every field of that finding.
4. THE SYSTEM SHALL render `uncertain` ghosts visibly fainter than `certain` ghosts.
5. THE SYSTEM SHALL show a summary bar with the count of each finding kind and the total lines of dead code.
6. THE SYSTEM SHALL be operable by keyboard: arrow keys move between sprites and Enter opens the evidence panel.
7. WHEN the user's system requests reduced motion THE SYSTEM SHALL disable ambient animations.

### Requirement 7: Boring mode

**User Story:** As a manager, I want the same findings as a plain table, so that I can read and share them without the theme.

#### Acceptance Criteria

1. THE SYSTEM SHALL offer a toggle between the graveyard scene and a table view of the same findings.
2. THE SYSTEM SHALL let the user sort the table by kind, path, confidence and date.
3. THE SYSTEM SHALL let the user export findings as JSON and CSV.

### Requirement 8: Exorcise a ghost

**User Story:** As a maintainer, I want to remove a ghost with one click, so that cleanup is safe and quick.

#### Acceptance Criteria

1. WHILE a ghost is `uncertain` THE SYSTEM SHALL disable exorcism for it and explain why.
2. WHEN a user exorcises a `certain` ghost THE SYSTEM SHALL build a patch that removes only that export or file and any imports made unused by the removal.
3. WHEN the patch is built THE SYSTEM SHALL push it to a new branch on the user's fork and open a draft pull request describing the evidence.
4. WHEN the repository's CI checks on that pull request all pass THE SYSTEM SHALL mark the pull request ready for review.
5. IF any CI check fails THEN THE SYSTEM SHALL leave the pull request as a draft and show the failing check to the user.
6. THE SYSTEM SHALL require the user to sign in with GitHub before exorcism and SHALL NOT store their token beyond the session.

### Requirement 9: CLI and GitHub Action

**User Story:** As a team, I want Graveyard in our workflow, so that new ghosts are caught when they are created.

#### Acceptance Criteria

1. THE SYSTEM SHALL provide a CLI command `graveyard analyze <path>` that writes `graveyard.json` with all findings.
2. THE SYSTEM SHALL provide a GitHub Action that runs on pull requests.
3. WHEN a pull request introduces a new ghost THE SYSTEM SHALL comment on the pull request naming the symbol and file.
4. WHEN a pull request modifies a cursed file THE SYSTEM SHALL comment naming the file and its bug-fix count.
5. THE SYSTEM SHALL update its single existing comment on later pushes instead of adding new comments.

### Requirement 10: Accuracy

**User Story:** As a judge or user, I want proof the findings are correct, so that I can trust them.

#### Acceptance Criteria

1. THE SYSTEM SHALL ship a benchmark script that runs the engine against pinned public repositories and samples ghost findings reproducibly.
2. THE SYSTEM SHALL record precision per repository in `docs/accuracy.md`.
3. THE SYSTEM SHALL reach at least 95% precision on `certain` ghosts across the benchmark before release.
