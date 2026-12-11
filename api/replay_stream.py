"""Serve scripted replay events from the hosted page's origin."""
from fastapi import FastAPI

from companion.replay_api import router

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
