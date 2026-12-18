import React from "react";

export function matchLength(settings, selected, requested) {
  const available = settings?.categories.reduce((total, topic) =>
    total + (selected.includes(topic.id) ? topic.count : 0), 0) ?? 0;
  const perCategory = settings?.questions_per_category ?? 30;
  const automatic = Math.min(available, selected.length * perCategory);
  const count = requested === "" ? automatic : Number(requested);
  return {available, automatic, count, valid: Number.isSafeInteger(count) && count >= 1 && count <= available};
}

export function TopicPicker({topics, selected, onToggle, length, requested, onLengthChange}) {
  return <><fieldset className="topics">
    <legend>Темы матча</legend>
    <p className="topics-hint">Выберите одну или несколько тем.</p>
    <div className="topic-options">
      {topics.map(topic => <label className="topic-option" key={topic.id}>
        <input type="checkbox" checked={selected.includes(topic.id)} onChange={() => onToggle(topic.id)}/>
        <span className="topic-name">{topic.name}</span>
        <span className="topic-count">{topic.count}</span>
      </label>)}
    </div>
  </fieldset>
    <label>Вопросов на матч
      <input type="number" min="1" max={length.available || undefined}
        value={requested} placeholder={length.automatic ? String(length.automatic) : undefined}
        disabled={!length.available} onChange={event => onLengthChange(event.target.value)}/>
    </label>
    {length.available > 0 && <p>Авто: {length.automatic} · Доступно: {length.available}</p>}
  </>;
}
