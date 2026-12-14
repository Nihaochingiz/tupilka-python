from typing import Annotated
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from db import db
from questions import LEGACY_THEME_NAMES, THEMES

HEADER = "category\tquestion\tanswer1\tanswer2\tanswer3\tanswer4\tcorrect"
TEMPLATE = "\ufeff" + HEADER + "\nПрирода\tУ какого дерева есть жёлуди?\tБерёза\tДуб\tЕль\tРябина\t2\n"
Category = Annotated[str, Field(min_length=1, max_length=60)]
Prompt = Annotated[str, Field(min_length=1, max_length=240)]
Choice = Annotated[str, Field(min_length=1, max_length=100)]


class QuestionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    category: Category
    prompt: Prompt
    choices: list[Choice] = Field(min_length=4, max_length=4)
    correct: int = Field(ge=1, le=4, strict=True)

    @model_validator(mode="after")
    def check_fields(self):
        if len(set(self.choices)) != 4 or any(
            char in field for field in [self.category, self.prompt, *self.choices] for char in "\t\r\n\0"
        ):
            raise ValueError("Нужны четыре разных ответа и однострочные поля")
        return self


class ImportInput(BaseModel):
    text: str = Field(min_length=1, max_length=400_000)


def parse_tsv(text):
    questions = []
    for number, line in enumerate(text.removeprefix("\ufeff").split("\n"), 1):
        line = line.removesuffix("\r")
        if not line.strip() or line == HEADER:
            continue
        try:
            category, prompt, a, b, c, d, correct = line.split("\t")
            if correct.strip() not in ("1", "2", "3", "4"):
                raise ValueError
            questions.append(QuestionInput(category=category, prompt=prompt, choices=[a, b, c, d], correct=int(correct)))
        except ValueError:
            raise HTTPException(422, f"Строка {number}: нужны категория, вопрос, четыре разных ответа и номер верного ответа от 1 до 4") from None
    if not questions:
        raise HTTPException(422, "Файл не содержит вопросов")
    return questions


def save_questions(questions):
    categories = {key.casefold(): key for key in THEMES}
    categories.update({label.casefold(): key for key, label in (THEMES | LEGACY_THEME_NAMES).items()})
    categories["вопросы для настоящих женщин"] = "women"
    added = 0
    with db() as connection:
        for question in questions:
            key = categories.get(question.category.casefold(), question.category)
            choices = question.choices.copy()
            choices.insert(0, choices.pop(question.correct - 1))
            added += connection.execute(
                "INSERT INTO questions (id, category, prompt, choices) VALUES (%s, %s, %s, %s) ON CONFLICT (prompt) DO NOTHING",
                (f"custom-{uuid4()}", key, question.prompt, choices),
            ).rowcount
    return added
