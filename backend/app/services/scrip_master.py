import io
import json
import logging
import requests
import pandas as pd
from rapidfuzz import process, fuzz
from app.services.kotak_client import kotak_client

logger = logging.getLogger("scrip_index")

SEGMENTS = ["nse_cm", "nse_fo", "bse_cm", "bse_fo"]


class ScripIndex:
    def __init__(self):
        self.df: pd.DataFrame = pd.DataFrame()
        self.last_error: str | None = None
        self.last_build_columns: list[str] = []

    def build(self):
        logger.info("Starting scrip index build...")
        frames = []
        errors = []
        for seg in SEGMENTS:
            try:
                raw = kotak_client.scrip_master(seg)
                records = self._coerce_to_records(raw, seg)
                normalized = self._normalize(records, seg)
                if not normalized.empty:
                    frames.append(normalized)
                    logger.info("scrip_master(%s) loaded %d rows", seg, len(normalized))
                else:
                    logger.warning("scrip_master(%s) normalized to 0 rows", seg)
            except Exception as e:
                logger.exception("scrip_master() failed for segment %s", seg)
                errors.append(f"{seg}: {e}")

        if frames:
            self.df = pd.concat(frames, ignore_index=True)
            self.last_build_columns = list(self.df.columns)
        else:
            self.df = pd.DataFrame()
            self.last_build_columns = []

        self.last_error = "; ".join(errors) if errors else None
        logger.info(
            "Scrip index build complete: %d rows, columns=%s, errors=%s",
            len(self.df),
            self.last_build_columns,
            self.last_error,
        )

    def _coerce_to_records(self, raw, segment: str) -> list[dict]:
        if isinstance(raw, (str, bytes)):
            text = raw.decode() if isinstance(raw, bytes) else raw
            if text.strip().startswith("http"):
                logger.info("Downloading scrip master CSV for %s", segment)
                resp = requests.get(text.strip(), timeout=15)
                resp.raise_for_status()
                csv_df = pd.read_csv(io.StringIO(resp.text), low_memory=False)
                return csv_df.to_dict(orient="records")
            try:
                return self._coerce_to_records(json.loads(text), segment)
            except json.JSONDecodeError:
                logger.warning("scrip_master(%s) returned unrecognized string", segment)
                return []

        if isinstance(raw, dict):
            for key in ("data", "Success", "message", "result"):
                if isinstance(raw.get(key), list):
                    return raw[key]
            return []

        return raw if isinstance(raw, list) else []

    def _normalize(self, records, segment: str) -> pd.DataFrame:
        if not records:
            return pd.DataFrame()
        df = pd.DataFrame(records)
        df["exchange_segment"] = segment
        df["category"] = df.apply(self._categorize, axis=1)
        df["reported_lot_size"] = df.apply(self._extract_lot_size, axis=1)
        df["lot_size"] = df["reported_lot_size"].fillna(1).astype(int)
        return df

    def _extract_lot_size(self, row) -> int | None:
        for col in ("lLotSize", "pLotSize", "lNumLotSize", "pNumLotSize", "fLotSize", "lot_size"):
            val = row.get(col)
            if val is not None and str(val).strip() != "":
                try:
                    parsed = float(val)
                    if parsed > 0 and parsed.is_integer():
                        return int(parsed)
                except (ValueError, TypeError):
                    pass
        return None

    def _categorize(self, row) -> str:
        opt_type = str(row.get("pOptionType", "")).strip().upper()
        if opt_type in ("CE", "PE"):
            return "Options"

        inst_type = str(row.get("pInstType", "")).strip().upper()
        if "FUT" in inst_type:
            return "Futures"
        if "IDX" in inst_type or "INDEX" in inst_type:
            return "Index"

        name = str(row.get("pSymbolName", "")).upper()
        if "ETF" in name:
            return "ETF"

        return "Equity"

    def search(self, query: str, limit: int = 20) -> list[dict]:
        if self.df.empty or not query:
            return []

        candidates = (
            self.df["pTrdSymbol"].astype(str) + " " + self.df["pSymbolName"].astype(str)
        ).tolist()

        matches = process.extract(query.upper(), candidates, scorer=fuzz.WRatio, limit=limit)
        rows = [self.df.iloc[idx] for _, score, idx in matches if score > 55]

        return [
            {
                "trading_symbol": str(r.get("pTrdSymbol", "")),
                "company_name": str(r.get("pSymbolName", "")),
                "exchange_segment": r.get("exchange_segment", ""),
                "instrument_token": str(r.get("pSymbol", "")),
                "category": r.get("category", "Equity"),
                "lot_size": int(r.get("lot_size", 1)),
                "option_type": str(r.get("pOptionType", "")),
                "strike_price": str(r.get("pStrikePrice", "")),
                "expiry": str(r.get("pExpiryDate", "")),
            }
            for r in rows
        ]

    def get_by_token(self, segment: str, token: str) -> dict | None:
        if self.df.empty:
            return None
        match = self.df[(self.df["exchange_segment"] == segment) & (self.df["pSymbol"].astype(str) == str(token))]
        if not match.empty:
            r = match.iloc[0]
            lot = r.get("reported_lot_size")
            return {
                "trading_symbol": str(r.get("pTrdSymbol", "")),
                "company_name": str(r.get("pSymbolName", "")),
                "exchange_segment": r.get("exchange_segment", ""),
                "instrument_token": str(r.get("pSymbol", "")),
                "category": r.get("category", "Equity"),
                "lot_size": int(r.get("lot_size", 1)),
                "reported_lot_size": int(lot) if pd.notna(lot) else None,
            }
        return None


scrip_index = ScripIndex()
