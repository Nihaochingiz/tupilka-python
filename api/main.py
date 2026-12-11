from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb
from fastapi.responses import PlainTextResponse

from db import create_app, db
from questions import QUESTION_SCHEMA, QUESTIONS_PER_MATCH, THEMES, deck, seed_questions
from question_input import QuestionInput, ImportInput, save_questions, parse_tsv, TEMPLATE

DEFAULT_SECONDS = 20
POINTS = 100
app = create_app("Tupilka", QUESTION_SCHEMA + """
    CREATE TABLE IF NOT EXISTS matches (
        id uuid PRIMARY KEY,
        state jsonb NOT NULL,
        finished_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS matches_finished_idx ON matches (finished_at DESC) WHERE finished_at IS NOT NULL;
""", seed=seed_questions)


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


Name = Annotated[str, Field(min_length=1, max_length=24)]


class MatchInput(Input):
    left: Name
    right: Name
    categories: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(
        default_factory=lambda: list(THEMES), min_length=1, max_length=200,
    )
    seconds: int = Field(default=DEFAULT_SECONDS, ge=5, le=180, strict=True)


class RoundInput(Input):
    round: int = Field(ge=1, le=QUESTIONS_PER_MATCH, strict=True)


class AnswerInput(RoundInput):
    player: Literal["left", "right"]
    choice: int = Field(ge=0, le=3, strict=True)


def utcnow():
    return datetime.now(timezone.utc)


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


def current_question(state):
    return state["deck"][state["round"] - 1]


def reveal(state):
    correct = current_question(state)["correct"]
    for side, answer in state["answers"].items():
        if answer == correct:
            state["scores"][side] += POINTS
    state["phase"] = "review"


def expire(connection, match_id, state, now):
    if state["phase"] == "playing" and datetime.fromisoformat(state["deadline"]) <= now:
        reveal(state)
        persist(connection, match_id, state)


def view_match(match_id, state, now):
    phase = state["phase"]
    question = current_question(state)
    visible = {key: question[key] for key in ("category", "prompt", "choices")}
    if phase != "playing":
        visible["correct"] = question["correct"]
    remaining = max(0, int((datetime.fromisoformat(state["deadline"]) - now).total_seconds() * 1000))
    return {
        "id": match_id, "version": state["version"], "phase": phase, "round": state["round"],
        "total": len(state["deck"]), "seconds": state.get("seconds", DEFAULT_SECONDS), "names": state["names"], "scores": state["scores"],
        "question": visible,
        "answered": {side: choice is not None for side, choice in state["answers"].items()},
        "answers": state["answers"] if phase != "playing" else None,
        "remaining_ms": remaining if phase == "playing" else 0,
    }


@app.get("/api/quiz")
def quiz_settings():
    with db() as connection:
        counts = {
            row["category"]: row["total"]
            for row in connection.execute("SELECT category, count(*) AS total FROM questions GROUP BY category")
        }
    return {
        "questions_per_match": QUESTIONS_PER_MATCH,
        "categories": [{"id": key, "name": THEMES.get(key, key), "count": count} for key, count in sorted(counts.items())],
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
        questions = deck(connection, list(dict.fromkeys(payload.categories)))
        now = utcnow()
        state = {
            "names": {"left": payload.left, "right": payload.right}, "scores": {"left": 0, "right": 0},
            "answers": {"left": None, "right": None}, "phase": "playing", "round": 1, "version": 1,
            "deck": questions, "seconds": payload.seconds,
            "deadline": (now + timedelta(seconds=payload.seconds)).isoformat(),
        }
        connection.execute("INSERT INTO matches (id, state) VALUES (%s, %s)", (match_id, Jsonb(state)))
    return view_match(match_id, state, now)


@app.get("/api/matches/{match_id}")
def resume(match_id: UUID):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        expire(connection, match_id, state, now)
    return view_match(match_id, state, now)


@app.post("/api/matches/{match_id}/answers")
def answer(match_id: UUID, payload: AnswerInput):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        if state["round"] != payload.round:
            raise HTTPException(409, "Раунд уже сменился")
        expire(connection, match_id, state, now)
        if state["phase"] == "playing" and state["answers"][payload.player] is None:
            state["answers"][payload.player] = payload.choice
            if all(choice is not None for choice in state["answers"].values()):
                reveal(state)
            persist(connection, match_id, state)
    return view_match(match_id, state, now)


@app.post("/api/matches/{match_id}/next")
def advance(match_id: UUID, payload: RoundInput):
    with db() as connection:
        state = load_match(connection, match_id)
        now = utcnow()
        if state["round"] == payload.round and state["phase"] == "review":
            if state["round"] == len(state["deck"]):
                state["phase"] = "finished"
            else:
                state["round"] += 1
                state["answers"] = {"left": None, "right": None}
                state["deadline"] = (now + timedelta(seconds=state.get("seconds", DEFAULT_SECONDS))).isoformat()
                state["phase"] = "playing"
            persist(connection, match_id, state)
    return view_match(match_id, state, now)


@app.get("/api/history")
def history():
    with db() as connection:
        return connection.execute(
            """SELECT id, state->'names' AS names, state->'scores' AS scores, finished_at
            FROM matches WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 10"""
        ).fetchall()
