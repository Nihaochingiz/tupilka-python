import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { matchLength, TopicPicker } from "./TopicPicker";

const params = new URLSearchParams(location.search);
const guestPage = location.pathname === "/join";
const hostedOnline = import.meta.env.VITE_HOSTED_ONLINE === "true";
const roomParam = params.get("room") || "";
const savedToken = id => sessionStorage.getItem("tupilka-online:" + id);
const newToken = () => crypto.randomUUID() + crypto.randomUUID();

function inviteLink(tunnel, room) {
  const clean = tunnel.trim().replace(/\/$/, "");
  return /^https:\/\/(?:[a-z\d-]+\.trycloudflare\.com|(?:[a-z\d-]+\.)+ts\.net(?::(?:443|8443|10000))?)$/i.test(clean)
    ? clean + "/join?room=" + room
    : "";
}

function OnlineRound({room, remaining, busy, onAnswer, onNext}) {
  const {match, you, host} = room;
  const {question, phase, round, total, seconds} = match;
  const review = phase === "review";
  const revealed = review;
  const preparing = !revealed && remaining > seconds;
  const answered = match.answered[you];
  return <section className="panel online-round">
    <div className="prompt">
      <p>Раунд {round} из {total}</p>
      <h2>{preparing ? "Приготовьтесь · " + (remaining - seconds) : question.prompt}</h2>
      {!revealed && !preparing && <><p>{remaining} с</p>
        <progress key={round} className="clock" max={seconds} value={remaining}/></>}
    </div>
    {!preparing && <>
      <p className="online-answer-status" role="status">{!revealed && (answered ? "Ответ принят. Ждём остальных…" : "Выбери ответ")}</p>
      <div className="online-answers">
        {question.choices.map((choice,index)=>{
          const correct = revealed && index === question.correct;
          const wrong = revealed && !correct && index === match.answers[you];
          return <button key={index} className={"choice" + (correct ? " correct" : wrong ? " wrong" : "")}
            disabled={busy || revealed || answered || remaining === 0}
            onClick={()=>onAnswer(index)}><kbd>{index+1}</kbd>{choice}{correct && " · Верный ответ"}</button>;
        })}
      </div>
    </>}
    {review && (match.review_remaining_ms != null
      ? <p className="review-count">{round === total ? "Итоги через" : "Следующий раунд через"} {remaining} с</p>
      : host ? <button className="next" disabled={busy} onClick={onNext}>
        {round === total ? "Итоги матча" : "Следующий раунд"}
      </button> : <p>Ждём решения ведущего…</p>)}
  </section>;
}

export function Online() {
  const [room,setRoom] = useState(null);
  const latest = useRef(null);
  const deadline = useRef(0);
  const request = useRef(false);
  const createDraft = useRef(null);
  const [remaining,setRemaining] = useState(0);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [connection,setConnection] = useState("");
  const [tunnel,setTunnel] = useState(params.get("tunnel") || sessionStorage.getItem("tupilka-tunnel") || "");
  const [identity,setIdentity] = useState(()=>{
    const token = roomParam && savedToken(roomParam);
    return token ? {id:roomParam,token} : null;
  });
  const [settings,setSettings] = useState(null);
  const selected = room?.categories ?? [];
  const topicPicks = room?.topic_picks ?? {};
  const ownTopics = selected.filter(topic=>topicPicks[topic]?.includes(room.you));
  const pickedBy = new Map(selected.map(topic=>[topic,
    room.players.filter(player=>topicPicks[topic]?.includes(player.slot)).map(player=>player.name)]));
  const [seconds,setSeconds] = useState("20");
  const [reviewSeconds,setReviewSeconds] = useState("10");
  const [copied,setCopied] = useState(false);
  const invite = room?.host
    ? hostedOnline ? new URL("/join?room="+room.id,location.origin).href : inviteLink(tunnel,room.id)
    : "";
  const [requestedLength,setRequestedLength] = useState("");
  const length = matchLength(settings,selected,requestedLength);

  const accept = useCallback(data=>{
    const current = latest.current;
    if (current?.id === data.id) {
      if (current.match && (!data.match || current.match.version > data.match.version)) return;
      if ((current.revision ?? 0) > (data.revision ?? 0)) return;
    }
    const match = data.match;
    const remainingMs = match?.phase === "playing" ? match.remaining_ms + (match.starts_in_ms ?? 0) : match?.review_remaining_ms;
    if (remainingMs != null) {
      const proposed = performance.now() + remainingMs;
      deadline.current = current?.id === data.id && current.match?.phase === match.phase && current.match.round === match.round
        ? Math.min(proposed,deadline.current) : proposed;
      setRemaining(Math.max(0,Math.ceil((deadline.current-performance.now())/1000)));
    } else {
      deadline.current = 0;
      setRemaining(0);
    }
    latest.current = data;
    setRoom(data);
  },[]);

  useEffect(()=>{
    const supplied = params.get("tunnel");
    if (!hostedOnline && supplied && inviteLink(supplied,"")) sessionStorage.setItem("tupilka-tunnel",supplied);
  },[]);

  const inLobby = Boolean(room && !room.match);
  useEffect(()=>{
    if (inLobby && !settings) api("/quiz").then(setSettings).catch(e=>setMessage(e.message));
  },[inLobby,settings]);

  useEffect(()=>{
    if (!identity) return;
    let active = true;
    let timer;
    function later(delay) { timer = setTimeout(poll,delay); }
    async function poll() {
      try {
        const data = await api("/online/rooms/"+identity.id,"GET",undefined,identity.token);
        if (!active) return;
        accept(data);
        setConnection("");
        later(data.match?.phase === "finished" ? 3500 : data.match?.starts_in_ms ? 250 : 700);
      } catch (error) {
        if (!active) return;
        if (error.status === 401 || error.status === 404) {
          sessionStorage.removeItem("tupilka-online:"+identity.id);
          setIdentity(null);
          setMessage(error.message);
          latest.current = null;
          createDraft.current = null;
          setRoom(null);
          return;
        }
        setConnection("Соединение прервалось. Пробуем снова…");
        later(1500);
      }
    }
    poll();
    return ()=>{active=false;clearTimeout(timer);};
  },[identity,accept]);

  const countingDown = room?.match?.phase === "playing" || room?.match?.review_remaining_ms != null;
  useEffect(()=>{
    if (!countingDown) return;
    const timer = setInterval(()=>setRemaining(Math.max(0,Math.ceil((deadline.current-performance.now())/1000))),150);
    return ()=>clearInterval(timer);
  },[countingDown,room?.match?.round,room?.match?.phase]);

  const mutate = useCallback(async (operation,data)=>{
    if (!identity || request.current) return;
    request.current = true;
    setBusy(true);
    setMessage("");
    try {
      accept(await api("/online/rooms/"+identity.id+"/"+operation,"POST",data,identity.token));
    } catch (error) {
      if (error.status !== 409 || operation === "start" || operation === "topics") setMessage(error.message);
    } finally { request.current = false; setBusy(false); }
  },[identity,accept]);

  const answer = useCallback(choice=>{
    const current = latest.current;
    if (current?.match?.phase === "playing" && !current.match.answered[current.you] &&
        performance.now() >= deadline.current - current.match.seconds * 1000 && performance.now()<deadline.current)
      mutate("answer",{round:current.match.round,choice});
  },[mutate]);

  const next = useCallback(()=>{
    const current = latest.current;
    if (current?.host && current.match?.phase === "review" && current.match.review_remaining_ms == null) mutate("next",{round:current.match.round});
  },[mutate]);

  useEffect(()=>{
    function keydown(event) {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
          event.target instanceof Element && (event.target.closest("input,select,textarea,button") &&
            !(event.target.closest(".theme-switch") && /^[1-4]$/.test(event.key)))) return;
      if (latest.current?.match?.phase === "playing" && /^[1-4]$/.test(event.key)) {
        event.preventDefault();
        answer(Number(event.key)-1);
      }
      if (latest.current?.host && latest.current?.match?.phase === "review" &&
          latest.current.match.review_remaining_ms == null && (event.key === "Enter" || event.code === "Space")) {
        event.preventDefault();
        next();
      }
    }
    window.addEventListener("keydown",keydown);
    return ()=>window.removeEventListener("keydown",keydown);
  },[answer,next]);

  async function enter(event) {
    event.preventDefault();
    if (request.current) return;
    request.current = true;
    const name = new FormData(event.currentTarget).get("name");
    setBusy(true);
    setMessage("");
    try {
      if (!createDraft.current) {
        const id = guestPage ? roomParam : crypto.randomUUID();
        createDraft.current = {id,token:savedToken(id) || newToken()};
      }
      const {id,token} = createDraft.current;
      sessionStorage.setItem("tupilka-online:"+id,token);
      const data = guestPage
        ? await api("/online/rooms/"+id+"/join","POST",{name},token)
        : await api("/online/rooms","POST",{name,room_id:id},token);
      if (!guestPage) {
        const url = new URL(location.href);
        url.searchParams.set("room",id);
        history.replaceState(null,"",url);
      }
      setIdentity({id,token});
      accept(data);
    } catch (error) { setMessage(error.message); }
    finally { request.current = false; setBusy(false); }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(invite);
      setCopied(true);
    } catch { setMessage("Скопируй ссылку из поля приглашения."); }
  }

  function toggle(topic) {
    mutate("topics",{category:topic,selected:!ownTopics.includes(topic)});
  }

  const match = room?.match;
  if (match?.phase === "finished") {
    return <main className="online-finale">
      <OnlineResult players={room.players} scores={match.scores} host={room.host} phrase={match.winner_phrase}/>
    </main>;
  }
  return <main className={match ? "online in-match" : "online"}>
    <header>
      <h1>Tupilka онлайн</h1>
      <p>Каждый игрок отвечает со своего устройства.</p>
      {!guestPage && !hostedOnline && <a href="/">Игра на одном экране</a>}
    </header>
    {message && <p className="error" role="alert">{message}</p>}
    {connection && <p role="status">{connection}</p>}
    {!room && (identity ? <p>Подключаемся к комнате…</p> : guestPage && !roomParam
      ? <section className="panel"><h2>Нужна ссылка-приглашение</h2><p>Попроси ведущего прислать ссылку на комнату.</p></section>
      : <section className="panel setup">
          <h2>{guestPage ? "Войти в комнату" : "Создать комнату"}</h2>
          <form onSubmit={enter}>
            <label>Твоё имя<input name="name" required maxLength={24} autoComplete="nickname"/></label>
            <button disabled={busy}>{guestPage ? "Войти" : "Создать комнату"}</button>
          </form>
        </section>)}
    {room && !match && <div className="grid online-lobby">
      <section className="panel">
        <h2>Игроки · {room.players.length}/{room.capacity}</h2>
        <ol>{room.players.map(player=><li key={player.slot}>
          {player.name}{player.slot === room.you ? " · ты" : ""}{player.slot === "left" ? " · ведущий" : ""}
        </li>)}</ol>
        {room.host ? <div className="stack">
          {!hostedOnline && <label>Публичный HTTPS-адрес
            <input value={tunnel} placeholder="https://…"
              onChange={event=>{
                setTunnel(event.target.value);
                sessionStorage.setItem("tupilka-tunnel",event.target.value);
                setCopied(false);
              }}/>
          </label>}
          {invite && <>
            <label>Ссылка для друзей<input readOnly value={invite} onFocus={event=>event.target.select()}/></label>
            <button className="secondary" onClick={copyInvite}>{copied ? "Скопировано" : "Скопировать приглашение"}</button>
          </>}
          {!hostedOnline && !invite && <p>Вставь HTTPS-адрес из вывода Cloudflare Quick Tunnel или Tailscale Funnel.</p>}
        </div> : <p>Ведущий начнёт матч, когда все соберутся.</p>}
      </section>
      <section className="panel">
        <h2>{room.host ? "Настройки матча" : "Выбор тем"}</h2>
        <form onSubmit={event=>{
          event.preventDefault();
          if (room.host && length.valid) mutate("start",{categories:selected,seconds:Number(seconds),
            review_seconds:Number(reviewSeconds),question_count:length.count});
        }}>
          {room.host && <><label>Время на ответ, секунды<input type="number" min="5" max="180" required value={seconds}
            onChange={event=>setSeconds(event.target.value)}/></label>
          <label>Пауза после показа ответа, секунды<input type="number" min="3" max="60" required value={reviewSeconds}
            onChange={event=>setReviewSeconds(event.target.value)}/></label></>}
          <TopicPicker topics={settings?.categories ?? []} selected={ownTopics} onToggle={toggle} pickedBy={pickedBy}
            length={room.host ? length : null} requested={requestedLength} onLengthChange={setRequestedLength}
            topicsDisabled={busy}/>
          {room.host && <button disabled={busy || !length.valid || room.players.length<2}>Начать матч</button>}
        </form>
      </section>
    </div>}
    {match && <>
      <section className="panel online-scores" aria-label="Счёт">
        {room.players.map(player=><div key={player.slot}>
          <span>{player.name}{player.slot===room.you ? " · ты" : ""}</span>
          {match.answers && <span className={"round-award" + (match.awards[player.slot] ? " hit" : match.answers[player.slot] == null ? "" : " miss")}>
            {match.awards[player.slot] ? "Верно · +" + match.awards[player.slot]
              : match.answers[player.slot] == null ? "Время вышло" : "Неверно"}
          </span>}
          <strong>{match.scores[player.slot]}</strong>
        </div>)}
      </section>
      <OnlineRound key={match.round} room={room} remaining={remaining} busy={busy} onAnswer={answer} onNext={next}/>
    </>}
  </main>;
}

const confettiColors = ["#6749eb", "#ba37a6", "#f0a210", "#069290", "#ed5a74", "#2d6ae6"];

function OnlineResult({players,scores,host,phrase}) {
  const best = Math.max(...Object.values(scores));
  const standings = [...players].sort((a,b)=>scores[b.slot]-scores[a.slot]);
  const winners = standings.filter(player=>scores[player.slot]===best);
  const tie = winners.length > 1;
  const message = phrase && phrase.charAt(0).toLocaleUpperCase("ru") + phrase.slice(1);
  return <>
    <section className="online-result" aria-live="polite">
      <div className="victory-confetti" aria-hidden="true">
        {Array.from({length: 42}, (_,index)=><span key={index} style={{
          "--x": ((index*37 + 3)%99) + "%",
          "--y": ((index*23 + 4)%94) + "%",
          "--delay": -(index%11)*.19 + "s",
          "--rotation": (index*47)%360 + "deg",
          backgroundColor: confettiColors[index%confettiColors.length],
        }}/>)}
      </div>
      <div className="online-result-content">
        <p className="victory-label">Итоги матча</p>
        <div className="victory-medal" aria-hidden="true">
          <span>✦</span><span>{tie ? "🏅" : "🏆"}</span><span>✦</span>
        </div>
        <h1>{tie ? "Ничья!" : "Победитель"}</h1>
        <p className="victory-name">{winners.map(player=>player.name).join(", ")}</p>
        {!tie && message && <p className="victory-phrase">{message}</p>}
      </div>
    </section>
    <section className="panel victory-scores" aria-labelledby="final-scores">
      <h2 id="final-scores">Итоговый счёт</h2>
      <ol>
        {standings.map(player=><li key={player.slot} className={scores[player.slot]===best ? "leader" : undefined}>
          <span>{player.name}</span><strong>{scores[player.slot]}</strong>
        </li>)}
      </ol>
      {host && <a className="victory-action" href="/online">Создать новую комнату</a>}
    </section>
  </>;
}
