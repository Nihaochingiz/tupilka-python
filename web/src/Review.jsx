import React from "react";

export function Review({match, you}) {
  const {question, names, scores, answers, awards} = match;
  const correct = question.correct;
  return <section className="review-board" aria-label="Разбор ответов">
    <div className="review-key">
      <small>Правильный ответ · {correct + 1}</small>
      <strong>{question.choices[correct]}</strong>
    </div>
    <h3>Ответы игроков</h3>
    {Object.entries(names).map(([slot, name]) => {
      const choice = answers[slot];
      const hit = choice === correct;
      const label = choice == null ? "Без ответа" : hit ? "Верно" : "Ошибка";
      return <div key={slot} className="review-row">
        <div className="review-player">
          <strong>{name}{slot === you && " · ты"}</strong>
          <small>Всего {scores[slot]}</small>
        </div>
        <div className="review-pick">
          <small className={hit ? "hit" : ""}>{hit ? "✓ " : ""}{label}</small>
          {choice != null && <span>{choice + 1}. {question.choices[choice]}</span>}
        </div>
        <strong className={awards[slot] ? "points hit" : "points"}>{awards[slot] ? "+100" : "0"}</strong>
      </div>;
    })}
  </section>;
}
