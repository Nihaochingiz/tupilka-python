from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import Field, model_validator
from psycopg.types.json import Jsonb
from fastapi.responses import PlainTextResponse

from db import create_app, db
from questions import LEGACY_THEME_NAMES, QUESTION_SCHEMA, THEMES, deck, seed_questions
from question_input import QuestionInput, ImportInput, save_questions, parse_tsv, TEMPLATE

from game import (Category, Choice, DEFAULT_SECONDS, MAX_QUESTIONS, Input, Name, PLAYER_SLOTS, QuestionCount, RoundInput, Seconds, Slot,
                  advance_round, expire, new_match, record_answer, utcnow, view_match)
from online import SCHEMA as ONLINE_SCHEMA, router as online_router

app = create_app("Tupilka", QUESTION_SCHEMA + ONLINE_SCHEMA + """
    CREATE TABLE IF NOT EXISTS matches (
        id uuid PRIMARY KEY,
        state jsonb NOT NULL,
        finished_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS matches_finished_idx ON matches (finished_at DESC) WHERE finished_at IS NOT NULL;
""", seed=seed_questions)

app.include_router(online_router)


class MatchInput(Input):
    players: list[Name] | None = Field(default=None, min_length=1, max_length=4)
    left: Name | None = None
    right: Name | None = None
    categories: list[Category] = Field(
        default_factory=lambda: list(THEMES), min_length=1, max_length=200,
    )
    seconds: Seconds = DEFAULT_SECONDS
    question_count: QuestionCount | None = None
    review_seconds: int = Field(default=10, ge=3, le=60, strict=True)

    @model_validator(mode="after")
    def select_names(self):
        if self.players is None and self.left is not None and self.right is not None:
            self.players = [self.left, self.right]
        elif self.players is None or self.left is not None or self.right is not None:
            raise ValueError("Укажите от одного до четырёх игроков")
        return self


class AnswerInput(RoundInput):
    player: Slot
    choice: Choice


def load_match(connection, match_id):
    row = connection.execute("SELECT state FROM matches WHERE id = %s FOR UPDATE", (match_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Матч не найден")
    return row["state"]


def persist(connection, match_id, state):
    state["version"] += 1
    connection.execute(
        "UPDATE matches SET state = %s, finished_at = %s WHERE id = %s",
        (Jsonb(state), utcnow() if state["phase"] == "finished" else None, match_id),
    )


@app.get("/api/quiz")
def quiz_settings():
    with db() as connection:
        counts = {
            row["category"]: row["total"]
            for row in connection.execute("SELECT category, count(*) AS total FROM questions GROUP BY category")
        }
    return {
        "questions_per_match": MAX_QUESTIONS,
        "questions_per_category": MAX_QUESTIONS,
        "categories": [{"id": key, "name": THEMES.get(key, LEGACY_THEME_NAMES.get(key, key)), "count": count} for key, count in sorted(counts.items())],
    }


@app.get("/api/question-template", response_class=PlainTextResponse)
def question_template():
    return PlainTextResponse(TEMPLATE, headers={"Content-Disposition": "attachment; filename=questions.tsv"})


@app.post("/api/questions", status_code=201)
def add_question(question: QuestionInput):
    return {"added": save_questions([question])}


@app.post("/api/questions/import", status_code=201)
def import_questions(payload: ImportInput):
    return {"added": save_questions(parse_tsv(payload.text))}


@app.post("/api/matches", status_code=201)
def start(payload: MatchInput):
    match_id = uuid4()
    with db() as connection:
        questions = deck(connection, payload.categories, payload.question_count)
        now = utcnow()
        names = dict(zip(PLAYER_SLOTS, payload.players))
        state = new_match(names, questions, payload.seconds, now, review_seconds=payload.review_seconds)
        connection.execute("INSERT INTO matches (id, state) VALUES (%s, %s)", (match_id, Jsonb(state)))
    return view_match(match_id, state, now)


@app.get("/api/matches/{match_id}")
def resume(match_id: UUID):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        if expire(state, now):
            persist(connection, match_id, state)
    return view_match(match_id, state, now)


@app.post("/api/matches/{match_id}/answers")
def answer(match_id: UUID, payload: AnswerInput):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        if state["round"] != payload.round:
            raise HTTPException(409, "Раунд уже сменился")
        if payload.player not in state["names"]:
            raise HTTPException(422, "Этот игрок не участвует в матче")
        if expire(state, now) or record_answer(state, payload.player, payload.choice, now):
            persist(connection, match_id, state)
    return view_match(match_id, state, now)


@app.post("/api/matches/{match_id}/next")
def advance(match_id: UUID, payload: RoundInput):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        if state["round"] == payload.round and state["phase"] == "review":
            if state.get("review_deadline"):
                if expire(state, now):
                    persist(connection, match_id, state)
            else:
                advance_round(state, now)
                persist(connection, match_id, state)
    return view_match(match_id, state, now)


@app.get("/api/history")
def history():
    with db() as connection:
        return connection.execute(
            """SELECT id, state->'names' AS names, state->'scores' AS scores, finished_at
            FROM matches WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 10"""
        ).fetchall()
