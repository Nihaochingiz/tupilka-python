import { Standings } from "./Standings";
import { Review } from "./Review";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { QuestionEditor } from "./QuestionEditor";
import { Online } from "./Online";
import { matchLength, TopicPicker } from "./TopicPicker";
import { ThemeSwitch } from "./ThemeSwitch";
import "./style.css";
import "./winter.css";

const legacyCategories = {world:"География", science:"Наука", culture:"Культура", winter_holidays:"Новый год и Рождество"};
const layouts = {
  left: [["KeyQ","Q"],["KeyW","W"],["KeyE","E"],["KeyR","R"]],
  right: [["KeyU","U"],["KeyI","I"],["KeyO","O"],["KeyP","P"]],
  third: [["KeyA","A"],["KeyS","S"],["KeyD","D"],["KeyF","F"]],
  fourth: [["KeyJ","J"],["KeyK","K"],["KeyL","L"],["Semicolon",";"]],
};
const slots = Object.keys(layouts);
const gamepadButtons = [0,1,2,3,9];
const activeSlots = names => slots.filter(side=>Object.hasOwn(names,side));
const scoreLine = (names,scores) => activeSlots(names).map(side=>names[side]+" · "+scores[side]).join("  |  ");

function winner(names,scores) {
  const sides = activeSlots(names);
  if (sides.length===1) return "Ваш результат";
  const highest = Math.max(...sides.map(side=>scores[side]));
  const leaders = sides.filter(side=>scores[side]===highest);
  return leaders.length===1 ? "Победитель — "+names[leaders[0]] : "Ничья · "+leaders.map(side=>names[side]).join(", ");
}

function Player({side,match,pending,onAnswer}) {
  const {question, names, scores, answered} = match;
  const locked = answered[side] || pending || match.phase!=="playing";
  const status = answered[side] ? "Ответ принят" : pending ? "Отправляем ответ…" : "Выбирайте ответ";
  return <section className={"panel player "+side} aria-label={"Игрок "+(slots.indexOf(side)+1)}>
    <h2>{names[side]}</h2><div className="score">{scores[side]} очков</div><p className="answer-status" aria-live="polite">{status}</p>
    {question.choices.map((choice,index)=>
      <button key={index} className="choice" disabled={locked} onClick={()=>onAnswer(side,index)}>
        <kbd>{layouts[side][index][1]}</kbd><span>{choice}</span>
      </button>)}
  </section>;
}

function App() {
  const [match,setMatch] = useState(null);
  const [playerCount,setPlayerCount] = useState(2);
  const [playerNames,setPlayerNames] = useState(slots.map((_,index)=>"Игрок "+(index+1)));
  const matchRef = useRef(null);
  const [remaining,setRemaining] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [history,setHistory] = useState([]);
  const [settings,setSettings] = useState(null);
  const [selected,setSelected] = useState([]);
  const topics = settings?.categories ?? [];
  const [requestedLength,setRequestedLength] = useState("");
  const length = matchLength(settings,selected,requestedLength);
  const refreshTopics = () => api("/quiz").then(setSettings);
  const [loading,setLoading] = useState(true);
  const pendingRef = useRef({});
  const advancing = useRef(false);
  const [,invalidate] = useState(0);
  const accept = useCallback(data=>{
    const current = matchRef.current;
    if(current?.id===data.id && data.version<current.version) return;
    const remainingMs = data.phase === "playing" ? data.remaining_ms : data.review_remaining_ms ?? 0;
    const proposed = performance.now() + remainingMs;
    data.endsAt = current?.id === data.id && current.round === data.round && current.phase === data.phase
      ? Math.min(current.endsAt, proposed) : proposed;
    matchRef.current = data;
    setRemaining(Math.max(0, Math.ceil((data.endsAt-performance.now())/1000)));
    setMatch(data);
    sessionStorage.setItem("split-spark-match", data.id);
  },[]);
  useEffect(()=>{
    api("/quiz").then(setSettings).catch(e=>setError(e.message));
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
    if (match?.phase!=="playing" && match?.review_remaining_ms == null) return;
    let fetching=false;
    let nextFetch=0;
    const timer=setInterval(async ()=>{
      if (matchRef.current !== match) return;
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
    if (current?.phase !== "review" || current.review_remaining_ms != null || advancing.current) return;
    advancing.current = true;
    setBusy(true);setError("");
    try {
      const result = await api("/matches/"+current.id+"/next","POST",{round:current.round});
      if (matchRef.current?.id === current.id) accept(result);
    }
    catch(e) {setError(e.message);}
    finally {advancing.current = false;setBusy(false);}
  },[accept]);


  useEffect(()=>{
    function onKey(event) {
      if (event.altKey || event.ctrlKey || event.metaKey ||
          event.target.closest("input,select,textarea,[contenteditable=true]") ||
          (event.target.closest(".theme-switch") && (event.key === "Enter" || event.code === "Space"))) return;
      if (matchRef.current?.phase === "review" && (event.key === "Enter" || event.code === "Space")) {
        event.preventDefault();
        if (!event.repeat) next();
        return;
      }
      if (event.repeat) return;
      const current = matchRef.current;
      if (current?.phase !== "playing") return;
      const side = activeSlots(current.names).find(player=>layouts[player].some(([code])=>code===event.code));
      if(side) {
        event.preventDefault();
        answer(side,layouts[side].findIndex(([code])=>code===event.code));
      }
    }
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[answer,next]);

  useEffect(()=>{
    if (typeof navigator.getGamepads !== "function") return;
    const previous = [];
    let frame;
    function poll() {
      let pads;
      try { pads = navigator.getGamepads(); }
      catch { return; }
      const current = matchRef.current;
      const focused = document.hasFocus();
      slots.forEach((side,index)=>{
        const pad = pads[index];
        const pressed = pad?.mapping==="standard"
          ? gamepadButtons.map(button=>Boolean(pad.buttons[button]?.pressed))
          : [];
        const old = previous[index];
        previous[index] = pressed;
        if (!focused || !current?.names[side]) return;
        const justPressed = button=>pressed[button] && !old?.[button];
        if (current.phase==="review" && justPressed(4)) next();
        if (current.phase==="playing") {
          const choice = pressed.slice(0,4).findIndex((_,button)=>justPressed(button));
          if (choice >= 0) answer(side,choice);
        }
      });
      frame = requestAnimationFrame(poll);
    }
    frame = requestAnimationFrame(poll);
    return ()=>cancelAnimationFrame(frame);
  },[answer,next]);

  async function start(event) {
    event.preventDefault();
    if (!length.valid) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);setError("");
    try {accept(await api("/matches","POST",{players:playerNames.slice(0,playerCount),seconds:Number(values.seconds),review_seconds:Number(values.reviewSeconds),categories:selected,question_count:length.count}));}
    catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  function toggleTopic(id) {
    setSelected(current=>current.includes(id) ? current.filter(topic=>topic!==id) : [...current,id]);
  }
  function reset() {
    matchRef.current=null;setMatch(null);sessionStorage.removeItem("split-spark-match");
  }
  return <main>
    <header><h1>Tupilka</h1><p>Викторина для одного–четырёх игроков на одном экране</p><a href="/online">Играть онлайн</a></header>
    {error && <p className="error" role="alert">{error}</p>}
    {loading ? <p>Проверяем текущий матч…</p> : !match ? <section className="panel setup">
      <h2>Новый матч</h2>
      <form onSubmit={start}>
        <label>Количество игроков<select value={playerCount} onChange={event=>setPlayerCount(Number(event.target.value))}>
          {[1,2,3,4].map(count=><option key={count} value={count}>{count}</option>)}
        </select></label>
        <div className="row names">
          {slots.slice(0,playerCount).map((side,index)=><label key={side}>
            Игрок {index+1} · {layouts[side].map(([,key])=>key).join(" ")}
            <input name={side} maxLength={24} required value={playerNames[index]} onChange={event=>{
              const name = event.target.value;
              setPlayerNames(current=>current.map((old,position)=>index===position?name:old));
            }}/>
          </label>)}
        </div>
        <label>Время на ответ, секунды<input name="seconds" type="number" min="5" max="180" required defaultValue="20"/></label>
        <label>Разбор ответов, секунды<input name="reviewSeconds" type="number" min="3" max="60" required defaultValue="10"/></label>
        <TopicPicker topics={topics} selected={selected} onToggle={toggleTopic}
          length={length} requested={requestedLength} onLengthChange={setRequestedLength}/>
        <button disabled={busy || !length.valid}>Начать матч</button>
      </form>
    </section> : match.phase==="finished" ? <section className="panel result">
      <h2>{winner(match.names,match.scores)}</h2>
      <Standings players={activeSlots(match.names).map(slot=>({slot,name:match.names[slot]}))} scores={match.scores}/>
      <button onClick={reset}>Сыграть ещё</button>
    </section> : <>
      <section className="prompt">
        <p>Раунд {match.round} из {match.total} · {topics.find(topic=>topic.id===match.question.category)?.name || legacyCategories[match.question.category] || match.question.category}</p>
        <h2>{match.question.prompt}</h2>
        {match.phase==="playing" && <><p>{remaining} с</p><progress className="clock" max={match.seconds} value={remaining} aria-label="Оставшееся время"/></>}
      </section>
      {match.phase==="playing" ? <>
      <p className="gamepad-hint">Xbox: A, B, X, Y — варианты по порядку.</p>
      <div className="arena" data-players={activeSlots(match.names).length}>{activeSlots(match.names).map(side=><Player key={side} side={side} match={match} pending={pendingRef.current[side]} onAnswer={answer}/>)}</div>
      </> : <section className="panel online-round">
      <Review match={match}/>
      {match.review_remaining_ms != null
        ? <p className="review-count">{match.round===match.total ? "Итоги через" : "Следующий раунд через"} {remaining} с</p>
        : <button className="next" disabled={busy} onClick={next} aria-keyshortcuts="Enter Space">
        {match.round===match.total ? "Итоги матча" : "Следующий раунд"}
      </button>}</section>}
    </>}
    {!loading && !match && <QuestionEditor topics={topics} onSaved={refreshTopics}/>}
    {(!match || match.phase==="finished") && history.length>0 && <section className="panel history">
      <h2>Недавние матчи</h2>
      <ul>{history.map(row=><li key={row.id}>{scoreLine(row.names,row.scores)}</li>)}</ul>
    </section>}
  </main>;
}
const online = ["/online", "/join"].includes(location.pathname);
createRoot(document.getElementById("root")).render(<><ThemeSwitch/>{online ? <Online/> : <App/>}</>);
