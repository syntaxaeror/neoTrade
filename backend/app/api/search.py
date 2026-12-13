from fastapi import APIRouter, Query
from app.services.scrip_master import scrip_index

router = APIRouter(prefix="/api", tags=["search"])

@router.get("/search")
def search(q: str = Query(..., min_length=1)):
    results = scrip_index.search(q)
    grouped: dict[str, list] = {}
    for r in results:
        grouped.setdefault(r["category"], []).append(r)
    return grouped

@router.get("/search/instrument")
def get_instrument(exchange_segment: str, instrument_token: str):
    info = scrip_index.get_by_token(exchange_segment, instrument_token)
    return info or {}

@router.get("/search/debug")
def search_debug():
    category_counts = (
        scrip_index.df["category"].value_counts().to_dict()
        if not scrip_index.df.empty else {}
    )
    return {
        "row_count": len(scrip_index.df),
        "columns": scrip_index.last_build_columns,
        "last_error": scrip_index.last_error,
        "category_counts": category_counts,
    }

@router.get("/search/raw")
def search_raw(q: str = Query(..., min_length=1), limit: int = 10):
    """
    Bypasses the fuzzy matcher and category filter entirely — returns the
    raw matching rows with ALL columns so we can see real field values
    (e.g. what pInstType actually is for an index row) instead of guessing.
    """
    if scrip_index.df.empty:
        return {"error": "scrip index not built yet"}

    mask = (
        scrip_index.df["pTrdSymbol"].astype(str).str.contains(q, case=False, na=False)
        | scrip_index.df["pSymbolName"].astype(str).str.contains(q, case=False, na=False)
    )
    matched = scrip_index.df[mask].head(limit)
    return matched.to_dict(orient="records")