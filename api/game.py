from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from questions import QUESTIONS_PER_MATCH

DEFAULT_SECONDS = 20
POINTS = 100
PLAYER_SLOTS = ("left", "right", "third", "fourth")
Slot = Literal["left", "right", "third", "fourth"]
Name = Annotated[str, Field(min_length=1, max_length=24)]
Category = Annotated[str, Field(min_length=1, max_length=60)]
Seconds = Annotated[int, Field(ge=5, le=180, strict=True)]
Choice = Annotated[int, Field(ge=0, le=3, strict=True)]


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")


class RoundInput(Input):
    round: int = Field(ge=1, le=QUESTIONS_PER_MATCH, strict=True)


def utcnow():
    return datetime.now(timezone.utc)


def play_round(state, now):
    state["answers"] = dict.fromkeys(state["names"])
    state["deadline"] = (now + timedelta(seconds=state.get("seconds", DEFAULT_SECONDS))).isoformat()
    state["phase"] = "playing"


def new_match(names, questions, seconds, now, *, review_seconds=None):
    state = {
        "names": names, "scores": dict.fromkeys(names, 0), "round": 1, "version": 1,
        "deck": questions, "seconds": seconds,
    }
    if review_seconds is not None:
        state["review_seconds"] = review_seconds
    play_round(state, now)
    return state


def current_question(state):
    return state["deck"][state["round"] - 1]


def reveal(state, now):
    correct = current_question(state)["correct"]
    for side, answer in state["answers"].items():
        if answer == correct:
            state["scores"][side] += POINTS
    state["phase"] = "review"
    if "review_seconds" in state:
        state["review_deadline"] = (now + timedelta(seconds=state["review_seconds"])).isoformat()


def expire(state, now):
    if state["phase"] == "playing" and datetime.fromisoformat(state["deadline"]) <= now:
        reveal(state, now)
        return True
    if state["phase"] == "review" and (deadline := state.get("review_deadline")):
        if datetime.fromisoformat(deadline) <= now:
            advance_round(state, now)
            return True
    return False


def record_answer(state, player, choice, now):
    if state["phase"] != "playing" or state["answers"][player] is not None:
        return False
    state["answers"][player] = choice
    if all(choice is not None for choice in state["answers"].values()):
        reveal(state, now)
    return True


def advance_round(state, now):
    state.pop("review_deadline", None)
    if state["round"] == len(state["deck"]):
        state["phase"] = "finished"
    else:
        state["round"] += 1
        play_round(state, now)


def view_match(match_id, state, now):
    phase = state["phase"]
    question = current_question(state)
    visible = {key: question[key] for key in ("category", "prompt", "choices")}
    if phase != "playing":
        visible["correct"] = question["correct"]
    remaining = max(0, int((datetime.fromisoformat(state["deadline"]) - now).total_seconds() * 1000))
    review_deadline = state.get("review_deadline") if phase == "review" else None
    return {
        "id": match_id, "version": state["version"], "phase": phase, "round": state["round"],
        "total": len(state["deck"]), "seconds": state.get("seconds", DEFAULT_SECONDS),
        "names": state["names"], "scores": state["scores"], "question": visible,
        "answered": {side: choice is not None for side, choice in state["answers"].items()},
        "answers": state["answers"] if phase != "playing" else None,
        "remaining_ms": remaining if phase == "playing" else 0,
        "review_remaining_ms": max(0, int((datetime.fromisoformat(review_deadline) - now).total_seconds() * 1000))
        if review_deadline else None,
    }
