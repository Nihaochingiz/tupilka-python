import React from "react";

export function TopicPicker({topics, selected, onToggle, questionsPerMatch = 30}) {
  return <fieldset className="topics">
    <legend>Темы матча</legend>
    <p className="topics-hint">Выберите одну или несколько тем. Всего нужно не меньше {questionsPerMatch} вопросов.</p>
    <div className="topic-options">
      {topics.map(topic => <label className="topic-option" key={topic.id}>
        <input type="checkbox" checked={selected.includes(topic.id)} onChange={() => onToggle(topic.id)}/>
        <span className="topic-name">{topic.name}</span>
        <span className="topic-count">{topic.count}</span>
      </label>)}
    </div>
  </fieldset>;
}
