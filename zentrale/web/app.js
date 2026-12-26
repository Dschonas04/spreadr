// Spreadr: holt alle drei Sekunden die Lage der Zentrale und zeichnet den offenen Bereich.
"use strict";
(() => {
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const zahl = (n, stellen = 0) => Number(n).toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
  const gb = (mib) => zahl(mib / 1024, 1) + " GB";
  const MIB = 1048576;
  const BEREICHE = ["modelle", "endpunkte", "rechner", "protokoll"];
  const CPU = "server/CPU";

  let lage = null, bereich = "modelle", gewaehlt = {}, entwurf = null, pruefung = {};

  // ---- Verbindung zur Zentrale ----
  async function api(methode, pfad, daten) {
    const a = await fetch(pfad, {
      method: methode,
      headers: { "X-Zentrale": "1", ...(daten === undefined ? {} : { "Content-Type": "application/json" }) },
      body: daten === undefined ? undefined : JSON.stringify(daten),
    });
    if (a.status === 401) { location.href = "/sso/seite?ziel=/"; throw new Error("Bitte anmelden"); }
    const j = await a.json().catch(() => ({}));
    if (!a.ok) throw new Error(j.fehler || `Fehler ${a.status}`);
    return j;
  }
  async function tun(methode, pfad, daten, text) {
    try {
      lage = await api(methode, pfad, daten);
      if (text) melden(text);
      return true;
    } catch (e) { melden(e.message, true); return false; } finally { zeichnen(); }
  }
  function melden(text, fehler) {
    const m = el("meldung");
    m.textContent = text; m.className = fehler ? "fehler" : ""; m.hidden = false;
    clearTimeout(melden.t);
    melden.t = setTimeout(() => { m.hidden = true; }, fehler ? 10000 : 4000);
  }

  // ---- Daten aufbereiten ----
  const pfad = (name) => encodeURIComponent(name);
  const schluessel = (o) => `${o.geraet}/${o.karte}`;
  const server = () => lage.server || {};
  const karten = () => lage.karten || [];
  const farbe = (geraet) => `--farbe:var(--r${Math.max(0, [...new Set(karten().map((k) => k.geraet))].indexOf(geraet)) % 5})`;
  const kurz = (n) => String(n || "").replace(/\.(fritz\.box|local|lan|home)$/i, "");

  function modelle() {
    const l = new Map();
    for (const m of server().modelle || []) l.set(m.id, { name: m.id, status: m.status, gescheitert: m.gescheitert, datei: m.datei, kontext: m.kontext, ruhe: m.ruhe });
    for (const m of lage.modelle || []) {
      const x = l.get(m.name) || { name: m.name, status: "fehlt" };
      l.set(m.name, { ...x, datei: m.datei || x.datei, kontext: m.kontext || x.kontext });
    }
    return [...l.values()].map((m) => {
      const d = (server().dateien || []).find((x) => x.pfad === m.datei);
      return { ...m, mib: d ? d.bytes / MIB : 0, belegung: (lage.belegung || {})[m.name] || { orte: [] } };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  function stand(m) {
    if (m.belegung.wartet) return ["warn", "wartet auf " + m.belegung.wartet.join(", ")];
    if (m.gescheitert) return ["schlecht", "Start gescheitert"];
    return { loaded: ["gut", "geladen"], loading: ["warn", "lädt"], sleeping: ["ruht", "schläft"], unloaded: ["", "aus"], fehlt: ["warn", "nach Neustart"] }[m.status] || ["", m.status];
  }
  const standText = ([art, text]) => `<span class="stand ${art}" title="${esc(text)}">${esc(text)}</span>`;

  // ---- Modelle: Belegungsplan ----
  function anteile(m) {
    const orte = entwurf && entwurf.name === m.name && entwurf.fest ? prozent(entwurf.orte) : m.belegung.orte || [];
    return new Map(orte.map((o) => [schluessel(o), o.anteil]));
  }
  function prozent(orte) {
    const s = orte.reduce((a, o) => a + (o.anteil || 0), 0) || 1;
    return orte.map((o) => ({ ...o, anteil: 100 * (o.anteil || 0) / s }));
  }
  function modelleZeichnen() {
    const k = karten(), gruppen = [];
    for (const x of k) {
      const g = gruppen.find((y) => y.geraet === x.geraet);
      if (g) g.n++; else gruppen.push({ geraet: x.geraet, wo: x.wo, n: 1, bereit: x.bereit });
    }
    const l = lage.laden || {};
    const werkzeug = `<div class="werkzeug"><h1>Modelle</h1><span class="rechts"><button data-tat="einrichten"><svg class="symbol" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/></svg>Modell einrichten</button><button data-tat="laden"><svg class="symbol" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>Modell herunterladen</button></span></div><div class="unterzeile">` +
      (l.laeuft ? `<span>${esc(l.datei)}: ${zahl(l.gesamt ? 100 * l.fertig / l.gesamt : 0)} %</span>` : "") +
      `<label class="haken"><input type="checkbox" data-tat="automatik"${lage.automatisch ? " checked" : ""}> Neu verteilen, wenn Rechner kommen oder gehen</label></div>`;
    const kopf = `<thead><tr><th rowspan="2">Modell</th><th rowspan="2">Zustand</th><th rowspan="2" class="zahl">Größe</th><th rowspan="2" class="zahl">Kontext</th>` +
      gruppen.map((g) => `<th class="wo" colspan="${g.n + (g.geraet === "server" ? 1 : 0)}" style="${farbe(g.geraet)}"><span title="${esc(g.wo)}">${esc(g.wo)}</span></th>`).join("") + "</tr><tr>" +
      gruppen.map((g) => k.filter((x) => x.geraet === g.geraet).map((x) =>
        `<th class="karte${x.bereit ? "" : " weg"}" style="${farbe(x.geraet)}"><b>${esc(x.name)}</b>${x.bereit ? `${gb(x.belegt_mib)} von ${gb(x.gesamt_mib)}` : "nicht freigegeben"}` +
        `<span class="fuell"><i style="width:${Math.min(100, 100 * x.belegt_mib / Math.max(1, x.gesamt_mib))}%"></i></span></th>`).join("") +
        (g.geraet === "server" ? `<th class="karte" style="--farbe:var(--neben)"><b>Prozessor</b>Arbeitsspeicher</th>` : "")).join("") + "</tr></thead>";
    const spalten = gruppen.flatMap((g) => [...k.filter((x) => x.geraet === g.geraet), ...(g.geraet === "server" ? [{ geraet: "server", karte: "CPU", wo: "Server", name: "Prozessor", bereit: true }] : [])]);
    const zeilen = modelle().map((m) => {
      const a = anteile(m), b = m.belegung;
      const fest = entwurf && entwurf.name === m.name ? entwurf.fest : b.fest;
      return `<tr data-wahl="${esc(m.name)}" aria-selected="${gewaehlt.modelle === m.name}"><td><button class="name" data-tat="waehlen">${esc(m.name)}</button></td>` +
        `<td>${standText(stand(m))}</td><td class="zahl">${m.mib ? gb(m.mib) : ""}</td><td class="zahl">${m.kontext ? zahl(m.kontext) : ""}</td>` +
        spalten.map((s) => {
          const w = a.get(schluessel(s)), cpu = s.karte === "CPU";
          const inhalt = w ? `<i style="width:${cpu ? 100 : w}%"></i><span>${cpu ? "ganz" : zahl(w) + " %"}</span>`
            : cpu && b.ausgelagert ? `<span title="Experten dieser Schichten liegen im Arbeitsspeicher">${b.ausgelagert} Schichten</span>` : "";
          return `<td class="feld${fest ? "" : " frei"}${s.bereit ? "" : " weg"}" style="${cpu ? "--farbe:var(--neben)" : farbe(s.geraet)}">` +
            `<button data-tat="feld" data-karte="${esc(schluessel(s))}" aria-pressed="${Boolean(w)}" aria-label="${esc(`${m.name} auf ${s.wo} ${s.name}`)}">${inhalt}</button></td>`;
        }).join("") + "</tr>";
    }).join("");
    return werkzeug + `<table class="plan">${kopf}<tbody>${zeilen || `<tr><td colspan="9" class="leer">llama-server meldet keine Modelle.</td></tr>`}</tbody></table>`;
  }

  // Der Entwurf hält Änderungen, bis „Übernehmen“ sie abschickt.
  function entwerfen(m) {
    const b = m.belegung;
    return { name: m.name, fest: b.fest, orte: (b.orte || []).map((o) => ({ ...o, anteil: Math.round(o.anteil) })), kontext: m.kontext || 0, ausgelagert: b.ausgelagert || 0, offen: false };
  }
  function nachSpeicher(orte) {
    const mitte = orte.map((o) => ({ ...o, anteil: (karten().find((k) => schluessel(k) === schluessel(o)) || { gesamt_mib: 1 }).gesamt_mib }));
    return prozent(mitte).map((o) => ({ ...o, anteil: Math.round(o.anteil) }));
  }
  function karteUmschalten(s) {
    const [geraet, karte] = [s.slice(0, s.indexOf("/")), s.slice(s.indexOf("/") + 1)];
    const war = entwurf.orte.some((o) => schluessel(o) === s);
    let orte = entwurf.orte.filter((o) => schluessel(o) !== s && schluessel(o) !== CPU);
    if (s === CPU) orte = war ? orte : [{ geraet, karte, anteil: 100 }];
    else { if (!war) orte.push({ geraet, karte }); orte = nachSpeicher(orte); }
    if (!orte.length) return melden("Ein Modell braucht mindestens einen Platz.", true);
    Object.assign(entwurf, { orte, fest: true, offen: true });
  }

  function modellDetail(m) {
    const e = entwurf, dabei = new Map(e.orte.map((o) => [schluessel(o), o.anteil])), teile = new Map(prozent(e.orte).map((o) => [schluessel(o), o.anteil]));
    const cpu = dabei.has(CPU);
    const zeilen = karten().map((k) => {
      const s = schluessel(k), an = dabei.has(s), mib = an && !cpu ? m.mib * teile.get(s) / 100 : 0, voll = mib > k.gesamt_mib * .95 && !e.ausgelagert;
      return `<tr style="${farbe(k.geraet)}"><td><label class="haken"><input type="checkbox" data-ort="${esc(s)}"${an ? " checked" : ""}${e.fest ? "" : " disabled"}> ${esc(k.wo)}, ${esc(k.name)}</label></td>` +
        `<td><input type="number" min="1" max="100" data-anteil="${esc(s)}" value="${an ? dabei.get(s) : ""}"${an && e.fest ? "" : " disabled"} aria-label="Anteil in Prozent"> %</td>` +
        `<td><span class="balken${voll ? " voll" : ""}"><i style="width:${Math.min(100, 100 * mib / Math.max(1, k.gesamt_mib))}%"></i></span></td>` +
        `<td class="zahl${voll ? " stand schlecht" : ""}">${an ? `${gb(mib)} von ${gb(k.gesamt_mib)}` : gb(k.gesamt_mib)}</td></tr>`;
    }).join("") + `<tr><td colspan="4"><label class="haken"><input type="checkbox" data-ort="${CPU}"${cpu ? " checked" : ""}${e.fest ? "" : " disabled"}> Server, nur Prozessor und Arbeitsspeicher (langsam)</label></td></tr>`;
    const laeuft = m.status === "loaded" || m.status === "loading" || m.status === "sleeping";
    const knoepfe = (e.offen ? `<button class="haupt" data-tat="uebernehmen">Übernehmen</button><button data-tat="verwerfen">Verwerfen</button>` : "") +
      (m.status === "fehlt" ? "" : m.status === "sleeping" ? `<button data-tat="starten">Wecken</button>` : laeuft ? "" : `<button data-tat="starten">Starten</button>`) +
      (laeuft ? `<button data-tat="entladen">Entladen</button>` : "") +
      (m.belegung.grundlage ? (m.belegung.geaendert ? `<button data-tat="entfernen">Zurücksetzen</button>` : "") : `<button data-tat="entfernen">Entfernen</button>`);
    const namen = (lage.endpunkte || []).filter((x) => x.modell === m.name).map((x) => x.name);
    return `<div class="titel"><h2>${esc(m.name)}</h2>${standText(stand(m))}<span class="rechts">${knoepfe}</span></div>` +
      `<div class="spalten"><div><h2>Verteilung</h2><p class="wahl"><label><input type="radio" name="art" data-art="frei"${e.fest ? "" : " checked"}> ${m.belegung.grundlage ? "Vorgabe des Servers" : "Selbst verteilen"}</label>` +
      `<label><input type="radio" name="art" data-art="fest"${e.fest ? " checked" : ""}> Feste Karten</label></p><table class="verteilen">${zeilen}</table>` +
      `${m.belegung.wartet && m.belegung.grundlage ? `<p class="hinweis warn">Bis ${esc(m.belegung.wartet.join(", "))} da ist, gilt die Vorgabe des Servers.</p>` : ""}<p class="neben">Gezählt sind die Gewichte. Der Kontext braucht zusätzlich Speicher${e.ausgelagert ? ", ausgelagerte Schichten entsprechend weniger" : ""}.</p></div>` +
      `<div><h2>Einstellungen</h2><div class="felder"><label for="f-kontext">Kontext (Token)</label><span><input type="number" id="f-kontext" data-feld="kontext" min="0" step="1024" value="${e.kontext}"></span>` +
      `<label for="f-aus">Schichten auslagern</label><span><input type="number" id="f-aus" data-feld="ausgelagert" min="0" max="999" value="${e.ausgelagert}"></span>` +
      `<span></span><span class="neben">Legt bei MoE-Modellen die Experten der ersten Schichten in den Arbeitsspeicher.</span>` +
      `<span class="neben">Datei</span><span>${esc((m.datei || "").split("/").pop())}</span>` +
      `<span class="neben">Endpunkte</span><span>${namen.length ? esc(namen.join(", ")) : `<a href="#endpunkte">keiner</a>`}</span></div></div></div>`;
  }

  // ---- Endpunkte ----
  function endpunkteZeichnen() {
    const m = modelle(), l = lage.endpunkte || [], a = lage.adresse;
    const wahl = (w) => m.map((x) => `<option${x.name === w ? " selected" : ""}>${esc(x.name)}</option>`).join("");
    const erg = (n) => { const p = pruefung[n]; return !p ? "" : p === true ? "prüft …" : p.fehler ? `<span class="stand lang schlecht">${esc(p.fehler)}</span>` : `<span class="stand lang gut">antwortet nach ${zahl(p.sekunden, 1)} s, ${zahl(p.tempo)} Token/s</span>`; };
    return `<div class="werkzeug"><h1>Endpunkte</h1><span class="rechts"><button data-tat="endpunkt-neu"><svg class="symbol" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>Endpunkt anlegen</button></span></div>` +
      `<table class="stapel"><thead><tr><th>Name</th><th>Zeigt auf</th><th>Zustand</th><th>Prüfung</th><th></th></tr></thead><tbody>` +
      (l.map((e) => { const x = m.find((y) => y.name === e.modell); return `<tr data-endpunkt="${esc(e.name)}"><td><strong>${esc(e.name)}</strong></td><td data-t="Zeigt auf"><select data-tat="umstellen" aria-label="Modell für ${esc(e.name)}">${wahl(e.modell)}</select></td>` +
        `<td>${x ? standText(stand(x)) : `<span class="stand schlecht">Modell fehlt</span>`}</td><td>${erg(e.name)}</td><td class="zahl"><button data-tat="pruefen">Prüfen</button> <button data-tat="endpunkt-weg">Löschen</button></td></tr>`; }).join("") ||
        `<tr><td colspan="5" class="leer">Noch keiner. Ein Endpunkt ist ein fester Modellname für deine Programme: Zeigt er später auf ein anderes Modell, musst du dort nichts ändern.</td></tr>`) +
      `</tbody></table><div class="inhalt"><h2>Adressen</h2><dl class="felder">` +
      [["Chat (OpenAI)", "/v1/chat/completions"], ["Nachrichten (Anthropic)", "/v1/messages"], ["Embeddings", "/v1/embeddings"], ["Modellliste", "/v1/models"]].map(([t, p]) =>
        `<dt>${t}</dt><dd><code>${esc(a + p)}</code> <button class="text" data-kopie="${esc(a + p)}">Kopieren</button></dd>`).join("") +
      `</dl></div><div class="inhalt"><p class="neben">Im Feld <code>model</code> steht der Name eines Endpunkts oder direkt der eines Modells. Das Modell lädt bei der ersten Anfrage.</p></div>`;
  }

  // ---- Rechner ----
  const PHASE = { laeuft: ["gut", "freigegeben"], aus: ["", "nicht freigegeben"], fehler: ["schlecht", "Fehler"] };
  const phase = (g) => !g.zustand ? ["schlecht", g.fehler || "nicht erreichbar"] : g.zustand.phase === "vorbereitung" ? ["warn", g.zustand.schritt || "bereitet vor"] : PHASE[g.zustand.phase] || ["", g.zustand.phase];
  const datum = (t) => new Date(t).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
  function rechnerZeichnen() {
    const zeile = (id, name, st, k, cpu, ram) => `<tr${id ? ` data-wahl="${esc(id)}" aria-selected="${gewaehlt.rechner === id}"` : ""}><td>${id ? `<button class="name" data-tat="waehlen">${esc(name)}</button>` : `<strong>${esc(name)}</strong>`}</td>` +
      `<td>${standText(st)}</td><td>${k.map((x) => esc(x.name)).join("<br>")}</td><td class="zahl" data-t="Grafikspeicher belegt">${k.map((x) => x.bereit ? `${gb(x.belegt_mib)} von ${gb(x.gesamt_mib)}` : gb(x.gesamt_mib)).join("<br>")}</td><td class="zahl" data-t="Prozessor">${cpu}</td><td class="zahl" data-t="Arbeitsspeicher">${ram}</td></tr>`;
    const s = server(), anfragen = lage.anfragen || [], neu = lage.gefunden || [];
    return `<div class="werkzeug"><h1>Rechner</h1><span class="rechts"><button data-tat="spreadr-laden"><svg class="symbol" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>Rechner hinzufügen</button><button data-tat="koppeln">Von Hand koppeln</button></span></div>` +
      (anfragen.length ? `<div class="inhalt"><h2>Möchten sich koppeln</h2><p class="neben">Nur bestätigen, wenn Spreadr auf dem Rechner denselben Code zeigt.</p><table class="stapel">${anfragen.map((x) =>
        `<tr data-anfrage="${esc(x.id)}"><td><strong>${esc(x.name)}</strong></td><td>${esc(x.adresse)}</td><td>Code <strong>${esc(x.code)}</strong></td><td class="zahl"><button data-tat="bestaetigen">Bestätigen</button> <button data-tat="ablehnen">Ablehnen</button></td></tr>`).join("")}</table></div>` : "") +
      `<table class="stapel"><thead><tr><th>Rechner</th><th>Zustand</th><th>Grafikkarte</th><th class="zahl">Grafikspeicher belegt</th><th class="zahl">Prozessor</th><th class="zahl">Arbeitsspeicher</th></tr></thead><tbody>` +
      zeile("", "Server", s.erreichbar ? ["gut", "llama-server läuft"] : ["schlecht", "llama-server antwortet nicht"], karten().filter((k) => k.geraet === "server"), "", "") +
      (lage.geraete || []).map((g) => { const a = g.zustand && g.zustand.auslastung; return zeile(g.id, kurz(g.name), phase(g), karten().filter((k) => k.geraet === g.id), a ? zahl(a.cpu) + " %" : "", a ? `${gb(a.ram_belegt_mib)} von ${gb(a.ram_gesamt_mib)}` : ""); }).join("") +
      `</tbody></table>` +
      (neu.length ? `<div class="inhalt"><h2>Im Netz gefunden, noch nicht gekoppelt</h2><p>${neu.map((f) => `${esc(kurz(f.name))} (${esc(f.adresse)})`).join(", ")}. In Spreadr auf dem Rechner unter „Server“ diese Zentrale wählen.</p></div>` : "");
  }
  function rechnerDetail(g) {
    const z = g.zustand, e = (z && z.einstellungen) || {}, s = server();
    const arten = !z || z.system !== "macos" ? [["Automatisch", "Automatisch"], ["Cuda13", "NVIDIA CUDA 13"], ["Cuda12", "NVIDIA CUDA 12"], ["Vulkan", "Vulkan"], ["Cpu", "Nur Prozessor"]] : [["Automatisch", "Automatisch"], ["Metal", "Apple Metal"]];
    const an = z && z.phase === "laeuft", haupt = (v) => String(v || "").replace(/^v/, "").split(".")[0];
    const passt = !z || !z.rpc_protokoll || !s.rpc_protokoll || haupt(z.rpc_protokoll) === haupt(s.rpc_protokoll);
    return `<div class="titel"><h2>${esc(kurz(g.name))}</h2>${standText(phase(g))}<span class="rechts">` +
      (z ? `<button class="haupt" data-tat="r-speichern">Speichern</button><button data-tat="freigabe" data-an="${!an}">${an ? "Freigabe beenden" : "Freigeben"}</button>` : "") + `<button data-tat="r-entfernen">Entfernen</button></span></div>` +
      `<div class="spalten"><div><h2>Einstellungen</h2>` + (passt ? "" : `<p class="hinweis schlecht">Der RPC-Dienst passt nicht zum Server. Build auf ${esc(s.build)} stellen.</p>`) + (z && z.fehler ? `<p class="hinweis schlecht">${esc(z.fehler)}</p>` : "") +
      `<p><label class="haken"><input type="checkbox" data-tat="verbund"${g.im_verbund ? " checked" : ""}> Bei Modellen ohne feste Karten mitrechnen</label></p>` +
      (z ? `<div class="felder"><label for="r-build">llama.cpp-Build</label><span><input id="r-build" value="${esc(e.build)}" placeholder="neuester"> <span class="neben">Server: ${esc(s.build || "?")}</span></span>` +
        `<label for="r-art">Fassung</label><span><select id="r-art">${arten.map(([w, t]) => `<option value="${w}"${e.variante === w ? " selected" : ""}>${t}</option>`).join("")}</select></span>` +
        `<label for="r-geraete">Nur diese Karten</label><span><input id="r-geraete" value="${esc(e.geraete)}" placeholder="alle"></span>` +
        `<span></span><label class="haken"><input type="checkbox" id="r-wach"${e.wach_halten ? " checked" : ""}> Wach halten, solange freigegeben</label></div>` : `<p class="neben">Einstellen geht, sobald der Rechner an ist.</p>`) +
      `</div><div><h2>Angaben</h2><dl class="felder"><dt>Adresse</dt><dd>${esc(g.adresse)}</dd>` +
      (z ? `<dt>System</dt><dd>${esc({ windows: "Windows", macos: "macOS", linux: "Linux" }[z.system] || z.system)}</dd><dt>Spreadr</dt><dd>${esc(z.lendr)}</dd><dt>Verbindungen</dt><dd>${(z.verbunden || []).length} offen, ${z.abgewiesen} abgewiesen</dd>` : "") + `</dl></div></div>`;
  }

  // ---- Dialoge ----
  function dialog(titel, rumpf, knopf, ja, art) {
    const d = el("dialog");
    d.innerHTML = `<form method="dialog"><h2>${esc(titel)}</h2><div class="rumpf">${rumpf}</div><div class="unten"><button value="" formnovalidate>${knopf ? "Abbrechen" : "Schließen"}</button>${knopf ? `<button class="${art || "haupt"}" value="ja">${esc(knopf)}</button>` : ""}</div></form>`;
    d.querySelector("form").onsubmit = async (ev) => {
      if (!ev.submitter || ev.submitter.value !== "ja") return;
      ev.preventDefault();
      ev.submitter.disabled = true;
      const gut = await ja(Object.fromEntries(new FormData(ev.target)));
      ev.submitter.disabled = false;
      if (gut) d.close();
    };
    d.showModal();
  }
  const fragen = (titel, text, knopf, ja) => dialog(titel, `<p>${esc(text)}</p>`, knopf, ja, "gefahr");

  const TATEN = {
    einrichten() {
      const frei = server().dateien || [];
      if (!frei.length) return melden("Im Modellordner liegt noch keine GGUF-Datei.", true);
      const vorschlag = (d) => d.name.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
      dialog("Modell einrichten", `<label>Datei<select name="datei">${frei.map((d) => `<option value="${esc(d.pfad)}">${esc(d.name)} (${gb(d.bytes / MIB)})</option>`).join("")}</select></label>` +
        `<div class="reihe"><label>Name<input name="name" required pattern="[a-z0-9][a-z0-9._\\-]*" value="${esc(vorschlag(frei[0]))}"></label><label>Kontext (Token)<input name="kontext" type="number" min="256" value="32768"></label></div>` +
        `<label>Weitere Einstellungen, je Zeile <code>schlüssel = wert</code><textarea name="extra" rows="3" placeholder="temp = 0.7"></textarea></label><p class="neben">Die Karten wählst du danach im Belegungsplan.</p>`, "Einrichten", async (f) => {
        const extra = Object.fromEntries(f.extra.split("\n").map((z) => z.split(/=(.*)/s).slice(0, 2).map((t) => t.trim())).filter((z) => z.length === 2 && z[0]));
        const gut = await tun("POST", "/api/modelle", { datei: f.datei, name: f.name, kontext: Number(f.kontext), extra }, "Modell eingerichtet");
        if (gut) { waehlen(f.name); }
        return gut;
      });
      el("dialog").querySelector("[name=datei]").onchange = (ev) => { el("dialog").querySelector("[name=name]").value = vorschlag(frei[ev.target.selectedIndex]); };
    },
    laden() {
      const l = lage.laden || {};
      if (l.laeuft) return dialog("Modell herunterladen", `<p>${esc(l.datei)}${l.teile > 1 ? `, Teil ${l.teil} von ${l.teile}` : ""}</p><progress max="100" value="${l.gesamt ? 100 * l.fertig / l.gesamt : 0}"></progress><p>${gb(l.fertig / MIB)} von ${gb(l.gesamt / MIB)}${l.tempo ? `, ${zahl(l.tempo / MIB)} MB/s` : ""}</p>`, "Download abbrechen", () => tun("DELETE", "/api/laden", undefined, "Abgebrochen"));
      dialog("Modell herunterladen", (l.fehler ? `<p class="hinweis schlecht">${esc(l.datei)}: ${esc(l.fehler)}</p>` : "") + `<label>Link zur GGUF-Datei, etwa von Hugging Face<input name="adresse" autofocus type="url" required placeholder="https://huggingface.co/…/modell-Q4_K_M.gguf"></label><p class="neben">Bei geteilten Modellen die erste Datei, der Rest kommt mit. Frei auf dem Server: ${gb((server().frei_platte || 0) / MIB)}.</p>`,
        "Herunterladen", (f) => tun("POST", "/api/laden", { adresse: f.adresse }, "Download läuft"));
    },
    automatik: (t) => tun("POST", "/api/verbund/automatisch", { an: t.checked }),
    waehlen() { /* erledigt der Klick auf die Zeile */ },
    feld(t) { karteUmschalten(t.dataset.karte); zeichnen(true); },
    async uebernehmen() {
      const { name, fest, orte, kontext, ausgelagert } = entwurf;
      if (await tun("POST", `/api/modelle/${pfad(name)}`, { kontext, ausgelagert, orte: fest ? orte : [] }, `${name} geändert`)) { entwurf = null; zeichnen(true); }
    },
    verwerfen() { entwurf = null; zeichnen(true); },
    starten: () => tun("POST", `/api/server/modelle/${pfad(gewaehlt.modelle)}/starten`, undefined, "Wird gestartet"),
    entladen: () => tun("POST", `/api/server/modelle/${pfad(gewaehlt.modelle)}/entladen`, undefined, "Entladen"),
    entfernen() {
      const n = gewaehlt.modelle, grund = lage.belegung[n].grundlage;
      fragen(grund ? "Zurücksetzen" : "Modell entfernen", grund ? `${n} bekommt wieder die Vorgabe des Servers.` : `${n} verschwindet aus der Liste. Die Datei bleibt auf dem Server.`, grund ? "Zurücksetzen" : "Entfernen", async () => {
        const gut = await tun("DELETE", `/api/modelle/${pfad(n)}`, undefined, grund ? "Zurückgesetzt" : "Entfernt");
        if (gut) { entwurf = null; zeichnen(true); }
        return gut;
      });
    },
    "endpunkt-neu"() {
      dialog("Endpunkt anlegen", `<label>Name<input name="name" required pattern="[a-z0-9][a-z0-9._\\-]*" placeholder="standard"></label><label>Zeigt auf<select name="modell">${modelle().map((m) => `<option>${esc(m.name)}</option>`).join("")}</select></label><p class="neben">llama-server startet dafür kurz neu.</p>`,
        "Anlegen", (f) => tun("POST", "/api/endpunkte", f, "Endpunkt angelegt"));
    },
    umstellen: (t) => tun("POST", "/api/endpunkte", { name: t.closest("tr").dataset.endpunkt, modell: t.value }, "Umgestellt"),
    async pruefen(t) {
      const n = t.closest("tr").dataset.endpunkt;
      pruefung[n] = true; zeichnen();
      try { pruefung[n] = await api("POST", `/api/pruefen/${pfad(n)}`); } catch (e) { pruefung[n] = { fehler: e.message }; }
      zeichnen();
    },
    "endpunkt-weg"(t) { const n = t.closest("tr").dataset.endpunkt; fragen("Endpunkt löschen", `Programme, die ${n} verwenden, bekommen dann einen Fehler.`, "Löschen", () => tun("DELETE", `/api/endpunkte/${pfad(n)}`, undefined, "Gelöscht")); },
    "spreadr-laden"() {
      const z = lage.zentrale || {}, offen = (z.einladungen || []).filter((x) => x.status === "offen");
      dialog("Rechner hinzufügen", `<p>Spreadr herunterladen, auf dem Rechner installieren und starten. Er meldet sich dann von selbst hier an. Jeder Download gilt für einen Rechner und 7 Tage.</p><p>` +
        (z.dateien || []).map((d) => d.stand === "bereit" ? `<a class="knopf" href="/herunterladen/${esc(d.system)}">${esc(d.titel)}</a>` : `<span class="neben">${esc(d.titel)} (${esc(d.stand)})</span>`).join(" ") + `</p>` +
        (offen.length ? `<table><tr><th>Offene Einladung</th><th>Gültig bis</th><th></th></tr>${offen.map((x) => `<tr><td>${esc(x.system)}, ${esc(x.id.slice(0, 8))}</td><td>${esc(datum(x.bis))}</td><td class="zahl"><button type="button" data-widerruf="${esc(x.id)}">Widerrufen</button></td></tr>`).join("")}</table>` : "") +
        `<p class="neben">Fingerabdruck dieser Zentrale: <code>${esc((z.fingerabdruck || "").slice(0, 32))}</code></p>`);
    },
    koppeln() {
      dialog("Von Hand koppeln", `<div class="reihe"><label>Adresse<input name="adresse" autofocus required placeholder="10.0.0.7"></label><label>Port der Fernverwaltung<input name="port" type="number" value="50053"></label></div><label>Name (freiwillig)<input name="name"></label><label>Schlüssel aus Spreadr, Einstellungen, Fernverwaltung<input name="schluessel" type="password" required autocomplete="off"></label>`,
        "Koppeln", (f) => tun("POST", "/api/geraete", { ...f, port: Number(f.port) }, "Gekoppelt"));
    },
    bestaetigen: (t) => tun("POST", `/api/anfragen/${pfad(t.closest("tr").dataset.anfrage)}`, { ok: true }, "Gekoppelt"),
    ablehnen: (t) => tun("POST", `/api/anfragen/${pfad(t.closest("tr").dataset.anfrage)}`, { ok: false }, "Abgelehnt"),
    freigabe: (t) => tun("POST", `/api/geraete/${pfad(gewaehlt.rechner)}/freigabe`, { an: t.dataset.an === "true" }).then(() => zeichnen(true)),
    verbund: (t) => tun("POST", `/api/geraete/${pfad(gewaehlt.rechner)}/verbund`, { an: t.checked }),
    "r-speichern": () => tun("POST", `/api/geraete/${pfad(gewaehlt.rechner)}/einstellungen`, { build: el("r-build").value, variante: el("r-art").value, geraete: el("r-geraete").value, wach_halten: el("r-wach").checked }, "Gespeichert").then(() => zeichnen(true)),
    "r-entfernen"() { const id = gewaehlt.rechner; fragen("Rechner entfernen", "Er rechnet dann nicht mehr mit und muss neu gekoppelt werden.", "Entfernen", () => tun("DELETE", `/api/geraete/${pfad(id)}`, undefined, "Entfernt")); },
    anwenden: () => tun("POST", "/api/verbund/anwenden", undefined, "llama-server startet neu"),
  };

  // ---- Zeichnen ----
  // Ersetzt Inhalt nur bei Änderung und behält dabei Tastaturfokus und Bildlauf.
  function setzen(ziel, html) {
    if (ziel.gezeichnet === html) return;
    const a = document.activeElement, innen = a && a !== ziel && ziel.contains(a);
    const alle = "button,input,select,a";
    const nr = innen ? [...ziel.querySelectorAll(alle)].indexOf(a) : -1;
    ziel.innerHTML = html; ziel.gezeichnet = html;
    if (nr >= 0) { const n = ziel.querySelectorAll(alle)[nr]; if (n) n.focus({ preventScroll: true }); }
  }
  function waehlen(id) {
    gewaehlt[bereich] = id;
    if (bereich === "modelle" && (!entwurf || entwurf.name !== id)) entwurf = null;
    zeichnen(true);
  }
  let detailFuer = "";
  function detailZeichnen(neu) {
    const d = el("detail"), id = gewaehlt[bereich];
    let html = "", marke = "";
    if (bereich === "modelle") {
      const m = id && modelle().find((x) => x.name === id);
      if (m) {
        if (!entwurf || (!entwurf.offen && entwurf.name === id)) entwurf = entwerfen(m);
        html = modellDetail(m); marke = JSON.stringify([id, m.status, m.gescheitert, m.belegung, m.kontext]);
      }
    } else if (bereich === "rechner") {
      const g = (lage.geraete || []).find((x) => x.id === id);
      if (g) { html = rechnerDetail(g); marke = JSON.stringify([id, g.zustand && [g.zustand.phase, g.zustand.schritt, g.zustand.einstellungen], g.im_verbund]); }
    }
    d.hidden = !html;
    // Beim Ausfüllen nicht dazwischenzeichnen: nur wenn sich am Gegenstand etwas geändert hat.
    const tippt = d.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox]):not([type=radio]), select");
    if (html && (neu || (marke !== detailFuer && !tippt))) { setzen(d, html); detailFuer = marke; }
    if (!html) { d.gezeichnet = ""; detailFuer = ""; }
  }
  function zeichnen(neu) {
    if (!lage) return;
    const s = server();
    setzen(el("hinweise"), ((lage.anfragen || []).length && bereich !== "rechner" ? `<div>Ein Rechner möchte sich koppeln. <a href="#rechner">Code vergleichen</a></div>` : "") +
      (s.erreichbar ? "" : `<div class="fehler">llama-server antwortet nicht. Nach einer Änderung dauert der Neustart ein paar Sekunden.</div>`) +
      (lage.ausstehend && !lage.automatisch ? `<div>Die Rechner haben sich geändert, llama-server weiß davon noch nichts. <button data-tat="anwenden">Jetzt neu starten</button></div>` : ""));
    const h = el("haupt"), offen = h.querySelector("select:focus");
    if (!offen || neu) setzen(h, { modelle: modelleZeichnen, endpunkte: endpunkteZeichnen, rechner: rechnerZeichnen, protokoll: () => `<div class="werkzeug"><h1>Protokoll</h1></div><pre>${esc((lage.meldungen || []).join("\n") || "Noch nichts passiert.")}</pre>` }[bereich]());
    detailZeichnen(neu);
    const ruhe = Math.max(0, ...(s.modelle || []).map((m) => m.ruhe || 0));
    setzen(el("fuss"), `<span>llama-server ${esc(s.build || "?")}</span><span>${zahl((s.frei_platte || 0) / MIB / 1024)} GB frei für Modelle</span>` + (ruhe ? `<span>Modelle schlafen nach ${zahl(ruhe / 60)} Minuten ohne Anfrage</span>` : "") + `<span>Spreadr ${esc(lage.version)}</span>`);
    const n = lage.nutzer || {}, wer = n.name || n.nutzer;
    if (wer) { el("konto").textContent = wer; el("abmelden").hidden = false; }
  }

  // ---- Eingaben ----
  document.addEventListener("click", async (ev) => {
    const k = ev.target.closest("[data-kopie]");
    if (k) { await navigator.clipboard.writeText(k.dataset.kopie); return melden("Kopiert"); }
    const w = ev.target.closest("[data-widerruf]");
    if (w) { w.disabled = await tun("DELETE", `/api/einladungen/${pfad(w.dataset.widerruf)}`, undefined, "Widerrufen"); return; }
    const zeile = ev.target.closest("tr[data-wahl]");
    if (zeile && gewaehlt[bereich] !== zeile.dataset.wahl) {
      if (bereich === "modelle" && entwurf && entwurf.offen) return melden(`Erst die Änderung an ${entwurf.name} übernehmen oder verwerfen.`, true);
      waehlen(zeile.dataset.wahl);
    }
    const t = ev.target.closest("button[data-tat]");
    if (t) TATEN[t.dataset.tat](t);
  });
  document.addEventListener("change", (ev) => {
    const t = ev.target, d = t.dataset;
    if (d.ort) { karteUmschalten(d.ort); zeichnen(true); }
    else if (d.art) { Object.assign(entwurf, { fest: d.art === "fest", offen: true }); zeichnen(true); }
    else if (d.anteil) { const o = entwurf.orte.find((x) => schluessel(x) === d.anteil); o.anteil = Math.min(100, Math.max(1, Number(t.value) || 1)); entwurf.offen = true; zeichnen(true); }
    else if (d.feld) { entwurf[d.feld] = Math.max(0, Math.round(Number(t.value) || 0)); entwurf.offen = true; zeichnen(true); }
    else if (d.tat && !t.matches("button")) TATEN[d.tat](t);
  });

  function bereichWechseln() {
    const h = location.hash.slice(1);
    bereich = BEREICHE.includes(h) ? h : "modelle";
    document.querySelectorAll("header nav a").forEach((a) => a.hash === "#" + bereich ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    zeichnen(true);
  }
  const holen = () => api("GET", "/api/lage").then((j) => { lage = j; zeichnen(); }).catch(() => {});
  window.addEventListener("hashchange", bereichWechseln);
  bereichWechseln();
  holen();
  setInterval(holen, 3000);
})();
