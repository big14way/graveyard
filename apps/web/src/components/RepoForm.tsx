"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { REPO_FORMAT_MESSAGE, parseRepoInput } from "@/lib/repo";

/** Requirement 1.1 / 1.2: take a repository URL or slug, reject anything else with the expected format. */
export function RepoForm({ initial = "", compact = false }: { initial?: string; compact?: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const errorId = useId();

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const ref = parseRepoInput(value);
    if (!ref) {
      setError(REPO_FORMAT_MESSAGE);
      return;
    }
    setError(undefined);
    setBusy(true);
    router.push(`/r/${ref.owner}/${ref.name}`);
  };

  return (
    <form className={compact ? "repo-form compact" : "repo-form"} onSubmit={submit} noValidate>
      <label htmlFor={inputId} className={compact ? "sr-only" : "repo-label"}>
        GitHub repository
      </label>
      <div className="repo-row">
        <input
          id={inputId}
          name="repo"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="owner/repo or https://github.com/owner/repo"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(undefined);
          }}
          aria-invalid={error !== undefined}
          aria-describedby={error ? errorId : undefined}
        />
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Digging..." : compact ? "Dig" : "Raise the dead"}
        </button>
      </div>
      {error && (
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
