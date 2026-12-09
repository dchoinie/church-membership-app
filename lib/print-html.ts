"use client";

/**
 * Print a piece of the page (such as a report table) on its own, without the app around it.
 * Opens a blank window with the element's HTML and simple print styles, then opens the
 * browser's print dialog (which also offers "Save as PDF").
 */
export function printElement(element: HTMLElement | null, title: string, extraCss = "") {
  if (!element) return;

  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) {
    // Pop-up blocked: fall back to printing the whole page
    window.print();
    return;
  }

  const escapedTitle = title.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c] || c);

  printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${escapedTitle}</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 11px; color: #000; margin: 16px; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  .print-subtitle { font-size: 11px; color: #444; margin: 0 0 12px; }
  table { border-collapse: collapse; width: 100%; margin-bottom: 12px; }
  th, td { border: 1px solid #999; padding: 3px 6px; text-align: left; }
  th { background: #eee; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  tr.subtotal td { font-weight: 600; background: #f5f5f5; }
  tr.grand-total td { font-weight: 700; background: #e5e5e5; }
  tr.group-header td { font-weight: 600; background: #fafafa; }
  .no-print { display: none !important; }
  ${extraCss}
</style>
</head>
<body>
<h1>${escapedTitle}</h1>
${element.innerHTML}
</body>
</html>`);
  printWindow.document.close();
  printWindow.focus();
  // Give the new window a moment to lay out before printing
  setTimeout(() => {
    printWindow.print();
    printWindow.close();
  }, 250);
}
