/**
 * Kotak's SDK doesn't return an empty array when there's no data — it
 * returns a sentinel object like:
 *   { stCode: 5203, errMsg: "No Data", desc: "data not found", stat: "Not_Ok" }
 * This shows up from order_report(), positions(), trade_report(), etc.
 * Treat it as "zero rows", not an error.
 */
export function isNoDataResponse(raw: any): boolean {
  return (
    raw &&
    typeof raw === "object" &&
    raw.stat === "Not_Ok" &&
    (raw.errMsg === "No Data" || raw.desc === "data not found")
  );
}

/**
 * Normalizes any of Kotak's known response shapes into a plain array.
 * The SDK's actual field name for the array wrapper isn't documented
 * consistently, so this tries the shapes seen in practice. If none match,
 * it logs the raw payload so you can see what actually came back instead
 * of silently returning nothing.
 */
export function extractRows(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  if (isNoDataResponse(raw)) return [];
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.Success)) return raw.Success;
  if (Array.isArray(raw?.orders)) return raw.orders;
  if (Array.isArray(raw?.positions)) return raw.positions;

  throw new Error(raw?.errMsg || raw?.emsg || raw?.["Error Message"] || raw?.message || "Broker returned an invalid response. Refresh or log in again.");
}
