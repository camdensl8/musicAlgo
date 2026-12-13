"use client";

import { useState } from "react";

export default function Login() {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }) });
    if (res.ok) window.location.href = "/";
    else setError("That's not it.");
  };

  return (
    <main className="app">
      <div className="wordmark">musicAlgo</div>
      <form className="login paper" onSubmit={submit}>
        <h1 style={{ fontFamily: "var(--display)", margin: "0 0 14px", fontSize: 30 }}>Members only</h1>
        <input className="input" type="password" placeholder="Passcode" value={passcode} onChange={(e) => setPasscode(e.target.value)} autoFocus />
        {error && <p className="error-text">{error}</p>}
        <div className="btn-row">
          <button className="btn btn-primary" type="submit">
            Walk down to the water
          </button>
        </div>
      </form>
    </main>
  );
}
