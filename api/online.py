from hashlib import sha256
from hmac import compare_digest
from random import choice
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.types.json import Jsonb
from pydantic import Field, UUID4

from db import db
from game import (Category, Choice, DEFAULT_SECONDS, Input, Name, PLAYER_SLOTS, QuestionCount, RoundInput, Seconds,
                  advance_round, expire, new_match, record_answer, utcnow, view_match)
from questions import deck

router = APIRouter(prefix="/api/online", tags=["online"])
bearer = HTTPBearer(auto_error=False)
ROOM_SLOTS = (*PLAYER_SLOTS, "fifth", "sixth", "seventh", "eighth")
WINNER_PHRASES = (
    "охуеть, как ты хорош. У соперников был только один шанс на победу: если бы ты не смог нажать на пригласительную ссылку.",
    "Вассерман посмотрел счёт и снял жилет. Сказал, что ему пора.",
    "ты просто охуенный. Умнее тебя никого нет. Шелдон Купер курит в сторонке.",
    "ты набрал столько очков, что Википедия попросила пощады.",
    "Google открыл новую вкладку и задал вопрос тебе.",
    "пока остальные думали, ты уже мысленно праздновал победу. И, сука, заслуженно.",
    "остальные пришли на викторину. Ты пришёл за первым местом. Вопросы были формальностью.",
    "таймер щёлкал, как часы в пустой комнате. На экране было четыре варианта. Трём оставалось только ждать, пока ты нажмёшь на правильный.",
    "соперники надеялись на лёгкие вопросы. В итоге лёгкой оказалась только твоя победа.",
    "тебе бы на „Что? Где? Когда?“. Зрителям хотя бы иногда надо давать шанс.",
    "за окном шёл дождь. В комнате шёл матч. Матч закончился раньше. Ты даже не вспотел.",
    "таймер отсчитывал последние секунды. Соперники ещё верили в чудо. Чуду сегодня, сука, не повезло.",
    "на табло горело твоё имя. Кто-то сказал, что тебе повезло. Конечно, блядь. Целый матч подряд.",
    "последний вопрос висел на экране, как улика на доске. Пока остальные искали зацепку, ты уже закрыл дело.",
    "с последним щелчком таймера в комнате стало тихо. За окном город продолжал жить как ни в чём не бывало. Ему ещё никто не сказал, кто здесь главный.",
)
SCHEMA = """
    CREATE TABLE IF NOT EXISTS online_rooms (
        id uuid PRIMARY KEY,
        state jsonb NOT NULL,
        expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
    );
    CREATE INDEX IF NOT EXISTS online_rooms_expiry_idx ON online_rooms (expires_at);
"""


def participant_token(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if not credentials or not 32 <= len(credentials.credentials) <= 128:
        raise HTTPException(401, "Откройте ссылку-приглашение и войдите в комнату")
    return sha256(credentials.credentials.encode()).hexdigest()


Token = Annotated[str, Depends(participant_token)]


class JoinInput(Input):
    name: Name


class CreateInput(JoinInput):
    room_id: UUID4


class Settings(Input):
    categories: list[Category] = Field(min_length=1, max_length=200)
    seconds: Seconds = DEFAULT_SECONDS
    question_count: QuestionCount | None = None
    review_seconds: int = Field(default=10, ge=3, le=60, strict=True)


class TopicInput(Input):
    category: Category
    selected: bool


class AnswerInput(RoundInput):
    choice: Choice


def room_state(connection, room_id):
    row = connection.execute(
        "SELECT state FROM online_rooms WHERE id = %s AND expires_at > now() FOR UPDATE", (room_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Комната не найдена или ссылка устарела")
    return row["state"]


def player_slot(state, token):
    return next((slot for slot, member in state["members"].items()
                 if compare_digest(member["token"], token)), None)


def authorized(state, token, *, host=False):
    slot = player_slot(state, token)
    if slot is None:
        raise HTTPException(401, "Ваша сессия в комнате не найдена")
    if host and slot != PLAYER_SLOTS[0]:
        raise HTTPException(403, "Действие доступно ведущему")
    return slot


def save(connection, room_id, state):
    state["revision"] = state.get("revision", 0) + 1
    if state["match"]:
        state["match"]["version"] += 1
    connection.execute("UPDATE online_rooms SET state = %s WHERE id = %s", (Jsonb(state), room_id))


def topic_picks(state):
    if "topic_picks" in state:
        return {key: slots for key, slots in state["topic_picks"].items() if key != "it_basics"}
    # Older lobbies saved shared choices without the player who made them.
    return {category: [PLAYER_SLOTS[0]] for category in state.get("categories", []) if category != "it_basics"}


def match_topics(state):
    return [topic for topic, voters in topic_picks(state).items() if PLAYER_SLOTS[0] in voters]


def view(room_id, state, slot, now):
    picks = topic_picks(state)
    match = state["match"]
    result = view_match(room_id, match, now) if match else None
    if match and match["phase"] == "finished":
        result["winner_phrase"] = match.get("winner_phrase") or WINNER_PHRASES[room_id.int % len(WINNER_PHRASES)]
    return {
        "id": room_id, "you": slot, "host": slot == PLAYER_SLOTS[0],
        "capacity": len(ROOM_SLOTS),
        "revision": state.get("revision", 0),
        "categories": match_topics(state),
        "topic_picks": picks,
        "players": [{"slot": key, "name": state["members"][key]["name"]}
                    for key in ROOM_SLOTS if key in state["members"]],
        "match": result,
    }


@router.post("/rooms", status_code=201)
def create(payload: CreateInput, token: Token):
    room_id = payload.room_id
    state = {"members": {PLAYER_SLOTS[0]: {"name": payload.name, "token": token}}, "match": None}
    with db() as connection:
        connection.execute("DELETE FROM online_rooms WHERE expires_at <= now()")
        inserted = connection.execute(
            "INSERT INTO online_rooms (id, state) VALUES (%s, %s) ON CONFLICT DO NOTHING",
            (room_id, Jsonb(state)),
        )
        if not inserted.rowcount:
            state = room_state(connection, room_id)
            authorized(state, token, host=True)
    return view(room_id, state, PLAYER_SLOTS[0], utcnow())


@router.post("/rooms/{room_id}/join")
def join(room_id: UUID4, payload: JoinInput, token: Token):
    with db() as connection:
        state = room_state(connection, room_id)
        slot = player_slot(state, token)
        if slot is None:
            if state["match"]:
                raise HTTPException(409, "Матч уже начался")
            slot = next((key for key in ROOM_SLOTS if key not in state["members"]), None)
            if slot is None:
                raise HTTPException(409, f"В комнате уже {len(ROOM_SLOTS)} игроков")
            state["members"][slot] = {"name": payload.name, "token": token}
            save(connection, room_id, state)
    return view(room_id, state, slot, utcnow())


@router.get("/rooms/{room_id}")
def resume(room_id: UUID4, token: Token, response: Response):
    response.headers["Cache-Control"] = "no-store"
    with db() as connection:
        state = room_state(connection, room_id)
        slot = authorized(state, token)
        now = utcnow()
        if state["match"] and expire(state["match"], now):
            save(connection, room_id, state)
    return view(room_id, state, slot, now)


@router.post("/rooms/{room_id}/topics")
def set_topic(room_id: UUID4, payload: TopicInput, token: Token):
    with db() as connection:
        state = room_state(connection, room_id)
        slot = authorized(state, token)
        if state["match"]:
            raise HTTPException(409, "Матч уже начался")
        picks = topic_picks(state)
        players = picks.get(payload.category, [])
        if payload.selected == (slot in players):
            return view(room_id, state, slot, utcnow())

        if payload.selected:
            if not players:
                if len(picks) >= 200:
                    raise HTTPException(422, "Можно выбрать не больше 200 тем")
                exists = connection.execute(
                    "SELECT 1 FROM questions WHERE category = %s LIMIT 1", (payload.category,),
                ).fetchone()
                if not exists:
                    raise HTTPException(422, "Эта тема недоступна")
            picks[payload.category] = [*players, slot]
        else:
            players.remove(slot)
            if not players:
                del picks[payload.category]

        state["topic_picks"] = picks
        state.pop("categories", None)
        save(connection, room_id, state)
    return view(room_id, state, slot, utcnow())


@router.post("/rooms/{room_id}/start")
def start(room_id: UUID4, payload: Settings, token: Token):
    with db() as connection:
        state = room_state(connection, room_id)
        slot = authorized(state, token, host=True)
        if not state["match"]:
            names = {key: member["name"] for key, member in state["members"].items()}
            if len(names) < 2:
                raise HTTPException(409, "Дождитесь хотя бы одного друга")
            categories = match_topics(state)
            if set(categories) != set(payload.categories):
                raise HTTPException(409, "Темы изменились. Проверьте выбор и запустите матч снова.")
            questions = deck(connection, categories, payload.question_count)
            state["match"] = new_match(names, questions, payload.seconds, utcnow(),
                                       review_seconds=payload.review_seconds, lead_seconds=2)
            state["match"]["winner_phrase"] = choice(WINNER_PHRASES)
            save(connection, room_id, state)
    return view(room_id, state, slot, utcnow())


@router.post("/rooms/{room_id}/answer")
def answer(room_id: UUID4, payload: AnswerInput, token: Token):
    with db() as connection:
        state = room_state(connection, room_id)
        slot = authorized(state, token)
        match = state["match"]
        now = utcnow()
        if not match or match["round"] != payload.round:
            raise HTTPException(409, "Раунд уже сменился")
        if expire(match, now) or record_answer(match, slot, payload.choice, now):
            save(connection, room_id, state)
    return view(room_id, state, slot, now)


@router.post("/rooms/{room_id}/next")
def next_round(room_id: UUID4, payload: RoundInput, token: Token):
    with db() as connection:
        state = room_state(connection, room_id)
        slot = authorized(state, token, host=True)
        match = state["match"]
        now = utcnow()
        if match and match["phase"] == "review" and match["round"] == payload.round:
            if match.get("review_deadline"):
                if expire(match, now):
                    save(connection, room_id, state)
            else:
                advance_round(match, now)
                save(connection, room_id, state)
    return view(room_id, state, slot, now)
