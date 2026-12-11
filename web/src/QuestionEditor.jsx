import React, { useState } from "react";
import { api } from "./api";

export function QuestionEditor({topics,onSaved}) {
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);

  async function save(event, importing) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      const result = importing
        ? await api("/questions/import","POST",{text:await values.get("file").text()})
        : await api("/questions","POST",{
          category:values.get("category"), prompt:values.get("prompt"),
          choices:values.getAll("choice"), correct:Number(values.get("correct")),
        });
      setMessage(result.added ? "Добавлено вопросов: "+result.added : "Такие вопросы уже есть");
      if (result.added) form.reset();
      await onSaved();
    } catch (error) {
      setMessage(error.message);
    } finally {setBusy(false);}
  }
  return <details className="panel history">
    <summary>Банк вопросов</summary>
    <div className="grid editor-grid">
      <form onSubmit={event=>save(event,false)}>
        <h2>Добавить вопрос</h2>
        <label>Категория<input name="category" list="question-categories" required maxLength={60}/></label>
        <datalist id="question-categories">{topics.map(topic=><option key={topic.id} value={topic.name}/>)}</datalist>
        <label>Вопрос<input name="prompt" required maxLength={240}/></label>
        {[1,2,3,4].map(number=><label key={number}>Ответ {number}<input name="choice" required maxLength={100}/></label>)}
        <label>Правильный ответ<select name="correct">{[1,2,3,4].map(number=><option key={number}>{number}</option>)}</select></label>
        <button disabled={busy}>Сохранить вопрос</button>
      </form>
      <form onSubmit={event=>save(event,true)}>
        <h2>Импорт вопросов</h2>
        <label>Файл TSV (UTF-8)<input name="file" type="file" required accept=".tsv,.txt"/></label>
        <p>Строка состоит из категории, вопроса, четырёх вариантов и номера правильного ответа. Разделитель — табуляция.</p>
        <a href="/api/question-template" download>Скачать пример TSV</a>
        <button disabled={busy}>Импортировать</button>
      </form>
    </div>
    <p role="status">{message}</p>
  </details>;
}
