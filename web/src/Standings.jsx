import React from "react";

export function Standings({players, scores}) {
  const rows = [...players].sort((a,b)=>scores[b.slot]-scores[a.slot]);
  return <table className="standings" aria-label="Итоговый счёт">
    <thead><tr><th>Место</th><th>Игрок</th><th>Очки</th></tr></thead>
    <tbody>{rows.map(({slot,name})=>{
      const rank = rows.findIndex(p=>scores[p.slot]===scores[slot])+1;
      return <tr key={slot} className={rank===1 ? "leader" : undefined}>
        <td>{rank}</td><th scope="row">{name}</th><td>{scores[slot]}</td>
      </tr>;
    })}</tbody>
  </table>;
}
