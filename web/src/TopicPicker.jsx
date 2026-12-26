import React from "react";

export function matchLength(settings, selected, requested) {
  const pool = settings?.categories.reduce((total, topic) =>
    total + (selected.includes(topic.id) ? topic.count : 0), 0) ?? 0;
  const available = Math.min(pool, settings?.questions_per_match ?? 30);
  const automatic = available;
  const count = requested === "" ? automatic : Number(requested);
  return {available, automatic, count, valid: Number.isSafeInteger(count) && count >= 1 && count <= available};
}

export function TopicPicker({topics, selected, onToggle, length, requested, onLengthChange, topicsDisabled = false, pickedBy}) {
  return <><fieldset className="topics">
    <legend>Темы матча</legend>
    <p className="topics-hint">{pickedBy ? "Игроки предлагают темы. В матч попадут только темы с отметкой ведущего." : "Выберите одну или несколько тем."}</p>
    <div className="topic-options">
      {topics.map(topic => <label className="topic-option" key={topic.id}>
        <input type="checkbox" disabled={topicsDisabled} checked={selected.includes(topic.id)} onChange={() => onToggle(topic.id)}/>
        <span className="topic-name">{topic.name}
          {pickedBy?.has(topic.id) && <small className="topic-voters">Выбрали: {pickedBy.get(topic.id).join(", ")}</small>}
        </span>
        <span className="topic-count">{topic.count}</span>
      </label>)}
    </div>
  </fieldset>
    {length && <><label>Вопросов на матч (до 30)
      <input type="number" min="1" max={length.available || undefined}
        value={requested} placeholder={length.automatic ? String(length.automatic) : undefined}
        disabled={!length.available} onChange={event => onLengthChange(event.target.value)}/>
    </label>
    {length.available > 0 && <p>Если оставить поле пустым, в матче будет {length.automatic}.</p>}</>}
  </>;
}
