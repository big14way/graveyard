"use client";

import type { AnalysisResult, Finding } from "@graveyard/engine";
import { useMemo, useState } from "react";
import { type SortDirection, type SortKey, confidenceOf, exportFileName, sortFindings, toCsv, toJson } from "@/lib/export";
import { KIND_LABEL, type Kind, findingDate, findingDetail, findingId, findingLocation, shortDate } from "@/lib/findings";

const COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "kind", label: "Kind" },
  { key: "path", label: "Location" },
  { key: "confidence", label: "Confidence" },
  { key: "date", label: "Date" },
];

function download(name: string, type: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Requirement 7: the same findings as a sortable table, with JSON and CSV export. */
export function BoringTable({
  result,
  hidden,
  openId,
  onOpen,
}: {
  result: AnalysisResult;
  hidden: ReadonlySet<Kind>;
  openId: string | undefined;
  onOpen: (id: string) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: "kind", direction: "asc" });
  const rows = useMemo(
    () =>
      sortFindings(
        result.findings.filter((f) => !hidden.has(f.kind)),
        sort.key,
        sort.direction,
      ),
    [result, hidden, sort],
  );
  const toggle = (key: SortKey): void =>
    setSort((current) => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }));

  return (
    <section className="boring" aria-label="Findings table">
      <div className="boring-tools">
        <p>
          {rows.length.toLocaleString("en-US")} of {result.findings.length.toLocaleString("en-US")} findings
        </p>
        <button
          type="button"
          className="button"
          onClick={() => download(exportFileName(result.repo, "json"), "application/json", toJson(result))}
        >
          Export JSON
        </button>
        <button
          type="button"
          className="button"
          onClick={() => download(exportFileName(result.repo, "csv"), "text/csv;charset=utf-8", toCsv(result))}
        >
          Export CSV
        </button>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={sort.key === column.key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button type="button" onClick={() => toggle(column.key)}>
                    {column.label}
                    <span aria-hidden="true">{sort.key === column.key ? (sort.direction === "asc" ? " ▲" : " ▼") : ""}</span>
                  </button>
                </th>
              ))}
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((finding: Finding) => {
              const id = findingId(finding);
              const confidence = confidenceOf(finding);
              return (
                <tr key={id} className={id === openId ? "selected" : undefined}>
                  <td>{KIND_LABEL[finding.kind].one}</td>
                  <td>
                    <button type="button" className="link" onClick={() => onOpen(id)}>
                      {findingLocation(finding)}
                    </button>
                  </td>
                  <td>
                    {confidence === "" ? <span className="muted">n/a</span> : <span className={`badge ${confidence}`}>{confidence}</span>}
                  </td>
                  <td>{shortDate(findingDate(finding)) || <span className="muted">n/a</span>}</td>
                  <td>{findingDetail(finding)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
