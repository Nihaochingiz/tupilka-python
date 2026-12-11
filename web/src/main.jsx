import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { QuestionEditor } from "./QuestionEditor";
import "./style.css";

const legacyCategories = {world:"География", science:"Наука", culture:"Культура"};
const sideKeys = {left:["Q","W","E","R"],right:["U","I","O","P"]};
const sides = ["left","right"];

function winner(names,scores) {
  if(scores.left===scores.right) return "Ничья";
  return "Победитель — " + names[scores.left>scores.right ? "left" : "right"];
}

function Player({side,match,pending,onAnswer}) {
  const {question, names, scores, answers, answered} = match;
  const locked = answered[side] || pending || match.phase!=="playing";
  const status = match.phase==="review"
    ? answers[side]===null ? "Время вышло" : answers[side]===question.correct ? "Верно · +100" : "Неверно"
    : answered[side] ? "Ответ принят" : pending ? "Отправляем ответ…" : "Выбирайте ответ";
  return <section className={"panel player "+side} aria-label={side==="left"?"Левый игрок":"Правый игрок"}>
    <h2>{names[side]}</h2><div className="score">{scores[side]} очков</div><p aria-live="polite">{status}</p>
    {question.choices.map((choice,index)=>{
      const feedback = question.correct===index ? " correct" : answers?.[side]===index ? " wrong" : "";
      return <button key={index} className={"choice"+feedback} disabled={locked} onClick={()=>onAnswer(side,index)}>
        <kbd>{sideKeys[side][index]}</kbd>{choice}
      </button>;
    })}
  </section>;
}

function App() {
  const [match,setMatch] = useState(null);
  const matchRef = useRef(null);
  const [remaining,setRemaining] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [history,setHistory] = useState([]);
  const [settings,setSettings] = useState(null);
  const [selected,setSelected] = useState([]);
  const topics = settings?.categories ?? [];
  const questionCount = topics.reduce((sum, topic) => sum + (selected.includes(topic.id) ? topic.count : 0), 0);
  const refreshTopics = () => api("/quiz").then(setSettings);
  const [loading,setLoading] = useState(true);
  const pendingRef = useRef({});
  const advancing = useRef(false);
  const [,invalidate] = useState(0);
  const accept = useCallback(data=>{
    const current = matchRef.current;
    if(current?.id===data.id && data.version<current.version) return;
    if(current?.id===data.id && data.round===current.round && current.phase==="playing") {
      data.endsAt = Math.min(current.endsAt, performance.now()+data.remaining_ms);
    } else data.endsAt = performance.now()+data.remaining_ms;
    matchRef.current = data;
    setRemaining(data.phase === "playing" ? Math.max(0, Math.ceil((data.endsAt-performance.now())/1000)) : 0);
    setMatch(data);
    sessionStorage.setItem("split-spark-match", data.id);
  },[]);
  useEffect(()=>{
    api("/quiz").then(data=>{
      setSettings(data);
      setSelected(data.categories.map(topic=>topic.id));
    }).catch(e=>setError(e.message));
  },[]);
  useEffect(()=>{
    const id = sessionStorage.getItem("split-spark-match");
    if (id) api("/matches/"+id).then(accept).catch(e=>{
      sessionStorage.removeItem("split-spark-match");
      setError(e.message);
    }).finally(()=>setLoading(false));
    else setLoading(false);
  },[accept]);
  useEffect(()=>{
    if (!match || match.phase==="finished") api("/history").then(setHistory).catch(e=>setError(e.message));
  },[match]);
  useEffect(()=>{
    if (match?.phase!=="playing") return;
    let fetching=false;
    let nextFetch=0;
    const timer=setInterval(async ()=>{
      const time = Math.max(0,Math.ceil((match.endsAt-performance.now())/1000));
      setRemaining(time);
      if (time!==0 || fetching || performance.now()<nextFetch) return;
      fetching=true;
      nextFetch=performance.now()+1000;
      try {
        const data = await api("/matches/"+match.id);
        const current = matchRef.current;
        if(current?.id===match.id && current.round===match.round) accept(data);
      } catch(e) {setError(e.message);}
      finally {fetching=false;}
    },200);
    return ()=>clearInterval(timer);
  },[match,accept]);

  const answer = useCallback(async (side,choice)=>{
    const current = matchRef.current;
    if (!current || current.phase!=="playing" || current.answered[side] || pendingRef.current[side] ||
        performance.now()>=current.endsAt) return;
    pendingRef.current[side]=true; invalidate(value=>value+1);setError("");
    try {
      const data = await api("/matches/"+current.id+"/answers","POST",{round:current.round,player:side,choice});
      if (matchRef.current?.id===current.id) accept(data);
    } catch(e) {setError(e.message);}
    finally {delete pendingRef.current[side];invalidate(value=>value+1);}
  },[accept]);

  const next = useCallback(async () => {
    const current = matchRef.current;
    if (current?.phase !== "review" || advancing.current) return;
    advancing.current = true;
    setBusy(true);setError("");
    try {accept(await api("/matches/"+current.id+"/next","POST",{round:current.round}));}
    catch(e) {setError(e.message);}
    finally {advancing.current = false;setBusy(false);}
  },[accept]);

  useEffect(()=>{
    function onKey(event) {
      if (event.altKey || event.ctrlKey || event.metaKey ||
          event.target.closest("input,select,textarea,[contenteditable=true]")) return;
      if (matchRef.current?.phase === "review" && (event.key === "Enter" || event.code === "Space")) {
        event.preventDefault();
        if (!event.repeat) next();
        return;
      }
      if (event.repeat) return;
      const key = event.code.replace(/^Key/,"");
      const side=sides.find(player=>sideKeys[player].includes(key));
      if(side && matchRef.current?.phase==="playing") {
        event.preventDefault();
        answer(side,sideKeys[side].indexOf(key));
      }
    }
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[answer,next]);

  async function start(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);setError("");
    try {accept(await api("/matches","POST",{...values,seconds:Number(values.seconds),categories:selected}));}
    catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  function toggleTopic(id) {
    setSelected(current=>current.includes(id) ? current.filter(topic=>topic!==id) : [...current,id]);
  }
  function reset() {
    matchRef.current=null;setMatch(null);sessionStorage.removeItem("split-spark-match");
  }
  return <main>
    <header><h1>Tupilka</h1><p>Викторина для двоих на одном экране</p></header>
    {error && <p className="error" role="alert">{error}</p>}
    {loading ? <p>Проверяем текущий матч…</p> : !match ? <section className="panel setup">
      <h2>Новый матч</h2>
      <form onSubmit={start}>
        <div className="row names">
          <label>Игрок слева · Q W E R<input name="left" maxLength={24} required defaultValue="Игрок 1"/></label>
          <label>Игрок справа · U I O P<input name="right" maxLength={24} required defaultValue="Игрок 2"/></label>
        </div>
        <label>Время на ответ, секунды<input name="seconds" type="number" min="5" max="180" required defaultValue="20"/></label>
        <fieldset className="topics">
          <legend>Темы матча</legend>
          {topics.map(topic=><label key={topic.id}>
            <input type="checkbox" checked={selected.includes(topic.id)} onChange={()=>toggleTopic(topic.id)}/>
            {topic.name} · {topic.count}
          </label>)}
        </fieldset>
        <p>{settings ? settings.questions_per_match+" вопросов на матч · доступно "+questionCount : "Загружаем темы…"}</p>
        <button disabled={busy || !settings || questionCount<settings.questions_per_match}>Начать матч</button>
      </form>
    </section> : match.phase==="finished" ? <section className="panel result">
      <h2>{winner(match.names,match.scores)}</h2>
      <p>{match.names.left} · {match.scores.left} — {match.scores.right} · {match.names.right}</p>
      <button onClick={reset}>Сыграть ещё</button>
    </section> : <>
      <section className="prompt">
        <p>Раунд {match.round} из {match.total} · {topics.find(topic=>topic.id===match.question.category)?.name || legacyCategories[match.question.category] || match.question.category}</p>
        <h2>{match.question.prompt}</h2>
        {match.phase==="playing" && <><p>{remaining} с</p><progress className="clock" max={match.seconds} value={remaining} aria-label="Оставшееся время"/></>}
      </section>
      <div className="arena">{sides.map(side=><Player key={side} side={side} match={match} pending={pendingRef.current[side]} onAnswer={answer}/>)}</div>
      {match.phase==="review" && <button className="next" disabled={busy} onClick={next} aria-keyshortcuts="Enter Space">
        {match.round===match.total ? "Итоги матча" : "Следующий раунд"}
      </button>}
    </>}
    {!loading && !match && <QuestionEditor topics={topics} onSaved={refreshTopics}/>}
    {(!match || match.phase==="finished") && history.length>0 && <section className="panel history">
      <h2>Недавние матчи</h2>
      <ul>{history.map(row=><li key={row.id}>{row.names.left} · {row.scores.left} — {row.scores.right} · {row.names.right}</li>)}</ul>
    </section>}
  </main>;
}
createRoot(document.getElementById("root")).render(<App/>);
