import hmac
import json
import logging
import time
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from . import pricing, search
from .config import settings

logging.basicConfig(level=logging.INFO, format="%(message)s")
log = logging.getLogger("pricing")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = AsyncConnectionPool(
        settings.database_url,
        min_size=1,
        max_size=5,
        open=False,
        timeout=5,
        check=AsyncConnectionPool.check_connection,
        kwargs={"row_factory": dict_row, "options": f"-c search_path={settings.db_schema}"},
    )
    await app.state.pool.open()
    yield
    await app.state.pool.close()


app = FastAPI(title="TripSphere pricing service", version="1.0.0", lifespan=lifespan)


def require_key(x_service_key: str = Header(default="")):
    if not hmac.compare_digest(x_service_key.encode(), settings.service_key.encode()):
        raise HTTPException(401, "Service key is missing or wrong")


async def db(request: Request):
    async with request.app.state.pool.connection() as conn:
        yield conn


private = [Depends(require_key)]


@app.middleware("http")
async def access_log(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    log.info(
        json.dumps(
            {
                "service": "pricing",
                "requestId": request.headers.get("x-request-id"),
                "path": request.url.path,
                "status": response.status_code,
                "ms": round((time.perf_counter() - started) * 1000),
            }
        )
    )
    return response


@app.exception_handler(ValueError)
async def bad_value(_: Request, err: ValueError):
    return JSONResponse({"detail": str(err)}, status_code=422)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
async def ready(conn=Depends(db)):
    await conn.execute("SELECT 1")
    return {"status": "ready"}


@app.post("/search", dependencies=private)
async def find(body: search.SearchQuery, conn=Depends(db)) -> list[search.Found]:
    return await search.search(conn, body)


@app.post("/options", dependencies=private)
async def options(body: search.StayQuery, conn=Depends(db)) -> list[search.Option]:
    return [option for _, option in await search.find_options(conn, body)]


@app.post("/cancellation", dependencies=private)
def cancellation(body: pricing.CancelRequest) -> pricing.CancelResult:
    return pricing.cancel(body)


@app.get("/analytics/destinations", dependencies=private)
async def destinations(conn=Depends(db)) -> list[dict]:
    return await search.destinations(conn)
