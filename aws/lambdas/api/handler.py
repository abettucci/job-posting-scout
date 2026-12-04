from __future__ import annotations

import json
import os
import sys
from pathlib import Path

_HERE = str(Path(__file__).resolve().parent)
# In Docker: handler.py and shared/ are siblings under LAMBDA_TASK_ROOT
# In local dev: handler.py is under api/ and shared/ is one level up
_SHARED_LAMBDA = str(Path(__file__).resolve().parent / "shared")
_SHARED_LOCAL = str(Path(__file__).resolve().parent.parent / "shared")
for p in [_HERE, _SHARED_LAMBDA, _SHARED_LOCAL]:
    if p not in sys.path:
        sys.path.insert(0, p)

import boto3
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from config import get_config
from db import DynamoDBClient
from auth import make_get_current_user

from routers import auth, searches, profile, telegram_link, jobs, interviews, resume, job_assistant, scrape_runs, linkedin_session

_cfg = get_config()
_db = DynamoDBClient(
    users_table=_cfg.users_table,
    searches_table=_cfg.searches_table,
    profiles_table=_cfg.profiles_table,
    jobs_table=_cfg.jobs_table,
    telegram_codes_table=_cfg.telegram_codes_table,
    interviews_table=_cfg.interviews_table,
    resumes_table=_cfg.resumes_table,
    cv_history_table=_cfg.cv_history_table,
    resume_drafts_table=_cfg.resume_drafts_table,
    scrape_runs_table=_cfg.scrape_runs_table,
    region=_cfg.region,
)
get_current_user = make_get_current_user(_db, _cfg.jwt_secret)

app = FastAPI(title="LinkedIn Job Scout API", version="1.0.0")

_origins = ["http://localhost:3000", "http://127.0.0.1:3000"]
if _cfg.frontend_url:
    _origins.append(_cfg.frontend_url.rstrip("/"))

# Vercel assigns each preview deployment a unique subdomain. Keeping this
# constrained to this project and team lets a preview exercise login before it
# is promoted, without opening credentialed CORS to arbitrary Vercel projects.
_vercel_preview_origin = (
    r"https://job-posting-scout-[a-z0-9-]+-bettucciagustin-9406s-projects\.vercel\.app"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_origin_regex=_vercel_preview_origin,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(auth.make_router(_db, _cfg, get_current_user))
app.include_router(searches.make_router(_db, get_current_user, _cfg.linkedin_source_enabled))
app.include_router(profile.make_router(_db, get_current_user))
app.include_router(telegram_link.make_router(_db, get_current_user))
app.include_router(jobs.make_router(_db, _cfg, get_current_user))
app.include_router(interviews.make_router(_db, _cfg, get_current_user))
app.include_router(resume.make_router(_db, _cfg, get_current_user))
app.include_router(job_assistant.make_router(_db, _cfg, get_current_user))
app.include_router(scrape_runs.make_router(_db, get_current_user))
if _cfg.linkedin_source_enabled:
    app.include_router(linkedin_session.make_router(_db, _cfg, get_current_user))


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/scraper/run")
def run_scraper(mode: str = "scrape", current_user=Depends(get_current_user)):
    """Run a source scrape or an explicit score refresh for the current user.

    ``profile_refresh`` is intentionally opt-in because it consumes normal
    scoring evaluations. It re-checks only active cards after the candidate
    updates their saved CV; it never sends historical notifications again.
    """
    if mode not in ("scrape", "rescore", "profile_refresh", "eligibility_refresh"):
        raise HTTPException(status_code=400, detail="mode must be 'scrape', 'rescore', 'profile_refresh', or 'eligibility_refresh'")
    scraper_name = os.environ.get("SCRAPER_FUNCTION_NAME", "linkedin-job-scout-prod-scraper")
    try:
        lambda_client = boto3.client("lambda", region_name=_cfg.region)
        payload: dict = {"mode": mode}
        if mode in ("rescore", "profile_refresh", "eligibility_refresh"):
            payload["user_id"] = current_user["user_id"]
        response = lambda_client.invoke(
            FunctionName=scraper_name,
            InvocationType="Event",  # async — no wait for result
            Payload=json.dumps(payload),
        )
        status = response.get("StatusCode", 0)
        if status != 202:
            raise HTTPException(status_code=500, detail=f"Lambda invoke returned status {status}")
        return {"triggered": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


try:
    from mangum import Mangum
    _http_handler = Mangum(app, lifespan="off")
except ImportError:
    _http_handler = None


def handler(event, context):
    # Direct invocations from the Telegram bot carry a telegram_action key; everything
    # else is an API Gateway HTTP event handled by FastAPI through Mangum.
    if isinstance(event, dict) and event.get("telegram_action"):
        from telegram_actions import run_action
        return run_action(event, _db, _cfg)
    if _http_handler is None:
        raise RuntimeError("mangum is not installed")
    return _http_handler(event, context)
