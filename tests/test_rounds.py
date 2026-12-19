"""Run from the repo with docker compose exec -T api python - < tests/test_rounds.py."""
import unittest
from datetime import timedelta
from unittest.mock import Mock, patch

from pydantic import ValidationError

from game import expire, new_match, record_answer, utcnow, view_match
from main import MatchInput
from online import Settings
from questions import QUESTION_BANK, THEMES, deck


class RoundTests(unittest.TestCase):
    def test_it_categories(self):
        self.assertNotIn("it_basics", THEMES)
        self.assertNotIn("it_basics", QUESTION_BANK)
        prompts = set()
        for category in ("it_systems", "it_dev"):
            self.assertIn(category, THEMES)
            self.assertEqual(len(QUESTION_BANK[category]), 20)
            for prompt, *choices in QUESTION_BANK[category]:
                self.assertEqual(len(choices), 4)
                self.assertEqual(len(set(choices)), 4)
                self.assertNotIn(prompt, prompts)
                prompts.add(prompt)

    def test_limit(self):
        for model, extra in [(Settings, {}), (MatchInput, {"players": ["A"]})]:
            with self.assertRaises(ValidationError):
                model(categories=["math", "cars"], question_count=31, **extra)
        db = Mock()
        db.execute.return_value.fetchall.return_value = [
            {"category": category, "prompt": str(i), "choices": list("ABCD")}
            for category in ("math", "cars") for i in range(40)
        ]
        self.assertEqual(len(deck(db, ["math", "cars"])), 30)
        self.assertEqual(len(deck(db, ["math", "cars"], 3)), 3)

    def test_full_match(self):
        now = utcnow()
        question = dict(category="math", prompt="?", choices=list("ABCD"), correct=0)
        state = new_match({"left": "Host", "right": "Guest"}, [question]*30, 5, now,
                          lead_seconds=2, review_seconds=3)
        for number in range(1, 31):
            view = view_match("test", state, now)
            self.assertEqual((view["round"], view["starts_in_ms"], view["remaining_ms"]), (number, 2000, 5000))
            self.assertNotIn("correct", view["question"])
            self.assertIsNone(view["answers"])
            self.assertIsNone(view["awards"])
            self.assertFalse(record_answer(state, "left", 0, now))
            now += timedelta(seconds=2)
            self.assertTrue(record_answer(state, "left", 0, now))
            self.assertFalse(record_answer(state, "left", 1, now))
            self.assertEqual(state["phase"], "playing")
            if number % 2:
                self.assertTrue(record_answer(state, "right", 2, now))
            else:
                self.assertFalse(expire(state, now + timedelta(milliseconds=4999)))
                now += timedelta(seconds=5)
                self.assertTrue(expire(state, now))
            view = view_match("test", state, now)
            self.assertEqual(view["phase"], "review")
            self.assertEqual(view["answers"]["right"], 2 if number % 2 else None)
            self.assertEqual(view["awards"], {"left": 100, "right": 0})
            self.assertEqual(view["scores"]["left"], number * 100)
            self.assertFalse(expire(state, now + timedelta(milliseconds=2999)))
            now += timedelta(seconds=4)
            self.assertTrue(expire(state, now))
        self.assertEqual(state["phase"], "finished")
        self.assertFalse(expire(state, now + timedelta(hours=1)))

    def test_elapsed_clock(self):
        with patch("game.monotonic", side_effect=[100, 105]):
            start = utcnow()
            self.assertEqual(utcnow() - start, timedelta(seconds=5))


if __name__ == "__main__":
    unittest.main()
