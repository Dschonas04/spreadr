package main

// Verteilung: auf welchen Grafikkarten ein Modell liegt. Daraus entstehen rpc, device und
// tensor-split im Abschnitt des Modells. Ohne feste Verteilung nimmt ein Cluster-Modell alles,
// was gerade da ist.
//
// llama-server liest erst modelle.ini (die Grundlage), dann verbund.ini. Ein zweiter Abschnitt
// gleichen Namens ersetzt den ersten ganz, deshalb schreibt die Zentrale immer vollständige
// Abschnitte.

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// serverID steht in Ort.Geraet für den Rechner, auf dem llama-server läuft.
const serverID = "server"

// karteCPU heißt: ganz auf Prozessor und Arbeitsspeicher des Servers.
const karteCPU = "CPU"

// Ort ist ein Teil der Verteilung: Karte eines Rechners mit Anteil am Modell.
type Ort struct {
	Geraet string  `json:"geraet"`
	Karte  string  `json:"karte"`
	Anteil float64 `json:"anteil"`
}

// Endpunkt ist ein fester Name, unter dem Programme ein Modell ansprechen.
type Endpunkt struct {
	Name   string `json:"name"`
	Modell string `json:"modell"`
}

// Karte ist eine Grafikkarte im Belegungsplan, auch wenn ihr Rechner gerade aus ist.
type Karte struct {
	Geraet    string `json:"geraet"`
	Wo        string `json:"wo"`
	Karte     string `json:"karte"`
	Name      string `json:"name"`
	GesamtMiB uint64 `json:"gesamt_mib"`
	BelegtMiB uint64 `json:"belegt_mib"`
	Bereit    bool   `json:"bereit"`
}

// Belegung sagt, wo ein Modell liegt oder liegen würde.
type Belegung struct {
	Orte []Ort `json:"orte"`
	// Fest: von Hand verteilt, sonst nach freiem Speicher.
	Fest bool `json:"fest"`
	// Schichten, deren Experten im Arbeitsspeicher liegen (nur MoE-Modelle).
	Ausgelagert int `json:"ausgelagert"`
	// Wartet nennt Rechner, die für die feste Verteilung fehlen.
	Wartet []string `json:"wartet,omitempty"`
	// Grundlage: steht in modelle.ini, lässt sich auf diesen Stand zurücksetzen.
	Grundlage bool `json:"grundlage"`
	Geaendert bool `json:"geaendert"`
}

type abschnitt map[string]string

// iniLesen liest die Abschnitte einer Modellliste, ohne [*].
func iniLesen(text string) map[string]abschnitt {
	m := map[string]abschnitt{}
	var a abschnitt
	for _, z := range strings.Split(text, "\n") {
		z = strings.TrimSpace(z)
		if z == "" || z[0] == ';' || z[0] == '#' {
			continue
		}
		if z[0] == '[' && strings.HasSuffix(z, "]") {
			a = nil
			if n := z[1 : len(z)-1]; n != "*" {
				a = abschnitt{}
				m[n] = a
			}
			continue
		}
		if k, v, ok := strings.Cut(z, "="); ok && a != nil {
			a[strings.TrimSpace(k)] = strings.TrimSpace(v)
		}
	}
	return m
}

func (z *Zentrale) grundlage() map[string]abschnitt {
	roh, _ := os.ReadFile(z.cfg.ModelleIni)
	return iniLesen(string(roh))
}

// helfer ist ein Rechner, der gerade freigibt und zum Server passt.
type helfer struct {
	ID, Adresse string
	Karten      []SpreadrGeraet
	// Immer: rechnet auch bei Modellen ohne feste Verteilung mit.
	Immer bool
}

// helferListe ist nach Adresse sortiert: danach zählt llama-server RPC0, RPC1 und so weiter.
func (z *Zentrale) helferListe() []helfer {
	var l []helfer
	for _, g := range z.daten.geraete() {
		st := z.lagen.holen(g.ID).Zustand
		if st == nil || st.Phase != "laeuft" || !passtZumServer(st.RPCProtokoll, z.server.RPCProtokoll) {
			continue
		}
		l = append(l, helfer{ID: g.ID, Adresse: net.JoinHostPort(g.Adresse, strconv.Itoa(st.RPCPort)), Karten: st.Geraete, Immer: g.ImVerbund})
	}
	slices.SortFunc(l, func(a, b helfer) int { return strings.Compare(a.Adresse, b.Adresse) })
	return l
}

func passtZumServer(rechner, server string) bool {
	return rechner == "" || server == "" || hauptversion(rechner) == hauptversion(server)
}

func adressen(l []helfer) string {
	var a []string
	for _, h := range l {
		a = append(a, h.Adresse)
	}
	return strings.Join(a, ",")
}

// verteilungSetzen schreibt die feste Verteilung in den Abschnitt. Fehlt ein Rechner,
// bleibt der Abschnitt wie er ist und die IDs der fehlenden kommen zurück.
func verteilungSetzen(a abschnitt, orte []Ort, da []helfer) (fehlt []string) {
	if slices.ContainsFunc(orte, func(o Ort) bool { return o.Karte == karteCPU }) {
		for _, k := range []string{"rpc", "tensor-split", "n-cpu-moe"} {
			delete(a, k)
		}
		a["device"], a["n-gpu-layers"] = "none", "0"
		return nil
	}
	var dabei []helfer
	var namen, anteile []string
	nummer, gefunden := 0, 0
	for _, h := range da {
		if !slices.ContainsFunc(orte, func(o Ort) bool { return o.Geraet == h.ID }) {
			continue
		}
		dabei = append(dabei, h)
		for _, k := range h.Karten {
			if i := slices.IndexFunc(orte, func(o Ort) bool { return o.Geraet == h.ID && o.Karte == k.Name }); i >= 0 {
				namen, anteile = append(namen, fmt.Sprintf("RPC%d", nummer)), append(anteile, zahl(orte[i].Anteil))
				gefunden++
			}
			nummer++
		}
	}
	for _, o := range orte {
		if o.Geraet == serverID {
			namen, anteile = append(namen, o.Karte), append(anteile, zahl(o.Anteil))
			gefunden++
		} else if !slices.ContainsFunc(dabei, func(h helfer) bool {
			return h.ID == o.Geraet && slices.ContainsFunc(h.Karten, func(k SpreadrGeraet) bool { return k.Name == o.Karte })
		}) && !slices.Contains(fehlt, o.Geraet) {
			fehlt = append(fehlt, o.Geraet)
		}
	}
	if len(fehlt) > 0 || gefunden == 0 {
		return fehlt
	}
	delete(a, "rpc")
	delete(a, "tensor-split")
	if a["n-gpu-layers"] == "0" {
		delete(a, "n-gpu-layers")
	}
	a["device"] = strings.Join(namen, ",")
	if len(dabei) > 0 {
		a["rpc"] = adressen(dabei)
	}
	if len(namen) > 1 {
		a["tensor-split"] = strings.Join(anteile, ",")
	}
	return nil
}

func zahl(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

// abschnittVon baut den vollständigen Abschnitt eines Modells. Bei fehlenden Rechnern ist er
// nil, das Modell wird dann nicht angeboten (oder läuft nach seiner Grundlage weiter).
func abschnittVon(m Modell, grund map[string]abschnitt, da []helfer) (abschnitt, []string) {
	a := maps.Clone(grund[m.Name])
	ausGrundlage := a != nil
	if a == nil {
		a = abschnitt{}
	}
	if m.Datei != "" {
		a["model"] = m.Datei
	}
	if m.Kontext > 0 {
		a["ctx-size"] = strconv.Itoa(m.Kontext)
	}
	maps.Copy(a, m.Extra)
	if len(m.Orte) > 0 {
		if fehlt := verteilungSetzen(a, m.Orte, da); len(fehlt) > 0 {
			return nil, fehlt
		}
		return a, nil
	}
	if !ausGrundlage {
		var immer []helfer
		for _, h := range da {
			if h.Immer {
				immer = append(immer, h)
			}
		}
		if len(immer) > 0 {
			a["rpc"] = adressen(immer)
		}
	}
	return a, nil
}

// iniText baut verbund.ini aus Modellen und Endpunkten.
func iniText(d datenInhalt, grund map[string]abschnitt, da []helfer) string {
	var b strings.Builder
	b.WriteString("\n; Von der Spreadr-Zentrale geschrieben, nicht von Hand ändern.\n")
	namen := map[string][]string{}
	for _, e := range d.Endpunkte {
		namen[e.Modell] = append(namen[e.Modell], e.Name)
	}
	schreiben := func(name string, a abschnitt) {
		if l := namen[name]; len(l) > 0 {
			slices.Sort(l)
			a["alias"] = strings.Join(l, ",")
		}
		fmt.Fprintf(&b, "\n[%s]\n", name)
		for _, k := range slices.Sorted(maps.Keys(a)) {
			fmt.Fprintf(&b, "%s = %s\n", k, a[k])
		}
	}
	fertig := map[string]bool{}
	for _, m := range d.Modelle {
		if a, _ := abschnittVon(m, grund, da); a != nil {
			schreiben(m.Name, a)
			fertig[m.Name] = true
		}
	}
	// Endpunkte auf Modelle, die nur in der Grundlage stehen: deren Abschnitt mit alias wiederholen.
	for _, n := range slices.Sorted(maps.Keys(namen)) {
		if a := grund[n]; a != nil && !fertig[n] {
			schreiben(n, maps.Clone(a))
		}
	}
	return b.String()
}

// karten sind alle Grafikkarten, die Karten ausgeschalteter Rechner aus dem Gedächtnis.
func (z *Zentrale) karten() []Karte {
	var l []Karte
	z.serverMu.RLock()
	if s := z.serverLage; s != nil {
		for _, g := range s.Grafik {
			l = append(l, Karte{Geraet: serverID, Wo: "Server", Karte: g.Name, Name: kartenName(g.Beschreibung),
				GesamtMiB: g.GesamtMiB, BelegtMiB: g.GesamtMiB - min(g.FreiMiB, g.GesamtMiB), Bereit: true})
		}
	}
	z.serverMu.RUnlock()
	da := z.helferListe()
	for _, g := range z.daten.geraete() {
		st := z.lagen.holen(g.ID).Zustand
		for i, k := range g.Karten {
			x := Karte{Geraet: g.ID, Wo: kurzName(g.Name), Karte: k.Name, Name: kartenName(k.Beschreibung), GesamtMiB: k.GesamtMiB,
				Bereit: slices.ContainsFunc(da, func(h helfer) bool { return h.ID == g.ID })}
			// Die Auslastung kommt von nvidia-smi und ist aktueller als die Liste vom Start.
			if st != nil && st.Auslastung != nil && len(st.Auslastung.Grafik) == len(g.Karten) {
				x.BelegtMiB = st.Auslastung.Grafik[i].BelegtMiB
			}
			l = append(l, x)
		}
	}
	return l
}

var klammer = regexp.MustCompile(`\s*\([^()]*\)\s*$`)

func kartenName(s string) string {
	s = klammer.ReplaceAllString(s, "")
	s = strings.TrimPrefix(strings.TrimPrefix(s, "NVIDIA "), "GeForce ")
	return strings.TrimSpace(s)
}

// kurzName ist der Rechnername ohne Netz-Endung, Groß- und Kleinschreibung bleibt.
func kurzName(n string) string { return n[:min(len(n), len(rechnerName(n)))] }

// belegungen beschreibt für jedes bekannte Modell, wo es liegt.
func (z *Zentrale) belegungen(d datenInhalt, karten []Karte) map[string]Belegung {
	grund, da := z.grundlage(), z.helferListe()
	aus := map[string]Belegung{}
	rechner := map[string]string{}
	for _, g := range d.Geraete {
		rechner[g.ID] = kurzName(g.Name)
	}
	eintragen := func(m Modell, geaendert bool) {
		a, fehlt := abschnittVon(m, grund, da)
		b := Belegung{Grundlage: grund[m.Name] != nil, Geaendert: geaendert, Fest: len(m.Orte) > 0}
		for _, id := range fehlt {
			n := rechner[id]
			if n == "" {
				n = "einen entfernten Rechner"
			}
			b.Wartet = append(b.Wartet, n)
		}
		quelle := a
		if quelle == nil {
			quelle = abschnitt(m.Extra)
		}
		b.Ausgelagert, _ = strconv.Atoi(quelle["n-cpu-moe"])
		if b.Fest {
			b.Orte = m.Orte
		} else {
			b.Orte = orteAus(a, da, karten)
		}
		b.Orte = inProzent(b.Orte)
		aus[m.Name] = b
	}
	for name := range grund {
		eintragen(Modell{Name: name}, false)
	}
	for _, m := range d.Modelle {
		eintragen(m, true)
	}
	return aus
}

// orteAus liest die Verteilung aus einem Abschnitt ohne feste Orte: tensor-split, sonst teilt
// llama-server nach Speicher auf.
func orteAus(a abschnitt, da []helfer, karten []Karte) []Ort {
	if a["device"] == "none" || a["n-gpu-layers"] == "0" {
		return []Ort{{Geraet: serverID, Karte: karteCPU, Anteil: 1}}
	}
	rpc := strings.Split(a["rpc"], ",")
	var l []Ort
	for _, h := range da {
		if slices.Contains(rpc, h.Adresse) {
			for _, k := range h.Karten {
				l = append(l, Ort{Geraet: h.ID, Karte: k.Name, Anteil: float64(k.GesamtMiB)})
			}
		}
	}
	for _, k := range karten {
		if k.Geraet == serverID {
			l = append(l, Ort{Geraet: serverID, Karte: k.Karte, Anteil: float64(k.GesamtMiB)})
		}
	}
	if t := strings.Split(a["tensor-split"], ","); a["tensor-split"] != "" && len(t) == len(l) {
		for i := range l {
			l[i].Anteil, _ = strconv.ParseFloat(strings.TrimSpace(t[i]), 64)
		}
	}
	return l
}

func inProzent(l []Ort) []Ort {
	var summe float64
	for _, o := range l {
		summe += o.Anteil
	}
	l = slices.Clone(l)
	for i := range l {
		if summe > 0 {
			l[i].Anteil = math.Round(1000*l[i].Anteil/summe) / 10
		}
	}
	return l
}

// ortePruefen: nur bekannte Karten, jede höchstens einmal, CPU nur allein.
func ortePruefen(orte []Ort, karten []Karte) error {
	gesehen := map[string]bool{}
	for _, o := range orte {
		s := o.Geraet + "/" + o.Karte
		if gesehen[s] {
			return errors.New("eine Karte steht doppelt in der Verteilung")
		}
		gesehen[s] = true
		if o.Karte == karteCPU && o.Geraet == serverID {
			if len(orte) > 1 {
				return errors.New("der Prozessor lässt sich nicht mit Grafikkarten mischen")
			}
			continue
		}
		if !slices.ContainsFunc(karten, func(k Karte) bool { return k.Geraet == o.Geraet && k.Karte == o.Karte }) {
			return errors.New("diese Grafikkarte kennt die Zentrale nicht")
		}
		if !(o.Anteil > 0) || o.Anteil > 1e6 {
			return errors.New("jeder Anteil muss größer als 0 sein")
		}
	}
	return nil
}

var geraeteZeile = regexp.MustCompile(`(?m)^\s*(CUDA\d+): (.+?) \(\d+ MiB`)

// kartenNamen fragt llama-server nach seinen Gerätenamen. CUDA zählt die schnellste Karte
// zuerst, nvidia-smi nach Steckplatz: ohne das hieße die falsche Karte CUDA0.
func kartenNamen(programm string) map[string][]string {
	if programm == "" {
		return nil
	}
	aus, _ := exec.Command(filepath.Clean(programm), "--list-devices").CombinedOutput()
	return namenAus(string(aus))
}

func namenAus(text string) map[string][]string {
	m := map[string][]string{}
	for _, t := range geraeteZeile.FindAllStringSubmatch(text, -1) {
		m[t[2]] = append(m[t[2]], t[1])
	}
	return m
}
