"""Run the API with: uvicorn app.main:app --reload --port 8000.

This entry point never authenticates or submits orders.
"""
from app.main import app

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
