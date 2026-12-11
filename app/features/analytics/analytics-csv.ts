export function analyticsCsv(rows: Array<Array<string | number | null>>) {
  return (
    rows.map((row) => row.map((cell) => csvCell(cell)).join(",")).join("\r\n") +
    "\r\n"
  );
}

function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  // A note preview is untrusted text when opened in a spreadsheet.
  const text = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}
