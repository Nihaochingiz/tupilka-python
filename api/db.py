from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI
from psycopg.rows import dict_row


def db():
    return psycopg.connect(row_factory=dict_row)


def create_app(title, schema, *, seed=None):
    @asynccontextmanager
    async def lifespan(app):
        with db() as connection:
            connection.execute(schema)
            if seed is not None:
                seed(connection)
        yield

    app = FastAPI(title=title, lifespan=lifespan, docs_url="/api/docs",
                  openapi_url="/api/openapi.json", redoc_url=None,
                  swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect")

    @app.get("/api/health")
    def health():
        with db() as connection:
            connection.execute("SELECT 1")
        return {"status": "ok"}

    return app
