import React, { useEffect, useState } from "react";

const storageKey = "tupilka-theme";

function readTheme() {
  try { return localStorage.getItem(storageKey) === "winter"; }
  catch { return false; }
}

export function ThemeSwitch() {
  const [winter, setWinter] = useState(readTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = winter ? "winter" : "classic";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", winter ? "#103748" : "#f2f6ff");
  }, [winter]);
  useEffect(() => {
    function sync(event) {
      if (event.key === storageKey || event.key === null) setWinter(readTheme());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function toggle() {
    setWinter(!winter);
    try { localStorage.setItem(storageKey, winter ? "classic" : "winter"); }
    catch { /* Switching still works when storage is disabled. */ }
  }

  return <div className="theme-bar">
    <button className="theme-switch" type="button" role="switch" aria-checked={winter} onClick={toggle}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {[0,60,120,180,240,300].map(angle=>
          <path key={angle} transform={"rotate("+angle+" 12 12)"} d="M12 12V2 M8.8 4.5 12 7.5 15.2 4.5"/>)}
      </svg>
      Новогодняя тема
      <span className="theme-track" aria-hidden="true"/>
    </button>
  </div>;
}
