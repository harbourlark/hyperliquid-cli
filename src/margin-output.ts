import type { AccountMarginReport, MarginReport } from "./margin.js";

export type MarginCsvRow = Record<string, string | number | boolean | null>;

export function marginReportRows(report: MarginReport): MarginCsvRow[] {
  return report.estimates.map((estimate) => ({
    symbol: report.symbol,
    dex: report.dex,
    collateral: report.collateral,
    marginMode: report.marginMode,
    markPrice: report.markPrice,
    size: report.size,
    notional: report.notional,
    maxLeverage: report.maxLeverage,
    ...estimate,
  }));
}

export function accountMarginRows(reports: readonly AccountMarginReport[]): MarginCsvRow[] {
  return reports.flatMap((report): MarginCsvRow[] => [
    {
      type: "account",
      dex: report.dex,
      collateral: report.collateral,
      symbol: null,
      marginMode: null,
      accountValue: report.accountValue,
      notional: report.notional,
      marginUsed: report.marginUsed,
      maintenanceMargin: report.crossMaintenanceMargin,
      liquidationPrice: null,
      liquidationDistancePercent: null,
    },
    ...report.positions.map((position): MarginCsvRow => ({
      type: "position",
      dex: report.dex,
      collateral: report.collateral,
      symbol: position.symbol,
      marginMode: position.marginMode,
      accountValue: null,
      notional: position.notional,
      marginUsed: position.marginUsed,
      maintenanceMargin: position.maintenanceMargin,
      liquidationPrice: position.liquidationPrice,
      liquidationDistancePercent: position.liquidationDistancePercent,
    })),
  ]);
}

export function marginToCsv(rows: readonly MarginCsvRow[]): string {
  if (!rows.length) return "";
  const columns = Object.keys(rows[0]);
  const escape = (value: string | number | boolean | null): string => {
    let text = value === null ? "" : String(value);
    if (typeof value === "string" && /^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  };
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => escape(row[column] ?? null)).join(",")),
  ].join("\n");
}
