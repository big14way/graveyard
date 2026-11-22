import { expect, test } from "vitest";
import { ok, err, type Result, type AnalyzeError } from "../src/findings";

test("ok() creates a success result", () => {
  const result = ok<string, Error>("success");
  expect(result).toEqual({ ok: true, value: "success" });
});

test("err() creates an error result", () => {
  const result = err<string, Error>(new Error("failed"));
  expect(result).toEqual({ ok: false, error: new Error("failed") });
});

test("Result type alias works correctly", () => {
  const success: Result<string, Error> = { ok: true, value: "ok" };
  const failure: Result<string, Error> = { ok: false, error: new Error("ko") };
  expect(success.ok).toBe(true);
  expect(failure.ok).toBe(false);
});

test("AnalyzeError discriminated union has all kinds", () => {
  const invalidRepo: AnalyzeError = { kind: "invalid-repo", message: "bad" };
  const notFound: AnalyzeError = { kind: "not-found", message: "missing" };
  const tooLarge: AnalyzeError = { kind: "too-large", message: "big" };
  const noJsTs: AnalyzeError = { kind: "no-js-ts", message: "wrong" };
  const cloneTimeout: AnalyzeError = { kind: "clone-timeout", message: "slow" };
  const internal: AnalyzeError = { kind: "internal", message: "broken" };

  expect(invalidRepo.kind).toBe("invalid-repo");
  expect(notFound.kind).toBe("not-found");
  expect(tooLarge.kind).toBe("too-large");
  expect(noJsTs.kind).toBe("no-js-ts");
  expect(cloneTimeout.kind).toBe("clone-timeout");
  expect(internal.kind).toBe("internal");
});
