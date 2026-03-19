from __future__ import annotations

import json

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .parser import parse_renv_lock


app = FastAPI(title="renv graph backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/renv/parse")
async def parse_renv(file: UploadFile = File(...)) -> dict[str, object]:
    filename = file.filename or ""
    if not filename.lower().endswith(".lock"):
        raise HTTPException(status_code=400, detail="Please upload an .lock file (renv.lock).")

    try:
        raw = (await file.read()).decode("utf-8")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded.") from error

    try:
        result = parse_renv_lock(raw)
    except json.JSONDecodeError as error:
        raise HTTPException(status_code=400, detail=f"Invalid JSON: {error.msg}") from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    return result
